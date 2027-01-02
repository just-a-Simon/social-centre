//! Unread messages of all services in one list. What is read here only passes from a page to the bar: it is never written
//! to the disk or to the log, and it is gone once the app is locked.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, sync::LazyLock, time::{Duration, Instant}};

/// Asks a page for its unread chats; `parse` reads the answer.
pub static SCRIPT: LazyLock<String> =
    LazyLock::new(|| include_str!("ui/inbox.js").replace("/*SIGNED_OUT*/false", include_str!("ui/signed-out.js")));

/// How often to look while the list is open.
pub const INTERVAL: Duration = Duration::from_secs(1);

/// How often to look at the conversation in the small window.
pub const TALK_INTERVAL: Duration = Duration::from_millis(400);

/// The same while something is being sent, as this keeps the clocks of the page going; see `wake` in `chats.js`.
pub const SENDING_INTERVAL: Duration = Duration::from_millis(80);

/// The longest message that the small window takes, in bytes.
pub const LONGEST: usize = 40_000;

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
const MAX_LINES: usize = 60;

fn cut(text: &mut String, most: usize) {
    if let Some((end, _)) = text.char_indices().nth(most) {
        text.truncate(end);
        text.push('…');
    }
}

/// `answer` is the result of `SCRIPT`: JSON in a JSON string, or null.
pub fn parse(answer: &str) -> Option<Answer> {
    let answer: String = serde_json::from_str(answer).ok()?;
    let mut answer: Value = serde_json::from_str(&answer).ok()?;
    if answer.get("signed_out") == Some(&Value::Bool(true)) {
        return Some(Answer::SignedOut);
    }
    let Value::Array(chats) = answer.get_mut("chats")?.take() else { return None };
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

/// One conversation, as its page shows it.
#[derive(Deserialize, Serialize, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Talk {
    /// Whether the page has opened it.
    pub ready: bool,
    pub writable: bool,
    /// The page needs the user, such as for a PIN.
    pub asks: bool,
    /// Why nobody can write there, in the words of the page.
    pub reason: String,
    pub messages: Vec<Line>,
    /// What became of the messages that were written in the small window: their key, state and what went wrong.
    pub said: Vec<(String, String, String)>,
}

#[derive(Deserialize, Serialize, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Line {
    pub id: String,
    /// A date, for example, in place of a message.
    pub note: String,
    pub mine: bool,
    pub author: String,
    pub text: String,
    pub time: String,
    pub state: String,
}

/// Asks the page for the conversation at `path`; `parse_talk` reads the answer.
pub fn talk_script(path: &str) -> String {
    ask("talk", &json!({ "path": path }), "talk")
}

/// Hands a message over to the page, which sends it through its own box. True if the page takes it.
pub fn say_script(path: &str, text: &str, key: &str) -> String {
    ask("say", &json!({ "path": path, "text": text, "key": key }), "taken")
}

/// Goes to the chat at `path`. True if the page can do that by itself.
pub fn open_script(path: &str) -> String {
    ask("open", &json!({ "path": path }), "opened")
}

fn ask(what: &str, question: &Value, answer: &str) -> String {
    format!(
        "(() => {{ const question = {question}
        dispatchEvent(new CustomEvent('social-centre-{what}', {{ detail: question }}))
        return JSON.stringify(question.{answer} ?? null) }})()"
    )
}

pub fn is_yes(answer: &str) -> bool {
    serde_json::from_str::<String>(answer).is_ok_and(|answer| answer == "true")
}

pub fn parse_talk(answer: &str) -> Option<Talk> {
    let answer: String = serde_json::from_str(answer).ok()?;
    let mut talk: Talk = serde_json::from_str::<Option<Talk>>(&answer).ok()??;
    talk.messages.drain(..talk.messages.len().saturating_sub(MAX_LINES));
    for line in &mut talk.messages {
        cut(&mut line.text, MAX_LETTERS);
        for text in [&mut line.id, &mut line.note, &mut line.author, &mut line.time, &mut line.state] {
            cut(text, MAX_NAME);
        }
    }
    cut(&mut talk.reason, MAX_NAME);
    talk.said.truncate(MAX_LINES);
    Some(talk)
}

/// The conversation that is open in the small window.
pub struct Open {
    pub index: usize,
    pub path: String,
    turn: u32,
    /// Keys of messages that the page has not reported yet.
    waiting: HashSet<String>,
    /// Since when the window is closed. What is on its way is still sent.
    closed: Option<Instant>,
}

impl Open {
    /// How long a message may take once the window is closed.
    const PATIENCE: Duration = Duration::from_secs(25);

    pub fn new(index: usize, path: String, turn: u32) -> Self {
        Self { index, path, turn, waiting: HashSet::new(), closed: None }
    }

    pub fn is(&self, turn: u32) -> bool {
        self.turn == turn
    }

    pub fn wait_for(&mut self, key: &str) {
        self.waiting.insert(key.into());
    }

    pub fn note(&mut self, talk: &Talk) {
        for (key, state, _) in &talk.said {
            if state != "waiting" {
                self.waiting.remove(key);
            }
        }
    }

    /// How long to wait before the next look.
    pub fn interval(&self) -> Duration {
        if self.waiting.is_empty() { TALK_INTERVAL } else { SENDING_INTERVAL }
    }

    pub fn forget(&mut self, key: &str) {
        self.waiting.remove(key);
    }

    pub fn close(&mut self, now: Instant) {
        self.closed.get_or_insert(now);
    }

    /// Whether nobody needs its page any more.
    pub fn is_over(&self, now: Instant) -> bool {
        self.closed.is_some_and(|since| self.waiting.is_empty() || now.duration_since(since) > Self::PATIENCE)
    }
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
    /// Services whose own page has answered, so that nothing else has to be opened for a chat.
    by_page: HashSet<usize>,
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

    pub fn note_page(&mut self, index: usize) {
        self.by_page.insert(index);
    }

    pub fn can_ask_page(&self, index: usize) -> bool {
        self.by_page.contains(&index)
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
    fn reads_a_conversation() {
        let text = |value: Value| json!(value.to_string()).to_string();
        let talk = parse_talk(&text(json!({ "ready": true, "writable": true, "said": [["k1", "sent", ""]],
            "messages": [{ "id": "1", "text": "Hej", "mine": true, "state": "read" }, { "id": "2", "note": "Dzisiaj" }] }))).unwrap();
        assert!(talk.ready && talk.writable && !talk.asks);
        assert_eq!((talk.messages[0].text.as_str(), talk.messages[1].note.as_str()), ("Hej", "Dzisiaj"));
        assert_eq!(talk.said, [("k1".into(), "sent".into(), String::new())]);
        for nothing in ["null", "\"null\"", "3", "\"{\\\"messages\\\":3}\""] {
            assert_eq!(parse_talk(nothing), None, "{nothing}");
        }
        let long = json!({ "id": "x", "text": "ó".repeat(MAX_LETTERS + 9) });
        let talk = parse_talk(&text(json!({ "messages": vec![long; MAX_LINES + 9] }))).unwrap();
        assert_eq!((talk.messages.len(), talk.messages[0].text.chars().count()), (MAX_LINES, MAX_LETTERS + 1));
    }

    #[test]
    fn a_message_cannot_become_a_part_of_the_script() {
        let script = say_script("/messages/t/1", "\"}); alert(1) //\n\u{2028}", "k");
        assert!(script.contains(r#""text":"\"}); alert(1) //\n"#), "{script}");
        assert!(is_yes("\"true\"") && !is_yes("\"false\"") && !is_yes("null") && !is_yes("true"));
    }

    #[test]
    fn a_closed_window_waits_for_what_is_on_its_way() {
        let now = Instant::now();
        let mut open = Open::new(2, "/direct/t/1/".into(), 7);
        assert!(open.is(7) && !open.is(6) && !open.is_over(now));
        assert_eq!(open.interval(), TALK_INTERVAL);
        open.wait_for("a");
        assert_eq!(open.interval(), SENDING_INTERVAL);
        open.close(now);
        assert!(!open.is_over(now) && open.is_over(now + Open::PATIENCE + Duration::from_secs(1)));
        open.note(&Talk { said: vec![("a".into(), "waiting".into(), String::new())], ..Talk::default() });
        assert!(!open.is_over(now));
        open.note(&Talk { said: vec![("a".into(), "sent".into(), String::new())], ..Talk::default() });
        assert!(open.is_over(now));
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
