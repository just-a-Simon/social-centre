//! The panel with the unread messages of all services and its small window for answers: the pages that they need, and what
//! passes between those and the shell. What is decided without any page is in `inbox.rs` and `talk.rs`.
use crate::{
    App, Msg, QUIET_WHEN_HIDDEN,
    inbox::{self, Answer},
    log,
    platform::{self, Page},
    report, services,
    talk::{self, Failure, Source},
};
use serde_json::json;
use std::time::Instant;
use wry::{NewWindowResponse, PageLoadEvent, PermissionResponse, WebView, WebViewBuilder};

impl App {
    /// Asks the services on the bar for their unread chats, and opens the pages that this takes. Goes on while the panel
    /// is open, so that new messages appear there.
    fn read_inboxes(&mut self, now: Instant) {
        for index in self.state.order() {
            let service = services::get(index);
            if service.inbox.is_none() {
                continue;
            }
            if self.views[index].is_none() && self.accounts[index].is_signed_out() {
                // It was closed for that reason, and opening it again would only tell the same.
                if !self.reading.is_settled(index) {
                    self.note_inbox(index, Some(Answer::SignedOut));
                }
                continue;
            }
            if self.views[index].is_none() && self.reading.may_open(index) {
                if service.keep_alive {
                    self.open(index);
                    self.layout();
                } else {
                    self.open_reader(index, None);
                }
            }
            self.ask_inbox(index);
            if self.reading.is_late(index, now) {
                self.readers.remove(&index);
                self.inbox_failed(index, "late");
            }
        }
    }

    fn ask_inbox(&self, index: usize) {
        for (by_page, view) in [(true, self.views[index].as_ref()), (false, self.readers.get(&index))] {
            let Some(view) = view else { continue };
            let proxy = self.proxy.clone();
            report(view.evaluate_script_with_callback(&inbox::SCRIPT, move |answer| {
                let _ = proxy.send_event(Msg::InboxRead(index, by_page, inbox::parse(&answer)));
            }));
        }
    }

    /// Keeps the number on the icon right while the panel is closed. Asks only pages that are open anyway.
    pub(crate) fn check_inboxes(&self) {
        if !self.locked() && !self.reading.is_open() {
            (0..self.views.len()).filter(|&index| services::get(index).inbox.is_some()).for_each(|index| self.ask_inbox(index));
        }
    }

    pub(crate) fn note_inbox(&mut self, index: usize, answer: Option<Answer>) {
        match answer {
            Some(answer) => {
                self.reading.settle(index);
                let shown = match &answer {
                    Answer::Chats(chats) => json!({ "state": "read", "chats": chats }),
                    Answer::SignedOut => json!({ "state": "signed_out", "chats": [] }),
                };
                if answer == Answer::SignedOut {
                    self.readers.remove(&index);
                }
                self.run_shell(&format!("setInbox({index}, {shown})"));
            }
            // Its page shows something else, such as the posts of Instagram. That one stays as it is.
            None if !services::get(index).keep_alive && self.reading.may_open(index) => self.open_reader(index, None),
            None => {}
        }
    }

    /// `reason` is for the log.
    pub(crate) fn inbox_failed(&mut self, index: usize, reason: &str) {
        if self.reading.settle(index) {
            log::warn("inbox.read.failed", json!({ "service": services::get(index).id, "reason": reason }));
            self.run_shell(&format!("setInbox({index}, {{ state: 'failed', chats: [] }})"));
        }
    }

    pub(crate) fn stop_reading(&mut self) {
        self.reading.stop();
        self.desk.close();
        self.close_readers();
    }

    /// Closes the pages that were opened only for the panel, but not one that is still sending.
    pub(crate) fn close_readers(&mut self) {
        self.readers.retain(|&index, _| self.desk.needs(index));
    }

    /// A page that was opened only for the panel has crashed. It is opened again while someone waits for it.
    pub(crate) fn recover_reader(&mut self, index: usize) {
        if self.readers.remove(&index).is_none() {
            return;
        }
        let attempt = self.reader_crashes.next(index, Instant::now());
        log::warn("inbox.reader.crashed", json!({ "service": services::get(index).id, "attempt": attempt }));
        if !self.reading.is_open() && !self.desk.needs(index) {
            return;
        }
        if attempt.is_some() {
            let place = self.desk.places().into_iter().find(|&(at, _)| at == index);
            let url = place.and_then(|(_, path)| services::get(index).chat_address(&path));
            self.open_reader(index, url.as_deref());
        } else {
            self.inbox_failed(index, "crashed");
        }
    }

    /// What is due of the panel and its small window. Called after every event, and at the time that `next_look` names.
    pub(crate) fn look(&mut self, now: Instant) {
        if self.inbox_due.is_some_and(|due| due <= now) {
            self.inbox_due = self.reading.is_open().then(|| now + inbox::INTERVAL);
            if self.reading.is_open() {
                self.read_inboxes(now);
            }
        }
        if self.desk_due.is_some_and(|due| due <= now) {
            self.read_desk(now);
            self.desk_due = self.desk.interval().map(|interval| now + interval);
        }
        self.look_at_conversations(now);
    }

    pub(crate) fn next_look(&self) -> Option<Instant> {
        [self.inbox_due, self.desk_due, self.recording.next()].into_iter().flatten().min()
    }

    // ------------------------------------------------------------ The small window with one conversation

    fn talk_source(&self, index: usize) -> Source {
        let (has_page, has_reader) = (self.views[index].is_some(), self.readers.contains_key(&index));
        talk::source(services::get(index).keep_alive, has_page, self.reading.can_ask_page(index), has_reader)
    }

    /// The page that shows the chats of this service, if there is one.
    pub(crate) fn talk_view(&self, index: usize) -> Option<&WebView> {
        match self.talk_source(index) {
            Source::Page => self.views[index].as_ref(),
            Source::Reader => self.readers.get(&index),
            Source::NewPage | Source::NewReader => None,
        }
    }

    /// Opens a chat in the page of its service, out of sight, where it is decrypted as usual. The small window shows what
    /// the page has, and hands over what is written there.
    pub(crate) fn open_talk(&mut self, index: usize, path: String) {
        let Some(url) = services::get(index).chat_address(&path) else {
            return log::warn("inbox.chat.refused", json!({ "service": services::get(index).id }));
        };
        self.desk.open(index, path.clone(), Instant::now());
        self.desk_due = Some(Instant::now());
        match self.talk_source(index) {
            Source::Page | Source::Reader => {
                let Some(view) = self.talk_view(index) else { return };
                let proxy = self.proxy.clone();
                report(view.evaluate_script_with_callback(&inbox::open_script(&path), move |answer| {
                    let _ = proxy.send_event(Msg::TalkOpened(index, path.clone(), inbox::is_yes(&answer)));
                }));
            }
            Source::NewPage => {
                self.state.remember(index, &url);
                self.open(index);
                self.layout();
            }
            Source::NewReader => self.open_reader(index, Some(&url)),
        }
    }

    pub(crate) fn note_opened(&mut self, index: usize, path: &str, opened: bool) {
        if opened || !self.desk.is_open(index, path) {
            return;
        }
        if let (Some(view), Some(url)) = (self.talk_view(index), services::get(index).chat_address(path)) {
            report(view.load_url(&url));
        }
    }

    /// Looks at the conversation and at what is on its way, as pages cannot tell the app that something has changed.
    fn read_desk(&mut self, now: Instant) {
        for (index, path) in self.desk.places() {
            let Some(view) = self.talk_view(index) else { continue };
            let proxy = self.proxy.clone();
            report(view.evaluate_script_with_callback(&inbox::talk_script(&path), move |answer| {
                let _ = proxy.send_event(Msg::TalkRead(index, path.clone(), inbox::parse_talk(&answer)));
            }));
        }
        for letter in self.desk.to_offer() {
            let Some(view) = self.talk_view(letter.index) else { continue };
            let (proxy, key) = (self.proxy.clone(), letter.key.clone());
            report(view.evaluate_script_with_callback(&inbox::say_script(&letter.path, &letter.text, &letter.key), move |answer| {
                let _ = proxy.send_event(Msg::Said(key.clone(), inbox::is_yes(&answer)));
            }));
        }
        let overdue = self.desk.overdue(now);
        self.tell_failures(overdue);
        if let Some(index) = self.desk.stuck(now) {
            log::warn("talk.open.failed", json!({ "service": services::get(index).id, "reason": "late" }));
        }
        if !self.reading.is_open() {
            self.close_readers();
        }
    }

    pub(crate) fn note_talk(&mut self, index: usize, path: &str, answer: Option<inbox::Talk>) {
        let Some(answer) = answer else { return };
        let failures = self.desk.note(index, path, &answer, Instant::now());
        let sent: Vec<_> = answer.said.iter().filter(|said| said.1 == "sent").map(|said| (&said.0, "sent", "")).collect();
        if !sent.is_empty() {
            self.run_shell(&format!("setSaid({})", json!(sent)));
        }
        self.tell_failures(failures);
        if self.desk.is_open(index, path) {
            self.run_shell(&format!("setTalk({index}, {}, {})", json!(path), json!(answer)));
        }
    }

    /// Gives messages that did not go out back to the shell, which has their text.
    fn tell_failures(&self, failures: Vec<Failure>) {
        for Failure { index, key, why, reason } in failures {
            log::warn("talk.send.failed", json!({ "service": services::get(index).id, "reason": reason }));
            self.run_shell(&format!("setSaid({})", json!([[key, "failed", why]])));
        }
    }

    /// Opens the list of chats of a service out of sight, or one chat. It is closed with the panel.
    fn open_reader(&mut self, index: usize, url: Option<&str>) {
        match self.create_reader(index, url) {
            Ok(Some(view)) => {
                self.readers.insert(index, view);
            }
            Ok(None) => {}
            Err(error) => {
                log::warn("inbox.open.failed", json!({ "service": services::get(index).id, "error": error.to_string() }));
                self.inbox_failed(index, "open");
            }
        }
    }

    fn create_reader(&mut self, index: usize, url: Option<&str>) -> wry::Result<Option<WebView>> {
        let service = services::get(index);
        let (Some(inbox), Some(script)) = (&service.inbox, service.init_script()) else { return Ok(None) };
        let (strayed, room) = (self.proxy.clone(), self.room());
        let builder = WebViewBuilder::new_with_web_context(&mut self.web_context)
            .with_visible(false)
            .with_focused(false)
            .with_permission_handler(|_| PermissionResponse::Deny)
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_on_page_load_handler(move |event, url| {
                if matches!(event, PageLoadEvent::Started) && !service.allows(&url) {
                    let _ = strayed.send_event(Msg::ReaderStrayed(index));
                }
            })
            .with_initialization_script_for_main_only(script, true)
            .with_initialization_script(QUIET_WHEN_HIDDEN);
        let builder = platform::configure(builder, Page::Reader(index), service, &self.proxy);
        let view = self.host.build_content(&self.window, builder, room)?;
        platform::view_created(&view, Some(Page::Reader(index)), &self.proxy);
        view.load_url(url.unwrap_or(inbox.home))?;
        Ok(Some(view))
    }

    /// Goes to a chat from the list of unread ones. `path` comes from a page, so it has to lead to a chat.
    pub(crate) fn open_chat(&mut self, index: usize, path: &str) {
        let Some(url) = services::get(index).chat_address(path) else {
            return log::warn("inbox.chat.refused", json!({ "service": services::get(index).id }));
        };
        if self.views[index].is_none() {
            // It opens right there.
            self.state.remember(index, &url);
            return self.activate(index);
        }
        self.activate(index);
        // The page itself is quicker than loading it again, and keeps what is written elsewhere.
        let Some(view) = &self.views[index] else { return };
        let proxy = self.proxy.clone();
        report(view.evaluate_script_with_callback(&inbox::open_script(path), move |answer| {
            let _ = proxy.send_event(Msg::ChatOpened(index, url.clone(), inbox::is_yes(&answer)));
        }));
    }
}
