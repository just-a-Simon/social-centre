//! What is written in the small window: the conversation that is open there, and the messages on their way. Knows nothing
//! of windows and pages; `App` does what this decides.
use crate::inbox::{Said, Talk};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

/// How often to look at the open conversation.
const INTERVAL: Duration = Duration::from_millis(400);
/// The same while a page is sending, as this keeps its clocks going; see `wake` in `chats.js`.
const SENDING_INTERVAL: Duration = Duration::from_millis(80);

pub struct Letter {
    pub index: usize,
    pub path: String,
    pub key: String,
    pub text: Zeroizing<String>,
    /// Whether the page has it. Until then it is offered again and again.
    taken: bool,
    /// Since when nothing has happened for its service.
    since: Instant,
}

struct Open {
    index: usize,
    path: String,
    since: Instant,
    /// Whether the page has opened it, or it is in the log that it has not.
    settled: bool,
}

/// A message that did not go out.
#[derive(Debug, PartialEq)]
pub struct Failure {
    pub index: usize,
    pub key: String,
    /// In words for the user; empty if the page has said nothing.
    pub why: String,
    /// For the log.
    pub reason: &'static str,
}

#[derive(Default)]
pub struct Desk {
    open: Option<Open>,
    /// The oldest one first.
    letters: Vec<Letter>,
}

impl Desk {
    /// How long a service may take for its next message. A chat may have to open first, and a page may be slow.
    const PATIENCE: Duration = Duration::from_secs(30);
    const PATIENCE_TO_OPEN: Duration = Duration::from_secs(20);

    pub fn open(&mut self, index: usize, path: String, now: Instant) {
        self.open = Some(Open { index, path, since: now, settled: false });
    }

    /// What is on its way is still sent.
    pub fn close(&mut self) {
        self.open = None;
    }

    pub fn is_open(&self, index: usize, path: &str) -> bool {
        self.open.as_ref().is_some_and(|open| open.index == index && open.path == path)
    }

    pub fn write(&mut self, index: usize, path: String, key: String, text: Zeroizing<String>, now: Instant) {
        self.letters.push(Letter { index, path, key, text, taken: false, since: now });
    }

    /// Whether the page of this service is needed, for the conversation or for what is on its way.
    pub fn needs(&self, index: usize) -> bool {
        self.open.as_ref().is_some_and(|open| open.index == index) || self.letters.iter().any(|letter| letter.index == index)
    }

    /// Where to look: one chat of each service, as a page tells of all its messages at once.
    pub fn places(&self) -> Vec<(usize, String)> {
        let mut places: Vec<(usize, String)> = Vec::new();
        let open = self.open.iter().map(|open| (open.index, &open.path));
        for (index, path) in open.chain(self.letters.iter().map(|letter| (letter.index, &letter.path))) {
            if !places.iter().any(|&(known, _)| known == index) {
                places.push((index, path.clone()));
            }
        }
        places
    }

    /// What to offer to the pages now: for each service the first message that it does not have, so that they keep
    /// their order.
    pub fn to_offer(&self) -> Vec<&Letter> {
        let mut first: Vec<&Letter> = Vec::new();
        for letter in self.letters.iter().filter(|letter| !letter.taken) {
            if !first.iter().any(|known| known.index == letter.index) {
                first.push(letter);
            }
        }
        first
    }

    pub fn note_taken(&mut self, key: &str) {
        if let Some(letter) = self.letters.iter_mut().find(|letter| letter.key == key) {
            letter.taken = true;
        }
    }

    /// Takes what the page of a service says. Returns what did not go out.
    pub fn note(&mut self, index: usize, path: &str, talk: &Talk, now: Instant) -> Vec<Failure> {
        if let Some(open) = self.open.as_mut().filter(|open| talk.ready && open.index == index && open.path == path) {
            open.settled = true;
        }
        let mut failures = Vec::new();
        for Said(key, state, why, code) in &talk.said {
            let at = self.letters.iter().position(|letter| letter.index == index && letter.key == *key);
            let Some(at) = at.filter(|_| state == "sent" || state == "failed") else { continue };
            self.letters.remove(at);
            self.letters.iter_mut().filter(|letter| letter.index == index).for_each(|letter| letter.since = now);
            if state == "failed" {
                failures.push(Failure { index, key: key.clone(), why: why.clone(), reason: reason(code) });
            }
        }
        failures
    }

    /// Messages that nobody has answered for. They are given up.
    pub fn overdue(&mut self, now: Instant) -> Vec<Failure> {
        let is_late = |letter: &mut Letter| now.duration_since(letter.since) > Self::PATIENCE;
        self.letters
            .extract_if(.., is_late)
            .map(|letter| Failure { index: letter.index, key: letter.key, why: String::new(), reason: "no_answer" })
            .collect()
    }

    /// The service whose page does not open the conversation, once.
    pub fn stuck(&mut self, now: Instant) -> Option<usize> {
        let open = self.open.as_mut().filter(|open| !open.settled && now.duration_since(open.since) > Self::PATIENCE_TO_OPEN)?;
        open.settled = true;
        Some(open.index)
    }

    /// How long until the next look, if there is anything to look at.
    pub fn interval(&self) -> Option<Duration> {
        if self.letters.iter().any(|letter| letter.taken) {
            return Some(SENDING_INTERVAL);
        }
        (self.open.is_some() || !self.letters.is_empty()).then_some(INTERVAL)
    }
}

/// Only these get into the log: whatever else a page says may quote what someone has written.
fn reason(code: &str) -> &'static str {
    ["not_opened", "not_ready", "text_refused", "unsure"].into_iter().find(|known| *known == code).unwrap_or("other")
}

#[derive(Debug, PartialEq)]
pub enum Source {
    /// The page on the icon of the service.
    Page,
    /// The one that was opened only for the panel.
    Reader,
    /// Neither is there, so one has to be opened first.
    NewPage,
    NewReader,
}

/// Which page shows the chats of a service. `answers` is whether its own page has told of chats since the panel was
/// opened; that of Instagram may show posts, and then stays as it is.
pub fn source(keep_alive: bool, has_page: bool, answers: bool, has_reader: bool) -> Source {
    match (has_reader, has_page && (keep_alive || answers), keep_alive) {
        (true, ..) => Source::Reader,
        (_, true, _) => Source::Page,
        (.., true) => Source::NewPage,
        _ => Source::NewReader,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MESSENGER: usize = 0;
    const INSTAGRAM: usize = 2;

    fn says(said: &[(&str, &str, &str, &str)]) -> Talk {
        let said = said.iter().map(|(key, state, why, code)| Said(key.to_string(), state.to_string(), why.to_string(), code.to_string()));
        Talk { said: said.collect(), ..Talk::default() }
    }

    fn write(desk: &mut Desk, index: usize, path: &str, key: &str, now: Instant) {
        desk.write(index, path.into(), key.into(), Zeroizing::new(format!("text {key}")), now);
    }

    fn offered(desk: &Desk) -> Vec<&str> {
        desk.to_offer().iter().map(|letter| letter.key.as_str()).collect()
    }

    #[test]
    fn messages_to_one_service_keep_their_order() {
        let (mut desk, now) = (Desk::default(), Instant::now());
        for (index, key) in [(MESSENGER, "a"), (MESSENGER, "b"), (INSTAGRAM, "c")] {
            write(&mut desk, index, "/t/1", key, now);
        }
        assert_eq!(offered(&desk), ["a", "c"]);
        desk.note_taken("a");
        assert_eq!(offered(&desk), ["b", "c"]);
        desk.note_taken("b");
        desk.note_taken("c");
        assert!(offered(&desk).is_empty());
    }

    #[test]
    fn a_message_is_followed_to_its_end_whatever_is_open() {
        let (mut desk, now) = (Desk::default(), Instant::now());
        desk.open(INSTAGRAM, "/direct/t/1/".into(), now);
        write(&mut desk, INSTAGRAM, "/direct/t/1/", "a", now);
        // On to another service, and then the window is closed.
        desk.open(MESSENGER, "/messages/t/2".into(), now);
        assert_eq!(desk.places(), [(MESSENGER, "/messages/t/2".into()), (INSTAGRAM, "/direct/t/1/".into())]);
        desk.close();
        assert!(desk.needs(INSTAGRAM) && !desk.needs(MESSENGER));
        assert_eq!(desk.places(), [(INSTAGRAM, "/direct/t/1/".into())]);
        // Another service cannot answer for it.
        assert_eq!(desk.note(MESSENGER, "", &says(&[("a", "failed", "", "")]), now), []);
        assert_eq!(desk.note(INSTAGRAM, "", &says(&[("a", "waiting", "", "")]), now), []);
        assert!(desk.needs(INSTAGRAM));
        let failures = desk.note(INSTAGRAM, "", &says(&[("a", "failed", "Nie wyszło", "text_refused")]), now);
        assert_eq!(failures, [Failure { index: INSTAGRAM, key: "a".into(), why: "Nie wyszło".into(), reason: "text_refused" }]);
        assert!(!desk.needs(INSTAGRAM) && desk.interval().is_none());
    }

    #[test]
    fn a_message_that_nobody_answers_for_is_given_up() {
        let (mut desk, start) = (Desk::default(), Instant::now());
        write(&mut desk, MESSENGER, "/t/1", "a", start);
        write(&mut desk, MESSENGER, "/t/2", "b", start);
        let later = start + Desk::PATIENCE;
        assert_eq!(desk.overdue(later), []);
        // One is through, so the next one gets its time from then on.
        desk.note(MESSENGER, "", &says(&[("a", "sent", "", "")]), later);
        assert_eq!(desk.overdue(later + Duration::from_secs(1)), []);
        let failures = desk.overdue(later + Desk::PATIENCE + Duration::from_secs(1));
        assert_eq!(failures, [Failure { index: MESSENGER, key: "b".into(), why: String::new(), reason: "no_answer" }]);
        assert!(desk.interval().is_none());
    }

    #[test]
    fn a_conversation_that_does_not_open_is_reported_once() {
        let (mut desk, start) = (Desk::default(), Instant::now());
        let late = start + Desk::PATIENCE_TO_OPEN + Duration::from_secs(1);
        desk.open(MESSENGER, "/t/1".into(), start);
        assert_eq!((desk.stuck(start), desk.stuck(late), desk.stuck(late)), (None, Some(MESSENGER), None));
        desk.open(MESSENGER, "/t/2".into(), start);
        desk.note(MESSENGER, "/t/1", &Talk { ready: true, ..Talk::default() }, start);
        assert_eq!(desk.stuck(late), Some(MESSENGER));
        desk.open(MESSENGER, "/t/2".into(), start);
        desk.note(MESSENGER, "/t/2", &Talk { ready: true, ..Talk::default() }, start);
        assert_eq!(desk.stuck(late), None);
    }

    #[test]
    fn looks_often_only_while_a_page_is_sending() {
        let (mut desk, now) = (Desk::default(), Instant::now());
        assert_eq!(desk.interval(), None);
        desk.open(MESSENGER, "/t/1".into(), now);
        assert_eq!(desk.interval(), Some(INTERVAL));
        write(&mut desk, MESSENGER, "/t/1", "a", now);
        assert_eq!(desk.interval(), Some(INTERVAL));
        desk.note_taken("a");
        assert_eq!(desk.interval(), Some(SENDING_INTERVAL));
    }

    #[test]
    fn what_a_page_says_gets_into_the_log_only_as_a_known_word() {
        assert_eq!(reason("not_opened"), "not_opened");
        assert_eq!(reason("Anna napisała: tajne"), "other");
    }

    #[test]
    fn a_page_that_shows_something_else_is_left_alone() {
        // Messenger has nothing but chats, so its own page will do, or has to be opened.
        assert_eq!(source(true, true, false, false), Source::Page);
        assert_eq!(source(true, false, false, false), Source::NewPage);
        // Instagram among its posts.
        assert_eq!(source(false, true, false, false), Source::NewReader);
        assert_eq!(source(false, true, true, false), Source::Page);
        assert_eq!(source(false, false, true, false), Source::NewReader);
        for (keep_alive, has_page, answers) in [(false, true, true), (false, false, false), (true, true, true)] {
            assert_eq!(source(keep_alive, has_page, answers, true), Source::Reader);
        }
    }
}
