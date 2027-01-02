//! The file with the differences between a conversation and its copy: one page that any browser opens, with the photos in
//! it and without anything from the network.
use super::{Conversation, Record, store::Store};
use crate::i18n::{fill, text};
use base64::{Engine, prelude::BASE64_STANDARD};
use std::{collections::HashMap, fmt::Write};

const MAX_BESIDE: usize = 300;

#[derive(Debug)]
pub struct Report {
    name: String,
    service: String,
    records: Vec<Record>,
    from: i64,
    to: i64,
    /// The oldest message that the page has shown.
    reached: Option<i64>,
    /// Since when there is a copy.
    since: Option<i64>,
}

impl Report {
    pub fn new(copy: &Conversation, from: i64, to: i64, reached: Option<i64>) -> Self {
        Self {
            name: copy.name.clone(),
            service: copy.service.clone(),
            records: copy.records[copy.since(from)..].to_vec(),
            from, to, reached,
            since: copy.records.iter().map(|record| record.seen).min(),
        }
    }

    pub fn different(&self) -> impl Iterator<Item = &Record> {
        self.records.iter().filter(|record| record.is_different())
    }

    pub fn service(&self) -> &str {
        &self.service
    }

    /// All times that `html` needs in words. The shell knows how to write them in the language of the app.
    pub fn times(&self) -> Vec<i64> {
        let mut times = vec![self.from, self.to];
        times.extend(self.reached);
        times.extend(self.since);
        for record in &self.records {
            times.extend([record.when(), record.seen]);
            times.extend(record.gone);
            times.extend(record.was.iter().map(|version| version.until));
        }
        times.sort_unstable();
        times.dedup();
        times
    }

    /// What the file is called. Names of people may hold anything.
    pub fn file_name(&self, service: &str, day: &str) -> String {
        let safe = |text: &str| -> String {
            let text: String = text.chars().map(|c| if c.is_alphanumeric() || " -_.+".contains(c) { c } else { ' ' }).take(60).collect();
            text.split_whitespace().collect::<Vec<_>>().join(" ").trim_matches(['.', ' ']).to_owned()
        };
        format!("{}.html", [safe(&self.name), safe(service), safe(day)].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" - "))
    }

    pub fn html(&self, store: &Store, times: &HashMap<i64, String>, language: &str, direction: &str) -> String {
        let time = |when: i64| times.get(&when).cloned().unwrap_or_default();
        let count = |test: &dyn Fn(&Record) -> bool| self.different().filter(|record| test(record)).count();
        let (unsure, deleted) = (count(&|record| record.preview), count(&|record| record.gone.is_some() && !record.preview));
        let changed = count(&|_| true) - deleted - unsure;
        let title = fill("report.title", &[("name", &self.name)]);
        let mut page = format!(
            "<!doctype html><html lang=\"{}\" dir=\"{}\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">\
             <meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:\">\
             <title>{title}</title><style>{}</style><main><h1>{title}</h1>",
            escape(language), escape(direction), include_str!("../ui/report.css"), title = escape(&title));
        let _ = write!(page, "<p class=\"period\">{} – {}</p>", escape(&time(self.from)), escape(&time(self.to)));
        let _ = write!(page, "<p class=\"count\"><b class=\"gone\">{}: {deleted}</b> <b class=\"other\">{}: {changed}</b></p>",
            escape(text("report.deleted")), escape(text("report.changed")));
        let mut notes = Vec::new();
        if let Some(reached) = self.reached.filter(|&reached| reached > self.from) {
            notes.push(fill("report.partial", &[("time", &time(reached))]));
        }
        if let Some(since) = self.since.filter(|&since| since > self.from) {
            notes.push(fill("report.since", &[("time", &time(since))]));
        }
        notes.push(text("report.limits").into());
        for note in notes {
            let _ = write!(page, "<p class=\"note\">{}</p>", escape(&note));
        }
        if deleted + changed + unsure == 0 {
            let _ = write!(page, "<p class=\"none\">{}</p>", escape(text("report.none")));
        }
        // What was there before and after shows what it was about.
        let is_near = |at: usize| (at.saturating_sub(1)..=at + 1).any(|at| self.records.get(at).is_some_and(Record::is_different));
        let mut last = None;
        for (at, record) in self.records.iter().enumerate().filter(|&(at, record)| is_near(at) && !record.hole) {
            if last.is_some_and(|last| last + 1 != at) {
                page.push_str("<hr>");
            }
            last = Some(at);
            self.message(&mut page, record, store, &time);
        }
        page.push_str("</main></html>");
        page
    }

    fn message(&self, page: &mut String, record: &Record, store: &Store, time: &dyn Fn(i64) -> String) {
        let is_gone = record.gone.is_some();
        let class = if record.preview && is_gone { "unsure" } else if is_gone { "gone" } else if record.is_different() { "other" } else { "beside" };
        let author = if record.mine { text("report.you") } else if record.author.is_empty() { &self.name } else { &record.author };
        // A page that does not know the day still knows the hour.
        let when = if record.stamp.is_some() || record.time.is_empty() { time(record.when()) } else { format!("{} ({})", record.time, time(record.seen)) };
        let _ = write!(page, "<article class=\"{class}{}\"><header><b>{}</b> <time>{}</time>", if record.mine { " mine" } else { "" }, escape(author), escape(&when));
        if record.is_different() {
            let _ = write!(page, " <strong>{}</strong>", escape(text(if record.preview { "report.listed" } else if is_gone { "report.deleted" } else { "report.changed" })));
        }
        page.push_str("</header>");
        for version in &record.was {
            let _ = write!(page, "<p class=\"was\">{}</p>", escape(&version.text));
        }
        if !record.text.is_empty() {
            let words: String = if record.is_different() { record.text.clone() } else { record.text.chars().take(MAX_BESIDE).collect() };
            if !record.was.is_empty() {
                let _ = write!(page, "<small>{}</small>", escape(text("report.now")));
            }
            let _ = write!(page, "<p>{}</p>", escape(&words));
        }
        for kept in &record.media {
            let name = match kept.kind {
                super::Kind::Image => text("report.image"),
                super::Kind::Sticker => text("report.sticker"),
                super::Kind::Video => text("report.video"),
                super::Kind::Audio => text("report.audio"),
                super::Kind::File => text("report.file"),
            };
            // Beside what has changed, a word is enough, or the file would become huge.
            let bytes = kept.file.as_ref().filter(|_| record.is_different()).and_then(|file| store.media(file));
            match bytes.as_ref().and_then(|bytes| Some((bytes, kind_of(bytes)?))) {
                Some((bytes, kind)) => {
                    let data = BASE64_STANDARD.encode(bytes.as_slice());
                    let _ = match kind.split('/').next() {
                        Some("image") => write!(page, "<img alt=\"{}\" src=\"data:{kind};base64,{data}\">", escape(name)),
                        Some("audio") => write!(page, "<audio controls src=\"data:{kind};base64,{data}\"></audio>"),
                        _ => write!(page, "<video controls src=\"data:{kind};base64,{data}\"></video>"),
                    };
                }
                None if record.is_different() => { let _ = write!(page, "<p class=\"lost\">{}: {}</p>", escape(name), escape(text("report.missing"))); }
                None => { let _ = write!(page, "<p class=\"lost\">{}</p>", escape(name)); }
            }
        }
        if record.is_different() {
            let noticed = record.gone.or(record.was.last().map(|version| version.until)).unwrap_or_default();
            let _ = write!(page, "<footer>{} · {}</footer>",
                escape(&fill("report.saved", &[("time", &time(record.seen))])), escape(&fill("report.noticed", &[("time", &time(noticed))])));
        }
        page.push_str("</article>");
    }
}

fn escape(text: &str) -> String {
    text.chars().fold(String::with_capacity(text.len()), |mut all, c| {
        match c {
            '&' => all.push_str("&amp;"),
            '<' => all.push_str("&lt;"),
            '>' => all.push_str("&gt;"),
            '"' => all.push_str("&quot;"),
            '\'' => all.push_str("&#39;"),
            _ => all.push(c),
        }
        all
    })
}

/// What a file is, by how it begins. Only what a browser shows without running anything; never SVG.
fn kind_of(bytes: &[u8]) -> Option<&'static str> {
    Some(match bytes {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xff, 0xd8, 0xff, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'A', b'V', b'E', ..] => "audio/wav",
        [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', ..] => "image/avif",
        [_, _, _, _, b'f', b't', b'y', b'p', b'M', b'4', b'A', ..] => "audio/mp4",
        [_, _, _, _, b'f', b't', b'y', b'p', ..] => "video/mp4",
        [0x1a, 0x45, 0xdf, 0xa3, ..] => "video/webm",
        [b'O', b'g', b'g', b'S', ..] => "audio/ogg",
        [b'I', b'D', b'3', ..] | [0xff, 0xe2..=0xfb, ..] => "audio/mpeg",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::{Kept, Kind, Seen, Shown, Snapshot, Version};
    use zeroize::Zeroizing;

    #[test]
    fn the_file_shows_what_is_missing_with_its_neighbours_and_cannot_run_anything() {
        let dir = std::env::temp_dir().join(format!("social-centre-report-{}", std::process::id()));
        let store = Store::new(dir.clone(), Zeroizing::new([3; 32]));
        let said = |n: i64, text: &str| Seen { id: n.to_string(), text: text.into(), stamp: Some(n), ..Seen::default() };
        let mut messages: Vec<_> = ["daleko", "przed", "<script>alert(1)</script>", "po", "też daleko"].iter().zip(10..).map(|(text, n)| said(n, text)).collect();
        messages[2].media = vec![Shown { kind: Kind::Sticker, src: "1".into() }, Shown { kind: Kind::Image, src: "2".into() }];
        let mut copy = Conversation::new("messenger", "me", "anna");
        copy.merge(&Snapshot { name: "Anna / \"<b>\" ..".into(), messages, ..Snapshot::default() }, 50, false);
        copy.records[2].gone = Some(60);
        let png = [0x89, b'P', b'N', b'G', 1, 2, 3];
        copy.records[2].media[0].file = Some(store.keep(&png).unwrap());

        let report = Report::new(&copy, 5, 90, Some(10));
        assert_eq!(report.times(), [5, 10, 11, 12, 13, 14, 50, 60, 90]);
        assert_eq!(report.file_name("Messenger", "2027-01-02"), "Anna b - Messenger - 2027-01-02.html");
        let times = report.times().into_iter().map(|time| (time, format!("t{time}"))).collect();
        let page = report.html(&store, &times, "pl", "ltr");
        assert!(page.contains("&lt;script&gt;alert(1)&lt;/script&gt;") && !page.contains("<script") && !page.contains("<b>\""));
        assert!(page.contains(&format!("src=\"data:image/png;base64,{}\"", BASE64_STANDARD.encode(png))));
        assert!(page.contains("<p>przed</p>") && page.contains("<p>po</p>") && !page.contains("daleko"));
        for time in ["t12", "t50", "t60"] {
            assert!(page.contains(time), "{time}");
        }
        // Older than what the page has loaded, nobody knows; and the copy is younger than that.
        assert_eq!(page.matches("class=\"note\"").count(), 3);

        // Nothing is different in the last days.
        let quiet = Report::new(&copy, 13, 90, Some(13));
        assert!(quiet.html(&store, &times_of(&quiet), "pl", "ltr").contains("class=\"none\""));
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn times_of(report: &Report) -> HashMap<i64, String> {
        report.times().into_iter().map(|time| (time, time.to_string())).collect()
    }

    #[test]
    fn a_changed_message_shows_both() {
        let store = Store::new("/nonexistent".into(), Zeroizing::new([3; 32]));
        let mut copy = Conversation::new("telegram", "me", "anna");
        copy.records = vec![Record { text: "nowe".into(), was: vec![Version { text: "stare".into(), until: 20 }], stamp: Some(10), seen: 10,
            media: vec![Kept { kind: Kind::Video, lost: true, ..Kept::default() }], ..Record::default() }];
        let report = Report::new(&copy, 0, 90, None);
        let page = report.html(&store, &times_of(&report), "pl", "ltr");
        let (was, now) = (page.find("stare").unwrap(), page.find("nowe").unwrap());
        assert!(was < now && page.contains("class=\"lost\""));
    }

    #[test]
    fn only_harmless_files_are_shown() {
        assert_eq!(kind_of(b"RIFF1234WEBPVP8 "), Some("image/webp"));
        assert_eq!(kind_of(b"\0\0\0\x20ftypisom"), Some("video/mp4"));
        for bad in [b"<svg onload=x>".as_slice(), b"<html>", b"", b"%PDF-1.7"] {
            assert_eq!(kind_of(bad), None);
        }
    }
}
