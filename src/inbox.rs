//! Unread messages of all services in one list. What is read here only passes from a page to the bar: it is never written
//! to the disk or to the log, and it is gone once the app is locked.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, sync::LazyLock, time::{Duration, Instant}};

/// Asks a page for its unread chats; `parse` reads the answer.
pub static SCRIPT: LazyLock<String> =
    LazyLock::new(|| include_str!("ui/inbox.js").replace("/*SIGNED_OUT*/false", include_str!("ui/signed-out.js")));

/// How often to look while the list is open.
pub const INTERVAL: Duration = Duration::from_secs(1);

#[derive(Deserialize, Serialize, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Chat {
    pub name: String,
    /// The unread messages, as far as the page knows them without opening the chat. Empty if it cannot show any, such as
    /// when they are encrypted.
    pub texts: Vec<String>,
    pub time: String,
    pub path: String,
}

#[derive(Debug, PartialEq)]
pub enum Answer {
    Chats(Vec<Chat>),
    SignedOut,
}

/// Pages are strangers, so there is a limit to what they can put into the list.
const MAX_CHATS: usize = 50;
const MAX_TEXTS: usize = 30;
const MAX_LETTERS: usize = 4000;
const MAX_NAME: usize = 200;

/// `answer` is the result of `SCRIPT`: JSON in a JSON string, or null.
pub fn parse(answer: &str) -> Option<Answer> {
    let answer: String = serde_json::from_str(answer).ok()?;
    let mut answer: Value = serde_json::from_str(&answer).ok()?;
    if answer.get("signed_out") == Some(&Value::Bool(true)) {
        return Some(Answer::SignedOut);
    }
    let Value::Array(chats) = answer.get_mut("chats")?.take() else { return None };
    let cut = |text: &mut String, most| {
        if let Some((end, _)) = text.char_indices().nth(most) {
            text.truncate(end);
            text.push('…');
        }
    };
    let chats = chats.into_iter().filter_map(|chat| serde_json::from_value::<Chat>(chat).ok()).take(MAX_CHATS);
    Some(Answer::Chats(chats.map(|mut chat| {
        // The newest ones are at the end.
        chat.texts.drain(..chat.texts.len().saturating_sub(MAX_TEXTS));
        chat.texts.iter_mut().for_each(|text| cut(text, MAX_LETTERS));
        cut(&mut chat.name, MAX_NAME);
        cut(&mut chat.time, MAX_NAME);
        chat
    }).collect()))
}

/// What is known since the list was opened.
#[derive(Default)]
pub struct Reading {
    turn: u32,
    since: Option<Instant>,
    /// Services that have answered, or that nobody waits for any more.
    settled: HashSet<usize>,
    /// Services that have been opened to ask them. Not twice, or one that fails would be opened every second.
    opened: HashSet<usize>,
}

impl Reading {
    /// Slow pages take long, but nobody waits for ever.
    const PATIENCE: Duration = Duration::from_secs(25);

    /// Returns the number that `is_on` asks for.
    pub fn start(&mut self, now: Instant) -> u32 {
        *self = Self { turn: self.turn.wrapping_add(1), since: Some(now), ..Self::default() };
        self.turn
    }

    pub fn stop(&mut self) {
        *self = Self { turn: self.turn, ..Self::default() };
    }

    pub fn is_open(&self) -> bool {
        self.since.is_some()
    }

    /// Whether the list is still open since the `start` that gave this number.
    pub fn is_on(&self, turn: u32) -> bool {
        self.is_open() && self.turn == turn
    }

    /// Notes that the service has answered. True for the first time.
    pub fn settle(&mut self, index: usize) -> bool {
        self.settled.insert(index)
    }

    pub fn is_settled(&self, index: usize) -> bool {
        self.settled.contains(&index)
    }

    /// Whether to open a page of this service, to ask it. Only the first time.
    pub fn may_open(&mut self, index: usize) -> bool {
        self.is_open() && !self.is_settled(index) && self.opened.insert(index)
    }

    pub fn is_late(&self, index: usize, now: Instant) -> bool {
        !self.is_settled(index) && self.since.is_some_and(|since| now.duration_since(since) > Self::PATIENCE)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// As the engines hand it over: the page returns text, and they make JSON of it.
    fn answer(value: Value) -> Option<Answer> {
        parse(&json!(value.to_string()).to_string())
    }

    #[test]
    fn reads_what_a_page_says() {
        let chat = json!({ "name": "Anna", "texts": ["Cześć", "Jesteś?"], "time": "12:34", "path": "/direct/t/1/" });
        let Some(Answer::Chats(chats)) = answer(json!({ "chats": [chat] })) else { panic!() };
        assert_eq!(chats, [Chat { name: "Anna".into(), texts: vec!["Cześć".into(), "Jesteś?".into()], time: "12:34".into(), path: "/direct/t/1/".into() }]);
        assert_eq!(answer(json!({ "chats": [] })), Some(Answer::Chats(Vec::new())));
        assert_eq!(answer(json!({ "signed_out": true })), Some(Answer::SignedOut));
        for nothing in ["null", "", "3", "\"\"", "\"x\"", "{}", "\"{}\"", "\"[]\"", r#""{\"chats\":3}""#] {
            assert_eq!(parse(nothing), None, "{nothing}");
        }
    }

    #[test]
    fn a_page_cannot_flood_the_list() {
        let chat = json!({ "name": "ż".repeat(MAX_NAME + 9), "texts": vec!["ó".repeat(MAX_LETTERS + 9); MAX_TEXTS + 1] });
        let Some(Answer::Chats(chats)) = answer(json!({ "chats": vec![chat; MAX_CHATS + 1] })) else { panic!() };
        assert_eq!((chats.len(), chats[0].texts.len()), (MAX_CHATS, MAX_TEXTS));
        assert_eq!(chats[0].texts[0].chars().count(), MAX_LETTERS + 1);
        assert_eq!(chats[0].name.chars().count(), MAX_NAME + 1);
        // What makes no sense is left out, and the rest stays.
        let Some(Answer::Chats(chats)) = answer(json!({ "chats": [3, { "name": 3 }, { "name": "Anna" }] })) else { panic!() };
        assert_eq!(chats.len(), 1);
    }

    #[test]
    fn the_script_can_tell_who_is_signed_out() {
        assert!(!SCRIPT.contains("/*SIGNED_OUT*/") && SCRIPT.contains("input[name=pass]"));
    }

    #[test]
    fn asks_until_there_is_an_answer() {
        let (mut reading, start) = (Reading::default(), Instant::now());
        assert!(!reading.may_open(1) && !reading.is_late(1, start));
        let first = reading.start(start);
        assert!(reading.is_on(first) && reading.may_open(1) && !reading.may_open(1));
        let late = start + Reading::PATIENCE + Duration::from_secs(1);
        assert!(!reading.is_late(1, start) && reading.is_late(1, late));
        assert!(reading.settle(1) && !reading.settle(1) && !reading.is_late(1, late));
        assert!(!reading.may_open(1));
        // Closed and opened again at once: the old timer finds out that it is not needed.
        reading.stop();
        assert!(!reading.is_open() && !reading.is_on(first));
        let second = reading.start(start);
        assert!(reading.is_on(second) && !reading.is_on(first) && reading.may_open(1));
    }
}
