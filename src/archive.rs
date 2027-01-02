//! The copy of conversations that the user may have kept: what it holds, and how it is compared with what a page shows
//! now. Knows nothing of pages and files. `store.rs` encrypts it, and `report.rs` writes the differences down.
//!
//! What matters most here is never to take a message for deleted that the page has only not loaded. So a message counts
//! as missing only between two others that are there, or at the end of a conversation that is known to be the end.
pub mod keeper;
pub mod report;
pub mod store;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Photos and the like, by what they are. What cannot be kept is still named.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Image,
    Sticker,
    Video,
    Audio,
    File,
}

/// A part of a message on a page.
#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Shown {
    pub kind: Kind,
    /// Where the page has it from; only for asking the page for it.
    pub src: String,
}

/// A message as a page shows it now.
#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Seen {
    /// The one that the service itself uses, which stays. Empty where the page does not tell it.
    pub id: String,
    pub mine: bool,
    pub author: String,
    pub text: String,
    /// As the page writes it, such as "12:34".
    pub time: String,
    /// The exact time, if the page knows it, in milliseconds.
    pub stamp: Option<i64>,
    pub media: Vec<Shown>,
    /// A date between messages.
    pub note: String,
    /// The page has something here that it has not drawn, so nothing can be said about this place.
    pub hole: bool,
    /// The service itself says that it was taken back.
    pub removed: bool,
}

/// Messages without a gap, the oldest one first.
#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Snapshot {
    /// What the service calls this conversation.
    pub id: String,
    pub path: String,
    pub name: String,
    /// Another one each time the page is loaded.
    pub session: String,
    /// Whether the last one is the newest of the conversation, as far as the page can tell.
    pub at_end: bool,
    pub messages: Vec<Seen>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Kept {
    pub kind: Kind,
    /// Its name in the store, once it is there.
    pub file: Option<String>,
    /// Nobody can get it any more, or it is too large.
    pub lost: bool,
    #[serde(skip)]
    pub src: String,
    #[serde(skip)]
    pub tries: u8,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Version {
    pub text: String,
    /// When something else was found in its place, in milliseconds.
    pub until: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Record {
    /// Its number in this conversation, which stays.
    pub n: u64,
    pub id: String,
    pub mine: bool,
    pub author: String,
    pub text: String,
    pub time: String,
    pub stamp: Option<i64>,
    /// When the app has seen it first, in milliseconds.
    pub seen: i64,
    pub media: Vec<Kept>,
    /// What it said before.
    pub was: Vec<Version>,
    /// When it was found to be missing, in milliseconds.
    pub gone: Option<i64>,
    /// Only known from the list of chats, which may also tell of a reaction or a call.
    pub preview: bool,
    /// Nobody knows what was here between the messages before and after.
    pub hole: bool,
    /// How many times in a row it was missing.
    #[serde(skip)]
    doubt: u8,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Conversation {
    /// The id of the service, and whoever is signed in there.
    pub service: String,
    pub account: String,
    pub id: String,
    pub path: String,
    pub name: String,
    next: u64,
    pub records: Vec<Record>,
    /// What was there at the last look: the session of the page, and the numbers of all messages up to the end.
    #[serde(skip)]
    last: Option<(String, HashSet<u64>)>,
}

/// What a look at a page has changed.
#[derive(Debug, Default, PartialEq)]
pub struct Merged {
    pub changed: bool,
    /// The first record that the page has now, by its place.
    pub first: Option<usize>,
}

const SPACE: fn(char) -> bool = |c: char| c.is_whitespace() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2060}' | '\u{2066}'..='\u{2069}' | '\u{feff}' | '\u{fe0f}');

fn bare(text: &str) -> String {
    text.chars().filter(|&c| !SPACE(c)).collect()
}

fn key(mine: bool, text: &str, time: &str) -> String {
    format!("{}\u{0}{}\u{0}{}", u8::from(mine), bare(time), bare(text))
}

impl Record {
    fn key(&self) -> String {
        if self.id.is_empty() { key(self.mine, &self.text, &self.time) } else { self.id.clone() }
    }

    /// When it was written, or seen first if nobody knows.
    pub fn when(&self) -> i64 {
        self.stamp.unwrap_or(self.seen)
    }

    pub fn is_different(&self) -> bool {
        self.gone.is_some() || !self.was.is_empty()
    }
}

impl Seen {
    fn key(&self) -> String {
        if self.id.is_empty() { key(self.mine, &self.text, &self.time) } else { self.id.clone() }
    }

    fn is_message(&self) -> bool {
        !self.hole && self.note.is_empty()
    }
}

/// Which record belongs to which message, both by their places: as many as possible without changing their order.
fn align(records: &[Record], page: &[Seen]) -> Vec<(usize, usize)> {
    let keys: Vec<String> = records.iter().map(Record::key).collect();
    let mut places: HashMap<&str, Vec<usize>> = HashMap::new();
    for (r, _) in records.iter().enumerate().filter(|(_, record)| !record.hole && !record.preview) {
        places.entry(&keys[r]).or_default().push(r);
    }
    // The best end of a common part of each length, and how it was reached.
    let mut steps: Vec<(usize, usize, Option<usize>)> = Vec::new();
    let mut ends: Vec<usize> = Vec::new();
    for (p, seen) in page.iter().enumerate().filter(|(_, seen)| seen.is_message()) {
        for &r in places.get(seen.key().as_str()).into_iter().flatten().rev() {
            let length = ends.partition_point(|&step| steps[step].0 < r);
            steps.push((r, p, length.checked_sub(1).map(|before| ends[before])));
            if length == ends.len() { ends.push(steps.len() - 1) } else { ends[length] = steps.len() - 1 }
        }
    }
    let mut pairs = Vec::new();
    let mut step = ends.last().copied();
    while let Some((r, p, before)) = step.map(|step| steps[step]) {
        pairs.push((r, p));
        step = before;
    }
    pairs.reverse();
    // People say "ok" often. Of several that would fit, the one right beside its neighbour is meant.
    let messages: Vec<usize> = (0..page.len()).filter(|&p| page[p].is_message()).collect();
    let order: HashMap<usize, usize> = messages.iter().enumerate().map(|(at, &p)| (p, at)).collect();
    let fits = |r: usize, p: usize| r < records.len() && !records[r].hole && !records[r].preview && keys[r] == page[p].key();
    for at in (0..pairs.len().saturating_sub(1)).rev() {
        let ((r, p), (next_r, next_p)) = (pairs[at], pairs[at + 1]);
        let is_beside = at > 0 && pairs[at - 1].0 + 1 == r && order[&pairs[at - 1].1] + 1 == order[&p];
        if !is_beside && order[&p] + 1 == order[&next_p] && next_r > 0 && fits(next_r - 1, p) {
            pairs[at].0 = next_r - 1;
        }
    }
    for at in 1..pairs.len() {
        let ((before_r, before_p), (r, p)) = (pairs[at - 1], pairs[at]);
        let is_beside = pairs.get(at + 1).is_some_and(|&(next_r, next_p)| r + 1 == next_r && order[&p] + 1 == order[&next_p]);
        if !is_beside && order[&before_p] + 1 == order[&p] && fits(before_r + 1, p) {
            pairs[at].0 = before_r + 1;
        }
    }
    pairs
}

impl Conversation {
    pub fn new(service: &str, account: &str, id: &str) -> Self {
        Self { service: service.into(), account: account.into(), id: id.into(), ..Self::default() }
    }

    fn record(&mut self, seen: &Seen, now: i64) -> Record {
        self.next += 1;
        Record {
            n: self.next,
            id: seen.id.clone(),
            mine: seen.mine,
            author: seen.author.clone(),
            text: seen.text.clone(),
            time: seen.time.clone(),
            stamp: seen.stamp,
            seen: now,
            media: seen.media.iter().map(|media| Kept { kind: media.kind, src: media.src.clone(), ..Kept::default() }).collect(),
            ..Record::default()
        }
    }

    /// Takes in what the page shows. `sure` is for a page that was led to the end of the conversation just now, and has
    /// had its time: then one look is enough, and whatever is missing at the end is missing.
    pub fn merge(&mut self, page: &Snapshot, now: i64, sure: bool) -> Merged {
        let mut merged = Merged::default();
        let messages = &page.messages;
        if !messages.iter().any(Seen::is_message) {
            return merged;
        }
        if !page.name.is_empty() && self.name != page.name {
            self.name = page.name.clone();
            merged.changed = true;
        }
        if !page.path.is_empty() && self.path != page.path {
            self.path = page.path.clone();
            merged.changed = true;
        }
        let pairs = align(&self.records, messages);
        merged.first = pairs.first().map(|&(r, _)| r);

        for &(r, p) in &pairs {
            merged.changed |= self.records[r].update(&messages[p], now);
        }
        // Places between two that are there, and the end.
        let mut missing: Vec<usize> = Vec::new();
        let mut taken: HashSet<usize> = HashSet::new();
        let trusted = |(r, p): (usize, usize)| {
            let record = &self.records[r];
            let is_pair = |r: Option<usize>, p: Option<usize>| r.zip(p).is_some_and(|pair| pairs.binary_search(&pair).is_ok());
            !record.id.is_empty()
                || is_pair(r.checked_sub(1), (0..p).rev().find(|&p| messages[p].is_message()))
                || is_pair(Some(r + 1), (p + 1..messages.len()).find(|&p| messages[p].is_message()))
                || self.records.iter().filter(|other| other.key() == record.key()).count() == 1
        };
        let mut replaced: Vec<(usize, usize)> = Vec::new();
        let mut judge = |records: std::ops::Range<usize>, between: std::ops::Range<usize>, is_known: bool| {
            let lost: Vec<usize> = records.clone().filter(|&r| !self.records[r].preview && self.records[r].gone.is_none()).collect();
            let is_open = self.records[records].iter().any(|record| record.hole) || messages[between.clone()].iter().any(|seen| seen.hole);
            if lost.is_empty() || is_open || !is_known {
                return;
            }
            let new: Vec<usize> = between.filter(|&p| messages[p].is_message()).collect();
            // Without numbers, a message that says something else now looks like another one in its place. Messenger also
            // puts a notice there when someone takes a message back.
            let is_same_place = |(&r, &p): (&usize, &usize)| {
                let (record, seen) = (&self.records[r], &messages[p]);
                record.id.is_empty() && record.mine == seen.mine && (seen.time.is_empty() || bare(&record.time) == bare(&seen.time))
            };
            if lost.len() == new.len() && lost.iter().zip(&new).all(is_same_place) {
                replaced.extend(lost.iter().copied().zip(new.iter().copied()));
            } else {
                missing.extend(lost);
            }
        };
        for two in pairs.windows(2) {
            judge(two[0].0 + 1..two[1].0, two[0].1 + 1..two[1].1, trusted(two[0]) && trusted(two[1]));
        }
        if let Some(&(r, p)) = pairs.last().filter(|_| page.at_end) {
            // A page may also be at the end of what it has loaded. So they must have been there a moment ago.
            let was_there = |r: usize| self.last.as_ref().is_some_and(|(session, there)| *session == page.session && there.contains(&self.records[r].n));
            let is_known = trusted((r, p)) && (sure || (r + 1..self.records.len()).all(|r| was_there(r) || self.records[r].gone.is_some() || self.records[r].preview));
            judge(r + 1..self.records.len(), p + 1..messages.len(), is_known);
        }
        for (r, p) in replaced {
            let (record, seen) = (&mut self.records[r], &messages[p]);
            record.doubt += 1;
            taken.insert(p);
            if sure || record.doubt > 1 {
                record.doubt = 0;
                record.was.push(Version { text: std::mem::replace(&mut record.text, seen.text.clone()), until: now });
                merged.changed = true;
            }
        }
        for &r in &missing {
            let record = &mut self.records[r];
            record.doubt += 1;
            if sure || record.doubt > 1 {
                record.gone = Some(now);
                merged.changed = true;
            }
        }
        merged.changed |= self.insert(page, &pairs, &taken, now);
        if sure || page.at_end {
            merged.changed |= self.settle_previews(now, sure);
        }
        if let Some((r, _)) = pairs.first()
            && page.at_end
        {
            let mut there: HashSet<u64> = align(&self.records, messages).into_iter().map(|(r, _)| self.records[r].n).collect();
            // One that is missing for the first time still has to be there for the second look.
            there.extend(self.records.iter().filter(|record| record.doubt > 0).map(|record| record.n));
            self.last = Some((page.session.clone(), there));
            merged.first = Some(*r);
        } else {
            self.last = None;
        }
        merged
    }

    /// Puts in what the page has and the copy does not.
    fn insert(&mut self, page: &Snapshot, pairs: &[(usize, usize)], taken: &HashSet<usize>, now: i64) -> bool {
        let known: HashMap<usize, usize> = pairs.iter().map(|&(r, p)| (p, r)).collect();
        let is_new = |p: usize| page.messages[p].is_message() && !page.messages[p].removed && !known.contains_key(&p) && !taken.contains(&p);
        if !(0..page.messages.len()).any(is_new) && !page.messages.iter().any(|seen| seen.hole) {
            return false;
        }
        // By the place that each new one goes before.
        let mut before: HashMap<usize, Vec<Record>> = HashMap::new();
        let mut changed = false;
        let mut place = match pairs.first() {
            Some(&(r, _)) => r,
            None => self.place_for(&page.messages),
        };
        if pairs.is_empty() && place == self.records.len() && self.records.iter().any(|record| !record.preview) {
            // Nothing connects the two, so nobody knows what was in between.
            self.next += 1;
            before.entry(place).or_default().push(Record { n: self.next, hole: true, seen: now, ..Record::default() });
        }
        for (p, seen) in page.messages.iter().enumerate() {
            if let Some(&r) = known.get(&p) {
                place = r + 1;
                // After those that are missing, as the page has nothing of them.
                let next = pairs.iter().find(|&&(_, other)| other > p).map_or(self.records.len(), |&(r, _)| r);
                place = (place..next).rev().find(|&r| !self.records[r].preview).map_or(place, |r| r + 1);
            } else if seen.hole && !known.is_empty() && self.records.get(place.wrapping_sub(1)).is_none_or(|record| !record.hole) && !before.contains_key(&place) {
                // Only where something new follows; the copy may know the place already.
                if pairs.iter().any(|&(_, other)| other > p) && pairs.iter().any(|&(_, other)| other < p) {
                    continue;
                }
            } else if is_new(p) {
                let record = self.record(seen, now);
                before.entry(place).or_default().push(record);
                changed = true;
            }
        }
        if changed {
            let old = std::mem::take(&mut self.records);
            let length = old.len();
            for (r, record) in old.into_iter().enumerate() {
                self.records.extend(before.remove(&r).into_iter().flatten());
                self.records.push(record);
            }
            self.records.extend(before.remove(&length).into_iter().flatten());
        }
        changed
    }

    /// Where messages belong that have nothing in common with the copy: by their time, or at the end.
    fn place_for(&self, messages: &[Seen]) -> usize {
        let first = messages.iter().filter(|seen| seen.is_message()).find_map(|seen| seen.stamp);
        first.and_then(|first| self.records.iter().position(|record| record.stamp.is_some_and(|stamp| stamp > first))).unwrap_or(self.records.len())
    }

    /// Notes what the list of chats tells of a message that nobody has opened.
    pub fn preview(&mut self, text: &str, time: &str, now: i64) -> bool {
        const LATELY: usize = 30;
        let is_known = |record: &Record| !record.mine && is_like(text, &record.text);
        if bare(text).is_empty() || self.records.iter().rev().take(LATELY).any(is_known) {
            return false;
        }
        self.next += 1;
        self.records.push(Record { n: self.next, text: text.into(), time: time.into(), seen: now, preview: true, ..Record::default() });
        true
    }

    /// Once the conversation is open, a message from the list of chats is either there or not.
    fn settle_previews(&mut self, now: i64, sure: bool) -> bool {
        let mut changed = false;
        for at in (0..self.records.len()).rev().filter(|&at| self.records[at].preview).collect::<Vec<_>>() {
            let text = self.records[at].text.clone();
            let is_there = self.records.iter().any(|record| !record.preview && !record.hole && !record.mine
                && (is_like(&text, &record.text) || record.was.iter().any(|version| is_like(&text, &version.text))));
            if is_there {
                self.records.remove(at);
                changed = true;
            } else if self.records[at].gone.is_none() {
                self.records[at].doubt += 1;
                if sure || self.records[at].doubt > 1 {
                    self.records[at].gone = Some(now);
                    changed = true;
                }
            }
        }
        changed
    }

    /// The first record since `from`, in milliseconds.
    pub fn since(&self, from: i64) -> usize {
        self.records.iter().position(|record| !record.hole && record.when() >= from).unwrap_or(self.records.len())
    }

    /// How many were certainly deleted or changed.
    pub fn differences(&self) -> usize {
        self.records.iter().filter(|record| record.is_different() && !record.preview).count()
    }
}

impl Record {
    /// Takes over what the page says about the same message now.
    fn update(&mut self, seen: &Seen, now: i64) -> bool {
        let before = self.clone();
        self.doubt = 0;
        if seen.removed {
            self.gone.get_or_insert(now);
        } else {
            self.gone = None;
            // It may only not have been loaded yet.
            if !bare(&seen.text).is_empty() && bare(&seen.text) != bare(&self.text) {
                let old = std::mem::replace(&mut self.text, seen.text.clone());
                if !bare(&old).is_empty() {
                    self.was.push(Version { text: old, until: now });
                }
            }
            for (at, media) in seen.media.iter().enumerate() {
                match self.media.get_mut(at) {
                    Some(kept) => kept.src = media.src.clone(),
                    None => self.media.push(Kept { kind: media.kind, src: media.src.clone(), ..Kept::default() }),
                }
            }
        }
        self.stamp = self.stamp.or(seen.stamp);
        if self.author.is_empty() {
            self.author = seen.author.clone();
        }
        self.gone != before.gone || self.text != before.text || self.media.len() != before.media.len() || self.stamp != before.stamp || self.author != before.author
    }
}

/// Whether a line of the list of chats is about the message that says `text`. In a group it begins with a name, and long
/// ones are cut off.
fn is_like(line: &str, text: &str) -> bool {
    let (line, text) = (bare(line.trim_end_matches(['…', '.'])), bare(text));
    !text.is_empty() && !line.is_empty() && (line == text || line.ends_with(&format!(":{text}")) || text.starts_with(&line)
        || line.split_once(':').is_some_and(|(_, rest)| rest.chars().count() > 8 && text.starts_with(rest)))
}

#[cfg(test)]
mod tests;
