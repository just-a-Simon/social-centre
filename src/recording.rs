//! The copies of conversations, as far as pages and the shell are concerned: asks the open pages what they show, opens the
//! one that is compared, and writes the file with the differences. What is kept and found is in `archive`.
use crate::{
    App, Msg,
    archive::{
        keeper::{self, Answer, Keeper, Media, Outcome, Picture},
        report::Report,
        store::{self, Store},
    },
    i18n::{self, Problem, text},
    log,
    options::{self, Choice},
    platform, report, services, state,
};
use serde_json::json;
use std::{path::{Path, PathBuf}, time::{Instant, SystemTime, UNIX_EPOCH}};

pub fn dir() -> PathBuf {
    state::data_dir().join("archive")
}

/// Only while the app is unlocked and the user wants copies.
#[derive(Default)]
pub struct Recording {
    keeper: Option<Keeper>,
    due: Option<Instant>,
    picture_due: Option<Instant>,
    /// Already in the log; saving is tried again every few seconds.
    save_failed: bool,
    /// What was found, until the shell has put its times into words.
    report: Option<Box<Report>>,
    /// The last file, for the button that opens it.
    file: Option<PathBuf>,
}

impl Recording {
    pub fn next(&self) -> Option<Instant> {
        [self.due, self.picture_due].into_iter().flatten().min()
    }
}

/// In milliseconds since 1970, like the times of pages.
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| i64::try_from(since.as_millis()).unwrap_or(i64::MAX))
}

/// A name that no other file there has.
fn free_path(folder: &Path, name: &str) -> PathBuf {
    let (stem, end) = name.rsplit_once('.').unwrap_or((name, ""));
    let names = std::iter::once(name.to_owned()).chain((2..).map(|n| format!("{stem} ({n}).{end}")));
    names.map(|name| folder.join(name)).find(|path| !path.exists()).expect("there is always another number")
}

impl App {
    pub(crate) fn open_archive(&mut self) {
        if !options::is_on(Choice::Archive) || self.recording.keeper.is_some() {
            return self.show_archive();
        }
        let Some(vault) = &self.vault else { return };
        match vault.archive_key(&dir().join("key.bin")) {
            Ok(key) => {
                let keeper = Keeper::new(Store::new(dir(), key));
                log::info("archive.opened", json!({ "conversations": keeper.list().len() }));
                if keeper.broken > 0 {
                    log::error("archive.read.failed", json!({ "files": keeper.broken }));
                }
                self.recording = Recording { keeper: Some(keeper), due: Some(Instant::now()), file: self.recording.file.take(), ..Recording::default() };
            }
            Err(error) => {
                let problem = Problem::from(error);
                log::error("archive.open.failed", json!({ "error": problem.logged }));
                self.notify(text("dialog.archive_unavailable"), &problem.shown);
            }
        }
        self.show_archive();
    }

    /// Writes what is new, and forgets all that is in memory.
    pub(crate) fn close_archive(&mut self) {
        self.save_archive();
        self.recording = Recording::default();
        self.show_archive();
    }

    pub(crate) fn save_archive(&mut self) {
        let Some(keeper) = &mut self.recording.keeper else { return };
        match keeper.save() {
            Ok(()) => self.recording.save_failed = false,
            Err(error) if !self.recording.save_failed => {
                log::error("archive.save.failed", json!({ "error": error.to_string() }));
                self.recording.save_failed = true;
            }
            Err(_) => {}
        }
    }

    pub(crate) fn forget_archive(&mut self) {
        self.recording = Recording::default();
        let result = store::forget(&dir()).map_err(Into::into).and_then(|()| self.vault.as_ref().map_or(Ok(()), |vault| vault.forget_archive_key()));
        match result {
            Ok(()) => log::info("archive.deleted", json!({})),
            Err(error) => {
                let problem = Problem::from(error);
                log::error("archive.delete.failed", json!({ "error": problem.logged }));
                self.notify(text("dialog.forget_failed"), &problem.shown);
            }
        }
        self.open_archive();
    }

    /// Tells the panel which conversations there are.
    pub(crate) fn show_archive(&self) {
        let keeper = self.recording.keeper.as_ref();
        let running = keeper.and_then(Keeper::running);
        let list: Vec<_> = keeper.map(Keeper::list).unwrap_or_default().into_iter().filter_map(|entered| {
            let i = (0..services::count()).find(|&index| services::get(index).id == entered.service)?;
            let is_running = running.is_some_and(|(service, account, id)| *service == entered.service && *account == entered.account && *id == entered.id);
            Some(json!({ "i": i, "account": entered.account, "id": entered.id, "name": entered.name, "count": entered.count,
                "differences": entered.differences, "running": is_running }))
        }).collect();
        self.run_shell(&format!("setArchive({}, {})", keeper.is_some(), json!(list)));
    }

    /// Asks the open pages what they show, and for photos. While one conversation is compared, only its page is asked.
    pub(crate) fn look_at_conversations(&mut self, now: Instant) {
        let Some(keeper) = &self.recording.keeper else { return };
        let running = keeper.running().map(|(service, ..)| service.clone());
        if self.recording.due.is_some_and(|due| due <= now) {
            for index in 0..self.views.len() {
                let service = services::get(index);
                let view = match &running {
                    Some(running) if *running == service.id => self.views[index].as_ref(),
                    Some(_) => None,
                    None => self.talk_view(index),
                };
                let (Some(_), Some(view)) = (&service.inbox, view) else { continue };
                let proxy = self.proxy.clone();
                report(view.evaluate_script_with_callback(&keeper::script(), move |answer| {
                    let _ = proxy.send_event(Msg::ArchiveRead(index, keeper::parse(&answer)));
                }));
            }
            self.recording.due = Some(now + if running.is_some() { keeper::BUSY_INTERVAL } else { keeper::INTERVAL });
            if running.is_some() {
                // Also when the page does not answer at all.
                self.go_on_comparing(None);
            }
        }
        if self.recording.picture_due.is_some_and(|due| due <= now) {
            self.recording.picture_due = None;
            self.ask_picture();
        }
    }

    fn ask_picture(&mut self) {
        let Some(keeper) = &self.recording.keeper else { return };
        let index_of = |service: &str| (0..self.views.len()).find(|&index| services::get(index).id == service);
        let Some(picture) = keeper.picture(|service| index_of(service).is_some_and(|index| self.talk_view(index).is_some())) else { return };
        let Some(view) = index_of(&picture.of.0).and_then(|index| self.talk_view(index)) else { return };
        let proxy = self.proxy.clone();
        report(view.evaluate_script_with_callback(&keeper::media_script(&picture.src), move |answer| {
            let _ = proxy.send_event(Msg::ArchiveMedia(picture.clone(), keeper::parse_media(&answer)));
        }));
    }

    pub(crate) fn note_picture(&mut self, picture: &Picture, media: Media) {
        let Some(keeper) = &mut self.recording.keeper else { return };
        if let Err(error) = keeper.note_media(picture, media) {
            log::warn("archive.media.failed", json!({ "service": picture.of.0, "error": error.to_string() }));
            // Such as a full disk. Tried again with the next look.
            return;
        }
        self.recording.picture_due = Some(Instant::now() + keeper::BUSY_INTERVAL);
    }

    pub(crate) fn note_archive(&mut self, index: usize, answer: Option<Answer>) {
        let (Some(keeper), Some(answer)) = (&mut self.recording.keeper, answer) else { return };
        if keeper.note(services::get(index).id, &answer, now()) {
            self.show_archive();
        }
        self.recording.picture_due.get_or_insert_with(Instant::now);
        let is_running = self.recording.keeper.as_ref().and_then(Keeper::running).is_some_and(|(service, ..)| *service == services::get(index).id);
        if is_running {
            self.go_on_comparing(Some(&answer));
        }
    }

    /// Opens the conversation in the page of its service. Out of sight, pages load nothing older.
    pub(crate) fn compare(&mut self, index: usize, account: String, id: String) {
        let Some(keeper) = &mut self.recording.keeper else { return };
        if keeper.running().is_some() {
            return;
        }
        let of = (services::get(index).id.to_owned(), account, id);
        let Some(path) = keeper.compare(&of, now(), Instant::now()) else { return };
        self.recording.due = Some(Instant::now());
        self.recording.file = None;
        self.open_chat(index, &path);
        self.show_archive();
    }

    pub(crate) fn note_rewinding(&mut self, taken: bool) {
        if let Some(keeper) = &mut self.recording.keeper {
            keeper.note_rewinding(taken, Instant::now());
        }
    }

    fn go_on_comparing(&mut self, answer: Option<&Answer>) {
        let Some(keeper) = &mut self.recording.keeper else { return };
        let Some((service, ..)) = keeper.running().cloned() else { return };
        match keeper.step(answer, now(), Instant::now()) {
            Ok(Outcome::Going) => {}
            Ok(Outcome::Rewind { id, since }) => {
                let index = (0..self.views.len()).find(|&index| services::get(index).id == service);
                let Some(view) = index.and_then(|index| self.views[index].as_ref()) else { return };
                let proxy = self.proxy.clone();
                report(view.evaluate_script_with_callback(&keeper::rewind_script(&id, since), move |answer| {
                    let _ = proxy.send_event(Msg::Rewinding(crate::inbox::is_yes(&answer)));
                }));
            }
            Ok(Outcome::Done(found)) => {
                // Only the shell knows the time zone, and how the language of the app writes dates.
                let (proxy, times) = (self.proxy.clone(), found.times());
                self.recording.report = Some(found);
                report(self.shell.evaluate_script_with_callback(&format!("formatTimes({})", json!(times)), move |answer| {
                    let times = serde_json::from_str::<String>(&answer).ok().and_then(|answer| serde_json::from_str(&answer).ok());
                    let _ = proxy.send_event(Msg::ReportTimes(times.unwrap_or_default()));
                }));
            }
            Err(reason) => {
                keeper.stop();
                log::warn("archive.compare.failed", json!({ "service": service, "reason": reason }));
                self.show_archive();
                self.run_shell("setCompared(null)");
            }
        }
    }

    pub(crate) fn write_report(&mut self, mut words: Vec<String>) {
        let (Some(keeper), Some(found)) = (&self.recording.keeper, self.recording.report.take()) else { return };
        let day = words.pop().unwrap_or_default();
        let times = found.times().into_iter().zip(words).collect();
        let language = i18n::current();
        let page = found.html(keeper.store(), &times, language.tag, if language.right_to_left() { "rtl" } else { "ltr" });
        let service = (0..services::count()).map(services::get).find(|service| service.id == found.service()).map_or("", |service| service.name);
        let result = dirs::download_dir().or_else(|| dirs::home_dir().map(|home| home.join("Downloads"))).ok_or_else(|| "no folder".to_owned()).and_then(|folder| {
            let path = free_path(&folder, &found.file_name(service, &day));
            state::write_private(&path, page.as_bytes()).map(|()| path).map_err(|error| error.to_string())
        });
        let count = found.different().count();
        match result {
            Ok(path) => {
                log::info("archive.compared", json!({ "service": found.service(), "differences": count }));
                let name = path.file_name().map(|name| name.to_string_lossy().into_owned());
                self.recording.file = Some(path);
                self.show_archive();
                self.run_shell(&format!("setCompared({})", json!({ "count": count, "file": name })));
            }
            Err(error) => {
                log::error("archive.report.failed", json!({ "error": error }));
                self.show_archive();
                self.run_shell("setCompared(null)");
            }
        }
    }

    pub(crate) fn show_report(&self) {
        if let Some(Err(error)) = self.recording.file.as_deref().map(platform::open_file) {
            log::warn("archive.report.open.failed", json!({ "error": error.to_string() }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_never_takes_the_place_of_another() {
        let folder = std::env::temp_dir().join(format!("social-centre-names-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        for name in ["Anna.b - 1.html", "Anna.b - 1 (2).html", "Anna.b - 1 (3).html"] {
            let path = free_path(&folder, "Anna.b - 1.html");
            assert_eq!(path.file_name().unwrap(), name);
            std::fs::write(path, "").unwrap();
        }
        std::fs::remove_dir_all(folder).unwrap();
    }
}
