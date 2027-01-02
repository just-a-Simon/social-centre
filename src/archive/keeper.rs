//! Keeps the copies of conversations while the app is unlocked: takes in what pages tell, asks for photos, and compares
//! one conversation with its page on request. Knows nothing of pages themselves; `recording.rs` asks them.
use super::{Conversation, Kind, Snapshot, report::Report, store::Store};
use crate::inbox;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{collections::BTreeMap, time::{Duration, Instant}};

/// How far back a conversation is compared, in milliseconds.
pub const PERIOD: i64 = 14 * 24 * 60 * 60 * 1000;
/// How often to look at open conversations, and how often while one is compared or a photo is on its way.
pub const INTERVAL: Duration = Duration::from_secs(3);
pub const BUSY_INTERVAL: Duration = Duration::from_millis(300);
/// How long a page may take to open a conversation, and to go back in it.
const TO_OPEN: Duration = Duration::from_secs(40);
const TO_COMPARE: Duration = Duration::from_secs(300);

/// Pages are strangers, so there is a limit to what they can put into the archive.
const MAX_MESSAGES: usize = 20_000;
const MAX_LETTERS: usize = 20_000;
const MAX_NAME: usize = 200;
const MAX_MEDIA: usize = 20;
const MAX_CHATS: usize = 50;
const MAX_TRIES: u8 = 3;

/// What the list of chats tells of one with something new.
#[derive(Deserialize, Default, Debug)]
#[serde(default)]
pub struct Listed {
    pub id: String,
    pub path: String,
    pub name: String,
    pub texts: Vec<String>,
    pub time: String,
}

#[derive(Deserialize, Default, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Rewind {
    /// Nobody has asked for it, or not for this conversation.
    #[default]
    No,
    /// At the newest message, and nothing has come for a while.
    End,
    Older,
    Done,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
pub struct Answer {
    /// Whoever is signed in.
    pub account: String,
    pub chats: Vec<Listed>,
    pub open: Option<Snapshot>,
    pub rewind: Rewind,
}

/// Asks a page for what it shows; `parse` reads the answer.
pub fn script() -> String {
    inbox::ask("archive", &json!({}), "answer")
}

/// Asks a page to go back in the conversation until `since`, in milliseconds. The answers of `script` tell how far it is.
pub fn rewind_script(id: &str, since: i64) -> String {
    inbox::ask("rewind", &json!({ "id": id, "since": since }), "taken")
}

/// Asks a page for a photo or the like; `parse_media` reads the answer.
pub fn media_script(src: &str) -> String {
    inbox::ask("media", &json!({ "src": src }), "media")
}

pub fn parse(answer: &str) -> Option<Answer> {
    let answer: String = serde_json::from_str(answer).ok()?;
    let mut answer: Answer = serde_json::from_str::<Option<Answer>>(&answer).ok()??;
    inbox::cut(&mut answer.account, MAX_NAME);
    answer.chats.truncate(MAX_CHATS);
    for chat in &mut answer.chats {
        chat.texts.truncate(MAX_CHATS);
        chat.texts.iter_mut().for_each(|text| inbox::cut(text, MAX_LETTERS));
        [&mut chat.id, &mut chat.path, &mut chat.name, &mut chat.time].into_iter().for_each(|text| inbox::cut(text, MAX_NAME));
    }
    if let Some(open) = &mut answer.open {
        open.messages.drain(..open.messages.len().saturating_sub(MAX_MESSAGES));
        [&mut open.id, &mut open.path, &mut open.name, &mut open.session].into_iter().for_each(|text| inbox::cut(text, MAX_NAME));
        for seen in &mut open.messages {
            inbox::cut(&mut seen.text, MAX_LETTERS);
            [&mut seen.id, &mut seen.author, &mut seen.time, &mut seen.note].into_iter().for_each(|text| inbox::cut(text, MAX_NAME));
            seen.media.truncate(MAX_MEDIA);
            seen.media.iter_mut().for_each(|media| inbox::cut(&mut media.src, MAX_NAME));
        }
    }
    Some(answer)
}

#[derive(Debug, PartialEq)]
pub enum Media {
    Waiting,
    Ready(Vec<u8>),
    /// Too large, or nobody can get it.
    Lost,
    Failed,
}

pub fn parse_media(answer: &str) -> Media {
    use base64::{Engine, prelude::BASE64_STANDARD};
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct Told { state: String, data: String }
    let told: Option<Told> = serde_json::from_str::<String>(answer).ok().and_then(|answer| serde_json::from_str(&answer).ok());
    match told {
        Some(Told { state, .. }) if state == "waiting" => Media::Waiting,
        Some(Told { state, .. }) if state == "lost" => Media::Lost,
        Some(Told { state, data }) if state == "ready" => match BASE64_STANDARD.decode(data) {
            Ok(bytes) if !bytes.is_empty() && bytes.len() <= super::store::LARGEST => Media::Ready(bytes),
            _ => Media::Lost,
        },
        _ => Media::Failed,
    }
}

/// Which conversation of which service and account.
pub type Id = (String, String, String);

/// A photo that the archive does not have yet.
#[derive(Clone, Debug, PartialEq)]
pub struct Picture {
    pub of: Id,
    n: u64,
    at: usize,
    pub src: String,
}

struct Entry {
    copy: Conversation,
    dirty: bool,
    /// Photos can only be had while the page shows them.
    is_shown: bool,
}

/// A comparison on its way.
struct Run {
    of: Id,
    from: i64,
    started: Instant,
    /// Since when the page is going back, once it does.
    rewinding: Option<Instant>,
    /// How many times the page was loaded again meanwhile.
    restarts: u8,
    looks: u8,
    reached: Option<i64>,
}

#[derive(Debug)]
pub enum Outcome {
    /// Nothing to do yet.
    Going,
    /// The page shows the conversation, and can be asked to go back.
    Rewind { id: String, since: i64 },
    Done(Box<Report>),
}

/// A conversation in the list of the panel.
#[derive(Serialize, Debug, PartialEq)]
pub struct Entered {
    pub service: String,
    pub account: String,
    pub id: String,
    pub name: String,
    pub count: usize,
    pub differences: usize,
    #[serde(skip)]
    last: i64,
}

pub struct Keeper {
    store: Store,
    open: BTreeMap<Id, Entry>,
    run: Option<Run>,
    /// How many files nobody can read.
    pub broken: usize,
}

impl Keeper {
    pub fn new(store: Store) -> Self {
        let (all, broken) = store.all();
        let open = all.into_iter().map(|copy| ((copy.service.clone(), copy.account.clone(), copy.id.clone()), Entry { copy, dirty: false, is_shown: false })).collect();
        Self { store, open, run: None, broken }
    }

    /// Takes in what a page shows. True if the list of the panel looks different now.
    pub fn note(&mut self, service: &str, answer: &Answer, now: i64) -> bool {
        // Nobody is signed in, or nobody knows who.
        if answer.account.is_empty() {
            return false;
        }
        let id = |id: &str| (service.to_owned(), answer.account.clone(), id.to_owned());
        let mut changed = false;
        for chat in answer.chats.iter().filter(|chat| !chat.id.is_empty()) {
            // Only of someone whose conversation is kept, or a list would be all there is.
            let Some(entry) = self.open.get_mut(&id(&chat.id)) else { continue };
            for text in &chat.texts {
                entry.dirty |= entry.copy.preview(text, &chat.time, now);
            }
        }
        for (key, entry) in &mut self.open {
            if key.0 == service {
                entry.is_shown = false;
            }
        }
        let Some(page) = answer.open.as_ref().filter(|page| !page.id.is_empty()) else { return changed };
        let of = id(&page.id);
        let is_run = self.run.as_ref().is_some_and(|run| run.of == of && run.rewinding.is_some());
        let sure = is_run && answer.rewind == Rewind::End;
        let is_new = !self.open.contains_key(&of);
        let entry = self.open.entry(of.clone()).or_insert_with(|| Entry { copy: Conversation::new(service, &answer.account, &page.id), dirty: false, is_shown: true });
        let before = (entry.copy.records.len(), entry.copy.differences());
        entry.dirty |= entry.copy.merge(page, now, sure).changed;
        entry.is_shown = true;
        changed |= is_new || before != (entry.copy.records.len(), entry.copy.differences());
        if is_new && entry.copy.records.is_empty() {
            self.open.remove(&of);
            return false;
        }
        if let Some(run) = self.run.as_mut().filter(|_| is_run) {
            let oldest = page.messages.iter().find_map(|seen| seen.stamp);
            run.reached = match (run.reached, oldest) {
                (Some(known), Some(oldest)) => Some(known.min(oldest)),
                (known, oldest) => known.or(oldest),
            };
            if answer.rewind == Rewind::Done {
                run.looks += 1;
            }
        }
        changed
    }

    /// The next photo that a page shows and the archive does not have. `may_ask` is for the services whose pages are open.
    pub fn picture(&self, may_ask: impl Fn(&str) -> bool) -> Option<Picture> {
        self.open.iter().filter(|(of, entry)| entry.is_shown && may_ask(&of.0)).find_map(|(of, entry)| {
            // The newest first: those are most likely to be deleted.
            entry.copy.records.iter().rev().find_map(|record| {
                let at = record.media.iter().position(|kept| kept.file.is_none() && !kept.lost && !kept.src.is_empty() && kept.tries < MAX_TRIES)?;
                Some(Picture { of: of.clone(), n: record.n, at, src: record.media[at].src.clone() })
            })
        })
    }

    pub fn note_media(&mut self, picture: &Picture, media: Media) -> Result<(), Box<dyn std::error::Error>> {
        let Some(entry) = self.open.get_mut(&picture.of) else { return Ok(()) };
        let Some(kept) = entry.copy.records.iter_mut().find(|record| record.n == picture.n).and_then(|record| record.media.get_mut(picture.at)) else { return Ok(()) };
        // The page may show another one there by now.
        if kept.src != picture.src || kept.file.is_some() {
            return Ok(());
        }
        match media {
            Media::Waiting => return Ok(()),
            Media::Failed => {
                kept.tries += 1;
                return Ok(());
            }
            Media::Lost => kept.lost = true,
            Media::Ready(bytes) => {
                kept.tries += 1;
                kept.file = Some(self.store.keep(&bytes)?);
            }
        }
        entry.dirty = true;
        Ok(())
    }

    /// Writes what has changed. What cannot be written is tried again the next time.
    pub fn save(&mut self) -> Result<(), Box<dyn std::error::Error>> {
        for entry in self.open.values_mut().filter(|entry| entry.dirty) {
            self.store.save(&entry.copy)?;
            entry.dirty = false;
        }
        Ok(())
    }

    /// For the panel: the newest conversation first.
    pub fn list(&self) -> Vec<Entered> {
        let mut list: Vec<Entered> = self.open.iter().map(|((service, account, id), Entry { copy, .. })| Entered {
            service: service.clone(),
            account: account.clone(),
            id: id.clone(),
            name: copy.name.clone(),
            count: copy.records.iter().filter(|record| !record.hole).count(),
            differences: copy.differences(),
            last: copy.records.last().map_or(0, |record| record.when()),
        }).collect();
        list.sort_by_key(|entered| std::cmp::Reverse(entered.last));
        list
    }

    /// Begins to compare a conversation with its page, and gives the path that the page has to open.
    pub fn compare(&mut self, of: &Id, now: i64, at: Instant) -> Option<String> {
        let path = self.open.get(of)?.copy.path.clone();
        self.run = Some(Run { of: of.clone(), from: now - PERIOD, started: at, rewinding: None, restarts: 0, looks: 0, reached: None });
        Some(path)
    }

    pub fn running(&self) -> Option<&Id> {
        self.run.as_ref().map(|run| &run.of)
    }

    pub fn stop(&mut self) {
        self.run = None;
    }

    /// The page has begun to go back, or cannot do it yet.
    pub fn note_rewinding(&mut self, taken: bool, at: Instant) {
        if let Some(run) = &mut self.run {
            run.rewinding = taken.then_some(run.rewinding.unwrap_or(at));
        }
    }

    /// What the comparison needs next. An error says why there will not be any.
    pub fn step(&mut self, answer: Option<&Answer>, now: i64, at: Instant) -> Result<Outcome, &'static str> {
        let Some(run) = &mut self.run else { return Ok(Outcome::Going) };
        let is_open = answer.is_some_and(|answer| answer.open.as_ref().is_some_and(|page| page.id == run.of.2) && answer.account == run.of.1);
        let Some(since) = run.rewinding else {
            if is_open {
                return Ok(Outcome::Rewind { id: run.of.2.clone(), since: run.from });
            }
            return if at > run.started + TO_OPEN { Err("not_opened") } else { Ok(Outcome::Going) };
        };
        if is_open && answer.is_some_and(|answer| answer.rewind == Rewind::No) {
            // The page was loaded again, or the user has gone to another conversation and back.
            if run.restarts == MAX_TRIES {
                return Err("interrupted");
            }
            run.restarts += 1;
            (run.rewinding, run.looks, run.started) = (None, 0, at);
            return Ok(Outcome::Going);
        }
        if answer.is_some_and(|answer| answer.open.is_some()) && !is_open {
            return Err("left");
        }
        let is_late = at > since + TO_COMPARE;
        // One look may be at a page that is just being drawn.
        if run.looks < 2 && !is_late {
            return Ok(Outcome::Going);
        }
        let Some(run) = self.run.take() else { return Ok(Outcome::Going) };
        let Some(entry) = self.open.get(&run.of) else { return Err("gone") };
        Ok(Outcome::Done(Box::new(Report::new(&entry.copy, run.from, now, run.reached))))
    }

    pub fn store(&self) -> &Store {
        &self.store
    }
}

/// For the log: what kinds of files are kept says nothing about anyone.
impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Image => "image",
            Kind::Sticker => "sticker",
            Kind::Video => "video",
            Kind::Audio => "audio",
            Kind::File => "file",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::{Seen, Shown};
    use zeroize::Zeroizing;

    fn keeper(name: &str) -> (Keeper, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("social-centre-keeper-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        (Keeper::new(Store::new(dir.clone(), Zeroizing::new([7; 32]))), dir)
    }

    fn answer(texts: &[&str], rewind: Rewind) -> Answer {
        let messages = texts.iter().enumerate()
            .map(|(n, text)| Seen { id: text.to_string(), text: text.to_string(), stamp: Some(1_000_000 + n as i64), ..Seen::default() }).collect();
        let open = Snapshot { id: "anna".into(), path: "/t/anna".into(), name: "Anna".into(), session: "one".into(), at_end: true, messages };
        Answer { account: "me".into(), open: Some(open), rewind, ..Answer::default() }
    }

    fn anna() -> Id {
        ("messenger".into(), "me".into(), "anna".into())
    }

    #[test]
    fn a_comparison_finds_what_was_deleted_while_the_app_was_closed() {
        let (mut keeper, dir) = keeper("compare");
        assert!(keeper.note("messenger", &answer(&["a", "b", "c", "d"], Rewind::No), 1));
        keeper.save().unwrap();

        let mut keeper = Keeper::new(Store::new(dir.clone(), Zeroizing::new([7; 32])));
        assert_eq!((keeper.broken, keeper.list()[0].name.as_str(), keeper.list()[0].count), (0, "Anna", 4));
        let at = Instant::now();
        assert!(keeper.compare(&("messenger".into(), "me".into(), "nobody".into()), 2_000_000, at).is_none());
        assert_eq!(keeper.compare(&anna(), 2_000_000, at).as_deref(), Some("/t/anna"));
        // Another conversation is still on the screen.
        let mut other = answer(&["x"], Rewind::No);
        other.open.as_mut().unwrap().id = "ola".into();
        assert!(matches!(keeper.step(Some(&other), 0, at), Ok(Outcome::Going)));
        assert!(matches!(keeper.step(Some(&answer(&[], Rewind::No)), 0, at), Ok(Outcome::Rewind { id, .. }) if id == "anna"));
        keeper.note_rewinding(true, at);
        for rewind in [Rewind::End, Rewind::Older, Rewind::Done, Rewind::Done] {
            let now = Answer { rewind, ..answer(&["a", "c"], rewind) };
            assert!(keeper.running().is_some());
            keeper.note("messenger", &now, 1_500_000);
            if let Outcome::Done(report) = keeper.step(Some(&now), 2_000_000, at).unwrap() {
                assert_eq!(rewind, Rewind::Done);
                let found: Vec<_> = report.different().map(|record| record.text.as_str()).collect();
                assert_eq!(found, ["b", "d"]);
                assert!(keeper.running().is_none());
                assert_eq!(keeper.list()[0].differences, 2);
                return std::fs::remove_dir_all(dir).unwrap();
            }
        }
        panic!("it never ended");
    }

    #[test]
    fn a_comparison_says_when_it_cannot_go_on() {
        let (mut keeper, _) = keeper("stuck");
        keeper.note("messenger", &answer(&["a"], Rewind::No), 1);
        let at = Instant::now();
        keeper.compare(&anna(), 2, at);
        assert_eq!(keeper.step(None, 2, at + TO_OPEN * 2).unwrap_err(), "not_opened");
        keeper.note_rewinding(true, at);
        // A page that was loaded again is asked again, but not for ever.
        for _ in 0..MAX_TRIES {
            assert!(matches!(keeper.step(Some(&answer(&["a"], Rewind::No)), 2, at), Ok(Outcome::Going)));
            assert!(matches!(keeper.step(Some(&answer(&["a"], Rewind::No)), 2, at), Ok(Outcome::Rewind { .. })));
            keeper.note_rewinding(true, at);
        }
        assert_eq!(keeper.step(Some(&answer(&["a"], Rewind::No)), 2, at).unwrap_err(), "interrupted");
        let mut other = answer(&["x"], Rewind::No);
        other.open.as_mut().unwrap().id = "ola".into();
        assert_eq!(keeper.step(Some(&other), 2, at).unwrap_err(), "left");
        // A page that never ends still gives what it had.
        assert!(matches!(keeper.step(None, 2, at + TO_COMPARE * 2), Ok(Outcome::Done(_))));
    }

    #[test]
    fn accounts_do_not_mix_and_nobody_is_kept_without_one() {
        let (mut keeper, _) = keeper("accounts");
        keeper.note("messenger", &answer(&["a"], Rewind::No), 1);
        keeper.note("messenger", &Answer { account: "you".into(), ..answer(&["b"], Rewind::No) }, 1);
        assert!(!keeper.note("messenger", &Answer { account: String::new(), ..answer(&["c"], Rewind::No) }, 1));
        assert_eq!(keeper.list().len(), 2);
        assert!(keeper.list().iter().all(|entered| entered.count == 1));
    }

    #[test]
    fn photos_are_fetched_once_while_the_page_shows_them() {
        let (mut keeper, dir) = keeper("photos");
        let mut with_photo = answer(&["a", "b"], Rewind::No);
        with_photo.open.as_mut().unwrap().messages[1].media = vec![Shown { kind: Kind::Image, src: "1".into() }, Shown { kind: Kind::Video, src: "2".into() }];
        keeper.note("messenger", &with_photo, 1);
        assert!(keeper.picture(|_| false).is_none());
        let first = keeper.picture(|_| true).unwrap();
        keeper.note_media(&first, Media::Waiting).unwrap();
        assert_eq!(keeper.picture(|_| true).unwrap(), first);
        keeper.note_media(&first, Media::Ready(b"photo".to_vec())).unwrap();
        let second = keeper.picture(|_| true).unwrap();
        assert_eq!(second.src, "2");
        for _ in 0..MAX_TRIES {
            keeper.note_media(&second, Media::Failed).unwrap();
        }
        assert!(keeper.picture(|_| true).is_none());
        // The page goes on to someone else, where its pictures have other names.
        keeper.note("messenger", &with_photo, 2);
        keeper.note("messenger", &Answer { open: None, ..answer(&[], Rewind::No) }, 3);
        assert!(keeper.picture(|_| true).is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_list_of_chats_adds_only_to_conversations_that_are_kept() {
        let (mut keeper, _) = keeper("list");
        let listed = |id: &str, text: &str| Answer {
            account: "me".into(), chats: vec![Listed { id: id.into(), texts: vec![text.into()], ..Listed::default() }], ..Answer::default() };
        keeper.note("messenger", &listed("ola", "Hej"), 1);
        assert!(keeper.list().is_empty());
        keeper.note("messenger", &answer(&["a"], Rewind::No), 1);
        keeper.note("messenger", &listed("anna", "Zaraz to usunę"), 2);
        assert_eq!(keeper.list()[0].count, 2);
    }

    #[test]
    fn answers_of_pages_are_limited() {
        let told = |value: serde_json::Value| serde_json::to_string(&value.to_string()).unwrap();
        for bad in ["null", "1", "\"null\"", "\"[]\"", "\"x\"", ""] {
            assert!(parse(bad).is_none_or(|answer| answer.account.is_empty()), "{bad}");
            assert_eq!(parse_media(bad), Media::Failed, "{bad}");
        }
        let many: Vec<_> = (0..MAX_MESSAGES + 5).map(|n| json!({ "id": n.to_string() })).collect();
        let page = parse(&told(json!({ "account": "me", "open": { "id": "a", "messages": many }, "rewind": "older" }))).unwrap();
        let messages = page.open.unwrap().messages;
        // The newest ones are at the end.
        assert_eq!((messages.len(), messages.last().unwrap().id.as_str(), page.rewind), (MAX_MESSAGES, "20004", Rewind::Older));
        let long = parse(&told(json!({ "account": "me", "open": { "id": "a", "messages": [{ "text": "ż".repeat(MAX_LETTERS * 2), "author": "x".repeat(999) }] } }))).unwrap();
        let message = &long.open.unwrap().messages[0];
        assert!(message.text.chars().count() <= MAX_LETTERS + 1 && message.author.len() <= MAX_NAME + 4);
        assert_eq!(parse_media(&told(json!({ "state": "ready", "data": "aGVq" }))), Media::Ready(b"hej".to_vec()));
        assert_eq!(parse_media(&told(json!({ "state": "ready", "data": "!" }))), Media::Lost);
        assert_eq!(parse_media(&told(json!({ "state": "waiting" }))), Media::Waiting);
    }
}
