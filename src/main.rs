// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ads;
mod i18n;
mod inbox;
mod log;
mod menu;
mod msg;
mod options;
mod password;
mod platform;
mod services;
mod state;
mod talk;
mod vault;
mod video;
mod watch;

use i18n::{Language, Problem, fill, text};
use menu::AppMenu;
pub use msg::Msg;
use muda::MenuEvent;
use inbox::{Answer, Reading};
use options::Choice;
use password::PasswordVault;
use platform::{Page, Room};
use serde_json::json;
use services::{NewWindow, unread_from_title};
use state::State;
use talk::{Desk, Failure, Source};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    process::ExitCode,
    rc::Rc,
    sync::Arc,
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{ResizeDirection, Theme, Window, WindowBuilder},
};
use vault::Vault;
use watch::{Account, Attempts, Gate, Idle, Misses, Sleep};
use wry::{NewWindowResponse, PageLoadEvent, PermissionResponse, WebContext, WebView, WebViewBuilder};
use zeroize::Zeroizing;

#[cfg(not(windows))]
const BAR_HEIGHT: f64 = 76.0;
/// The bar is as high there, but has less space around it.
#[cfg(windows)]
const BAR_HEIGHT: f64 = 68.0;
/// The smallest window. The bar and all that opens from it fit into it in every language.
const SMALLEST: (f64, f64) = (640.0, 480.0);
/// Single-page apps change their address without a navigation event, so it is polled.
const SAVE_INTERVAL: Duration = Duration::from_secs(5);
const PAUSE_MEDIA: &str = "document.querySelectorAll('video,audio').forEach(m => m.pause())";
/// Whether the page has a text cursor, so that ⌘A should select text. Nobody can look into
/// a frame or a closed shadow root from outside; `chats.js` marks its own.
const IS_EDITING: &str = "(() => {
  const e = document.activeElement
  return Boolean(e) && (e.isContentEditable || e.matches('textarea, iframe, [data-editing], '
    + 'input:not([type=button], [type=checkbox], [type=radio], [type=submit], [type=range], [type=file])'))
})()";
/// Pages that nobody is signed in to are closed soon after they are hidden.
const IS_SIGNED_OUT: &str = include_str!("ui/signed-out.js");
/// Services out of sight are closed after a while, unless something there would be lost.
const MAY_SLEEP: &str = include_str!("ui/may-sleep.js");
const KEEPS_AWAKE: &str = include_str!("ui/keeps-awake.js");
const LOADING: &str = include_str!("ui/loading.js");
/// Feeds must not start playing before anyone looks at them.
const QUIET_WHEN_HIDDEN: &str =
    "addEventListener('play', e => { if (document.hidden) e.target.pause() }, true)";

struct App {
    // Fields are dropped in order: web views before the context and the window.
    shell: WebView,
    /// Created after unlocking, one after another. Switching only toggles visibility, so open chats, scroll
    /// positions and half-written messages stay as they were. Out of sight, most are closed after `Sleep::AFTER`.
    /// Those that nobody is signed in to are closed after `Sleep::LINGER`, to save memory.
    views: Vec<Option<WebView>>,
    /// As long as `views`.
    accounts: Vec<Account>,
    /// Services that sleep, did not open, kept crashing or led elsewhere. They wait until they are chosen,
    /// so that the others can load.
    dormant: HashSet<usize>,
    sleep: Sleep,
    idle: Idle,
    unread_misses: Misses,
    host: platform::Host,
    web_context: WebContext,
    window: Window,
    menu: AppMenu,
    /// Height of the open list below the bar, or zero. In pixels of the shell, like `panel`.
    drawer: f64,
    /// Width of the open panel with the unread messages, or zero.
    panel: f64,
    reading: Reading,
    /// Hidden pages with the chats of services whose own page is closed or shows something else. Only while the panel
    /// is open.
    readers: HashMap<usize, WebView>,
    /// The conversation in the small window, and what was written there and is on its way.
    desk: Desk,
    reader_crashes: Attempts,
    /// When to look at the unread chats and at the desk again, if there is a reason to.
    inbox_due: Option<Instant>,
    desk_due: Option<Instant>,
    /// How much larger than usual the shell is drawn.
    scale: f64,
    strays: Attempts,
    crashes: Attempts,
    active: usize,
    /// Present only while unlocked.
    vault: Option<Vault>,
    /// Open while there is a vault.
    gate: Rc<Gate>,
    native_unlock: bool,
    /// Already in the log; saving is tried again every few seconds.
    save_failed: bool,
    quit: bool,
    unlocking: bool,
    /// Deleting the sites' data for a reset.
    clearing: bool,
    /// Which saved login to use next, for services with several accounts.
    next_login: usize,
    state: State,
    saved: State,
    state_path: PathBuf,
    /// The state could not be read at the start, so the file must not be overwritten.
    state_unread: bool,
    proxy: EventLoopProxy<Msg>,
}

impl App {
    fn handle(&mut self, msg: Msg) {
        match msg {
            Msg::ShellReady => {
                self.sync_size();
                // Loading the shell may have set it back.
                self.scale = 1.0;
                self.sync_scale();
                self.sync_shell("");
                // Also finishes a reset that was interrupted.
                if self.locked() && matches!(self.lock_mode(), "native" | "resetting") {
                    self.unlock();
                }
            }
            Msg::Unlock => self.unlock(),
            Msg::Password(password) => self.unlock_with_password(password),
            Msg::AskReset if self.locked() => {
                let reason = if self.lock_mode() == "unavailable" {
                    text("dialog.start_over_identity")
                } else {
                    text("dialog.start_over_password")
                };
                let proxy = self.proxy.clone();
                platform::ask(
                    &self.window,
                    text("dialog.start_over"),
                    &format!("{reason} {}", text("dialog.start_over_text")),
                    &[text("dialog.cancel"), text("shell.start_over")],
                    move |button| {
                        if button == 1 {
                            let _ = proxy.send_event(Msg::Reset);
                        }
                    },
                );
            }
            Msg::Reset if self.locked() => self.reset(),
            Msg::DataCleared(result) => self.finish_reset(result),
            Msg::Quit => self.quit = true,
            Msg::Minimize => self.window.set_minimized(true),
            Msg::Maximize => self.window.set_maximized(!self.window.is_maximized()),
            Msg::Stretch => {
                if let Err(error) = self.window.drag_resize_window(ResizeDirection::North) {
                    log::warn("window.stretch.failed", json!({ "error": error.to_string() }));
                }
            }
            Msg::SelectAll => platform::select_all(self.focused_view()),
            Msg::List if self.locked() || !self.window.is_focused() => {
                platform::select_all(self.focused_view());
            }
            // The user chose to start over while the system was still asking.
            Msg::UnlockFinished(_) if self.lock_mode() == "resetting" => self.unlocking = false,
            Msg::UnlockFinished(result) => {
                self.unlocking = false;
                let mode = self.lock_mode();
                match result {
                    Ok(vault) => {
                        log::info("unlock.succeeded", json!({ "mode": mode }));
                        if matches!(vault, Vault::System)
                            && let Err(error) = state::write_private(&native_marker_path(), b"")
                        {
                            log::error("unlock.marker.failed", json!({ "error": error.to_string() }));
                        }
                        self.vault = Some(vault);
                        self.gate.set_unlocked(true);
                        self.sync_shell("");
                        // Without the old state, the user's own sites would look like strangers.
                        if !self.state_unread && !state::broken_path(&self.state_path).exists() {
                            platform::forget_strangers(&self.shell, self.state.known_sites.clone());
                        }
                        self.select(self.active);
                    }
                    Err(problem) => {
                        log::warn("unlock.failed", json!({ "mode": mode, "error": problem.logged }));
                        self.sync_shell(&problem.shown);
                    }
                }
            }
            Msg::Title(index, title) => {
                if services::get(index).unread.is_some() {
                    self.read_unread(index, false);
                } else {
                    self.set_badge(index, unread_from_title(&title).unwrap_or_default());
                }
            }
            Msg::Unread(index, count) => {
                if self.unread_misses.forget(index) {
                    log::info("unread.read.recovered", json!({ "service": services::get(index).id }));
                }
                self.set_badge(index, &count);
            }
            Msg::UnreadMissing(index) => {
                if self.views[index].is_some() && self.unread_misses.note(index) {
                    let service = services::get(index).id;
                    log::warn("unread.read.stalled", json!({ "service": service, "attempt": Misses::MAX }));
                    self.set_badge(index, "");
                }
            }
            Msg::Covered(index) => {
                if index != self.active || self.locked() {
                    self.hide(index);
                    self.check_account(index);
                }
            }
            Msg::SignedOut(index, signed_out) => self.note_account(index, signed_out),
            Msg::Crashed(index) => self.recover(index),
            Msg::Strayed(index, host) => self.come_back(index, host),
            Msg::MaySleep(index, None) => self.fall_asleep(index),
            Msg::MaySleep(index, Some(reason)) => self.stay_awake(index, reason),
            Msg::PopupOpened(index) => self.sleep.window_opened(index, Instant::now()),
            Msg::Downloading(index) => self.sleep.download_started(index),
            Msg::Downloaded(index, host, true) => {
                self.sleep.download_ended(index);
                log::info("download.completed", json!({ "service": services::get(index).id, "host": host }));
                self.run_shell(&format!("setDownloaded({index})"));
            }
            Msg::Downloaded(index, host, false) => {
                self.sleep.download_ended(index);
                self.download_failed(index, host);
            }
            Msg::DownloadExpired(index, host) => self.download_failed(index, host),
            // An attachment is saved to Downloads and the page stays where it is.
            Msg::Download(index, url) => {
                if let Some(view) = &self.views[index] {
                    report(view.load_url(&url));
                }
            }
            Msg::PopupClosed => platform::purge_popups(),
            Msg::DeleteImportFile(path) => {
                if let Err(error) = std::fs::remove_file(&path) {
                    self.login_problem("import_file.delete.failed", text("dialog.delete_file_failed"), error.to_string());
                }
            }
            // What is on its way when the app is locked is still followed to its end.
            Msg::TalkRead(index, path, answer) => self.note_talk(index, &path, answer),
            Msg::Said(key, taken) => {
                if taken {
                    self.desk.note_taken(&key);
                    self.desk_due = Some(Instant::now());
                }
            }
            Msg::ReaderCrashed(index) => self.recover_reader(index),
            Msg::ReaderStrayed(index) => {
                if self.readers.remove(&index).is_some() {
                    self.inbox_failed(index, "strayed");
                }
            }
            // Also for the lock screen, which is what a new user sees first.
            Msg::Language(language) => self.set_language(language),
            // Everything below acts on unlocked content only.
            _ if self.locked() => {}
            Msg::AskReset | Msg::Reset => {}
            Msg::Select(index) => self.activate(index),
            Msg::Slot(slot) => {
                if let Some(&index) = self.state.order().get(slot) {
                    self.select(index);
                    // Gives the focus to the page as well.
                    self.run_shell("closeList()");
                }
            }
            Msg::Order(order) => self.set_order(&order),
            Msg::AddSite(address) => match services::add_custom(&address) {
                Some(index) => {
                    self.activate(index);
                    if let Some(url) = services::place_in(index, &address) {
                        self.with_active(|v| v.load_url(&url));
                    }
                }
                None => self.notify(text("dialog.not_address"), text("dialog.not_address_text")),
            },
            Msg::Theme(theme) => {
                self.state.theme = theme.into();
                self.save();
            }
            Msg::Choose(choice, name, on) => self.choose(choice, name, on),
            Msg::MayRenew(index, may) => self.renew(index, may),
            Msg::AutoLock(minutes) => {
                self.state.auto_lock = minutes;
                self.save();
            }
            Msg::List => match &self.views[self.active] {
                Some(view) if self.is_page_free() => {
                    let proxy = self.proxy.clone();
                    report(view.evaluate_script_with_callback(IS_EDITING, move |editing| {
                        let _ = proxy.send_event(Msg::ListUnlessEditing(editing == "true"));
                    }));
                }
                _ => self.run_shell("listShortcut()"),
            },
            Msg::ListUnlessEditing(true) => platform::select_all(self.focused_view()),
            Msg::ListUnlessEditing(false) => self.run_shell("toggleList()"),
            Msg::Drawer(height) => {
                self.drawer = height;
                self.make_room();
            }
            Msg::Panel(width) => {
                let was_open = self.panel > 0.0;
                self.panel = width;
                self.make_room();
                if width == 0.0 {
                    self.stop_reading();
                } else if !was_open {
                    self.reading.start(Instant::now());
                    self.inbox_due = Some(Instant::now());
                }
            }
            Msg::Inbox => self.run_shell("toggleInbox()"),
            Msg::InboxRead(index, by_page, answer) => {
                if by_page && matches!(answer, Some(Answer::Chats(_))) {
                    self.reading.note_page(index);
                }
                self.note_inbox(index, answer);
            }
            Msg::Talk(index, path) => self.open_talk(index, path),
            Msg::TalkClosed => self.desk.close(),
            Msg::TalkOpened(index, path, opened) => self.note_opened(index, &path, opened),
            Msg::Say(index, path, key, text) => {
                self.desk.write(index, path, key, text, Instant::now());
                self.desk_due = Some(Instant::now());
            }
            Msg::OpenChat(index, path) => self.open_chat(index, &path),
            Msg::ChatOpened(_, _, true) => {}
            Msg::ChatOpened(index, url, false) => {
                if let Some(view) = &self.views[index] {
                    report(view.load_url(&url));
                }
            }
            Msg::Size(size) => {
                self.state.size = size;
                self.sync_scale();
                self.save();
            }
            Msg::Loaded(index) => {
                // Its scripts still have the language in which it was opened.
                self.translate(index);
                self.load_next();
            }
            Msg::Lock => self.lock("user"),
            // It could not be opened, or kept crashing.
            Msg::Reload if self.views[self.active].is_none() => self.select(self.active),
            Msg::Reload => self.with_active(|v| v.reload()),
            Msg::Back => self.with_active(|v| v.go_back()),
            Msg::Forward => self.with_active(|v| v.go_forward()),
            Msg::Home => {
                let home = services::get(self.active).home;
                self.with_active(|v| v.load_url(home));
            }
            Msg::FillLogin => self.fill_login(),
            Msg::FillNextLogin => {
                self.next_login += 1;
                self.fill_login();
            }
            Msg::LoginFilled(true) => {}
            Msg::LoginFilled(false) => self.notify(text("dialog.no_fields"), text("dialog.no_fields_text")),
            #[cfg(windows)]
            Msg::Accounts => platform::show_accounts(&self.menu.accounts, &self.window),
            Msg::PickImport => {
                let proxy = self.proxy.clone();
                platform::pick_csv(&self.window, move |path| {
                    let _ = proxy.send_event(Msg::Import(path));
                });
            }
            Msg::Import(path) => self.import_logins(path),
            Msg::AskForgetLogins => {
                let proxy = self.proxy.clone();
                platform::ask(
                    &self.window,
                    text("dialog.forget"),
                    text("dialog.forget_text"),
                    &[text("dialog.cancel"), text("dialog.delete")],
                    move |button| {
                        if button == 1 {
                            let _ = proxy.send_event(Msg::ForgetLogins);
                        }
                    },
                );
            }
            Msg::ForgetLogins => {
                if let Some(Err(error)) = self.vault.as_ref().map(Vault::clear) {
                    self.login_problem("vault.clear.failed", text("dialog.forget_failed"), error);
                }
            }
        }
    }

    fn notify(&self, title: &str, details: &str) {
        platform::ask(&self.window, title, details, &[text("dialog.ok")], |_| {});
    }

    /// Something went wrong with the imported logins. The errors never quote them or name the file.
    fn login_problem(&self, event: &str, title: &str, error: impl Into<Problem>) {
        let problem = error.into();
        log::warn(event, json!({ "error": problem.logged }));
        self.notify(title, &problem.shown);
    }

    fn import_logins(&self, path: PathBuf) {
        let Some(vault) = &self.vault else { return };
        match vault.import(&path) {
            Ok(0) => self.notify(text("dialog.none_imported"), text("dialog.none_imported_text")),
            Ok(count) => {
                let proxy = self.proxy.clone();
                platform::ask(
                    &self.window,
                    &fill("dialog.imported", &[("count", &count.to_string())]),
                    text("dialog.imported_text"),
                    &[text("dialog.keep_file"), text("dialog.delete_file")],
                    move |button| {
                        if button == 1 {
                            let _ = proxy.send_event(Msg::DeleteImportFile(path.clone()));
                        }
                    },
                );
            }
            Err(error) => self.login_problem("vault.import.failed", text("dialog.import_failed"), error),
        }
    }

    /// Fills the sign-in form only when asked to, and only on the service's own pages.
    fn fill_login(&mut self) {
        let service = services::get(self.active);
        let Some(view) = &self.views[self.active] else { return };
        let Some(vault) = &self.vault else { return };
        if service.is_custom() {
            return self.notify(text("dialog.cannot_fill"), text("dialog.cannot_fill_text"));
        }
        let logins = match vault.load() {
            Ok(logins) => logins,
            Err(error) => return self.login_problem("vault.read.failed", text("dialog.read_failed"), error),
        };
        if logins.is_empty() {
            return self.handle(Msg::PickImport);
        }
        let matching = vault::for_service(&logins, service);
        if matching.is_empty() {
            return self.notify(text("dialog.no_login"), &fill("dialog.no_login_text", &[("name", service.name)]));
        }
        let host = view
            .url()
            .ok()
            .and_then(|url| url::Url::parse(&url).ok())
            .and_then(|url| url.host_str().map(str::to_owned))
            .filter(|host| service.owns_host(host));
        let Some(host) = host else { return self.handle(Msg::LoginFilled(false)) };
        let login = matching[self.next_login % matching.len()];
        let proxy = self.proxy.clone();
        report(view.evaluate_script_with_callback(&vault::fill_script(login, &host), move |count| {
            let _ = proxy.send_event(Msg::LoginFilled(matches!(count.as_str(), "1" | "2")));
        }));
        report(view.focus());
    }

    fn unlock(&mut self) {
        if !self.locked() || self.unlocking {
            return;
        }
        if self.lock_mode() == "resetting" {
            return self.clear_data();
        }
        if self.lock_mode() == "unavailable" {
            self.native_unlock = check_native_unlock();
            self.sync_shell(if self.native_unlock { "" } else { text("problem.still_unavailable") });
        }
        if self.lock_mode() != "native" {
            return;
        }
        self.unlocking = true;
        let proxy = self.proxy.clone();
        platform::verify_user(&self.window, move |result| {
            let _ = proxy.send_event(Msg::UnlockFinished(result.map(|()| Vault::System)));
        });
    }

    /// Hashing takes a moment by design, so it runs on its own thread.
    fn unlock_with_password(&mut self, password: Zeroizing<String>) {
        let mode = self.lock_mode();
        if !self.locked() || self.unlocking || !matches!(mode, "create" | "password") {
            return;
        }
        self.unlocking = true;
        let proxy = self.proxy.clone();
        thread::spawn(move || {
            let vault = if mode == "create" {
                PasswordVault::create(password_vault_path(), &password)
            } else {
                PasswordVault::open(password_vault_path(), &password)
            };
            let _ = proxy.send_event(Msg::UnlockFinished(vault.map(Vault::Password)));
        });
    }

    fn locked(&self) -> bool {
        self.vault.is_none()
    }

    /// Which form the lock screen shows.
    fn lock_mode(&self) -> &'static str {
        lock_mode(
            reset_marker_path().exists(),
            password_vault_path().exists(),
            self.native_unlock,
            native_marker_path().exists(),
        )
    }

    /// For a forgotten master password. Signs out everywhere, so that a reset is not
    /// a way around the lock screen: until the sites' data is certainly gone, a marker
    /// keeps the app from offering a new password, also after a restart.
    fn reset(&mut self) {
        if let Err(error) = state::write_private(&reset_marker_path(), b"") {
            log::error("reset.failed", json!({ "stage": "start", "error": error.to_string() }));
            return self.sync_shell(&error.to_string());
        }
        self.clear_data();
    }

    fn clear_data(&mut self) {
        if self.clearing {
            return;
        }
        self.clearing = true;
        self.views.iter_mut().for_each(|view| *view = None);
        self.accounts.fill(Account::default());
        self.dormant.clear();
        self.sleep = Sleep::default();
        self.desk = Desk::default();
        self.readers.clear();
        self.unread_misses = Misses::default();
        self.state.forget_places();
        self.state_unread = false;
        (0..self.views.len()).for_each(|index| self.set_badge(index, ""));
        self.save();
        self.sync_shell("");
        self.run_shell("setBusy()");
        let proxy = self.proxy.clone();
        platform::clear_data(&self.shell, move |result| {
            let _ = proxy.send_event(Msg::DataCleared(result));
        });
    }

    fn finish_reset(&mut self, cleared: Result<(), Problem>) {
        self.clearing = false;
        let message = match after_clearing(cleared, forget_unlocking) {
            Ok(()) => {
                log::info("reset.completed", json!({}));
                String::new()
            }
            Err((stage, error)) => {
                log::error("reset.failed", json!({ "stage": stage, "error": error.logged }));
                fill("problem.not_cleared", &[("error", &error.shown)])
            }
        };
        self.sync_shell(&message);
    }

    fn choose(&mut self, choice: Choice, name: &str, on: bool) {
        options::set(choice, on);
        self.state.options.insert(name.into(), on);
        self.save();
        log::info("option.changed", json!({ "option": name, "on": on }));
        if !options::changes_pages(choice) {
            // Sleeping counts from now on, and what was left out may be opened.
            (0..self.views.len()).filter(|&index| self.views[index].is_some()).for_each(|index| self.sleep.start(index, Instant::now()));
            return self.load_next();
        }
        // Scripts of a page are set when it is opened, so it has to be opened again, unless something there would be lost.
        for index in 0..self.views.len() {
            if services::get(index).is_chat() || self.sleep.is_busy(index, Instant::now()) {
                continue;
            }
            if let Some(view) = &self.views[index] {
                let proxy = self.proxy.clone();
                report(view.evaluate_script_with_callback(MAY_SLEEP, move |answer| {
                    let _ = proxy.send_event(Msg::MayRenew(index, Sleep::reason(&answer).is_none()));
                }));
            }
        }
    }

    /// Opens a page again with the choices of now. One that is out of sight waits until it is chosen.
    fn renew(&mut self, index: usize, may: bool) {
        if !may || self.views[index].is_none() {
            return;
        }
        self.save();
        self.views[index] = None;
        self.unread_misses.forget(index);
        if index == self.active {
            self.select(index);
        } else {
            self.dormant.insert(index);
        }
    }

    /// `reason` is who wanted it: the user or the time.
    fn lock(&mut self, reason: &str) {
        self.save();
        self.vault = None;
        self.gate.set_unlocked(false);
        (self.drawer, self.panel) = (0.0, 0.0);
        self.stop_reading();
        platform::close_popups(&self.window, &self.shell);
        for index in 0..self.views.len() {
            self.hide(index);
        }
        self.layout();
        self.sync_shell("");
        report(self.shell.focus());
        // Nor does the title tell what was open.
        self.window.set_title("Social Centre");
        log::info("app.locked", json!({ "reason": reason }));
    }

    fn check_idle(&mut self) {
        // Also looks while locked, so that the time spent there does not count.
        if self.idle.is_over(self.state.auto_lock, platform::unused_for(), SystemTime::now()) && !self.locked() {
            self.lock("unused");
        }
    }

    /// Where ⌘A should select text.
    fn focused_view(&self) -> &WebView {
        match &self.views[self.active] {
            Some(view) if !self.locked() && self.is_page_free() => view,
            _ => &self.shell,
        }
    }

    /// Opens a service, adding it to the bar first if needed.
    fn activate(&mut self, index: usize) {
        let mut order = self.state.order();
        if !order.contains(&index) {
            order.push(index);
            self.set_order(&order);
            self.run_shell(&format!("setBar({})", bar(&self.state)));
        }
        self.select(index);
    }

    fn set_order(&mut self, order: &[usize]) {
        let old = self.state.order();
        self.views.resize_with(services::count(), || None);
        self.accounts.resize(services::count(), Account::default());
        self.state.set_order(order);
        // An empty bar goes back to the default one.
        let order = self.state.order();
        if !order.contains(&self.active) {
            let slot = old.iter().position(|&index| index == self.active).unwrap_or(0);
            self.select(order[slot.min(order.len() - 1)]);
        }
        for index in old.into_iter().filter(|index| !order.contains(index)) {
            self.close(index);
            self.accounts[index] = Account::default();
            self.dormant.remove(&index);
        }
        if let Err(error) = self.menu.set_services(&order) {
            log::warn("menu.update.failed", json!({ "error": error.to_string() }));
        }
        self.load_next();
        self.save();
    }

    fn select(&mut self, index: usize) {
        let previous = self.active;
        if index != previous {
            self.sleep.leave(previous, Instant::now());
            self.pause(previous);
            self.next_login = 0;
        }
        self.active = index;
        // Written to the disk within `SAVE_INTERVAL`, as that would take time here.
        self.state.active = services::get(index).id.into();
        // First, as opening a page takes a moment.
        self.run_shell(&format!("setActive({index})"));
        if self.views[index].is_none() {
            self.crashes.forget(index);
            self.strays.forget(index);
            self.open(index);
        }
        self.layout();
        if let Some(view) = &self.views[index] {
            platform::save_memory(view, false);
            let old = self.views[previous].as_ref().filter(|_| index != previous);
            let proxy = self.proxy.clone();
            platform::show_instead(old, view, move || {
                let _ = proxy.send_event(Msg::Covered(previous));
            });
            // An open list keeps the focus until it closes, such as when the open service is taken off the bar.
            if self.is_page_free() {
                report(view.focus());
            }
        } else {
            // Otherwise the old page would stay under the new icon.
            self.hide(previous);
            self.notify(
                &fill("dialog.not_opened", &[("name", services::get(index).name)]),
                text("dialog.not_opened_text"),
            );
        }
        self.window.set_title(services::get(index).name);
    }

    fn hide(&self, index: usize) {
        self.pause(index);
        if let Some(view) = &self.views[index] {
            report(view.set_visible(false));
            platform::save_memory(view, true);
        }
    }

    fn pause(&self, index: usize) {
        if let Some(view) = &self.views[index]
            && !services::get(index).keep_alive
        {
            report(view.evaluate_script(PAUSE_MEDIA));
        }
    }

    fn close(&mut self, index: usize) {
        self.views[index] = None;
        self.unread_misses.forget(index);
        self.sleep.forget(index);
        self.set_badge(index, "");
    }

    fn is_sleepy(&self, index: usize) -> bool {
        let keep_alive = services::get(index).keep_alive;
        // Someone may be writing there in the small window.
        self.views[index].is_some() && !self.desk.needs(index) && self.sleep.is_due(index, self.active, keep_alive, Instant::now())
    }

    fn check_sleepy(&mut self) {
        for index in 0..self.views.len() {
            if !self.is_sleepy(index) {
                continue;
            }
            if self.sleep.is_downloading(index) {
                self.stay_awake(index, "download");
            } else if let Some(view) = &self.views[index] {
                let proxy = self.proxy.clone();
                report(view.evaluate_script_with_callback(MAY_SLEEP, move |answer| {
                    let _ = proxy.send_event(Msg::MaySleep(index, Sleep::reason(&answer)));
                }));
            }
        }
    }

    fn stay_awake(&mut self, index: usize, reason: &'static str) {
        // The user may have come back while the page was answering.
        if self.is_sleepy(index) && self.sleep.refuse(index, reason, Instant::now()) {
            log::info("webview.sleep.refused", json!({ "service": services::get(index).id, "reason": reason }));
        }
    }

    /// Closes a page to free its memory. Choosing the service opens it again at the last address.
    fn fall_asleep(&mut self, index: usize) {
        // The user may have come back, or a download begun, while the page was answering.
        if !self.is_sleepy(index) || self.sleep.is_downloading(index) {
            return;
        }
        log::info("webview.closed", json!({ "service": services::get(index).id, "reason": "idle" }));
        self.save();
        self.dormant.insert(index);
        // Unlike `close`, this keeps the last unread count.
        self.views[index] = None;
        self.unread_misses.forget(index);
    }

    fn download_failed(&self, index: usize, host: Option<String>) {
        let service = services::get(index);
        log::warn("download.failed", json!({ "service": service.id, "host": host }));
        self.notify(
            text("dialog.not_downloaded"),
            &fill("dialog.not_downloaded_text", &[("name", service.name)]),
        );
    }

    fn check_account(&self, index: usize) {
        if let Some(view) = &self.views[index] {
            let proxy = self.proxy.clone();
            report(view.evaluate_script_with_callback(IS_SIGNED_OUT, move |result| {
                if let Ok(signed_out) = result.parse() {
                    let _ = proxy.send_event(Msg::SignedOut(index, signed_out));
                }
            }));
        }
    }

    fn check_accounts(&self) {
        (0..self.views.len())
            .filter(|&index| index == self.active || !self.accounts[index].is_signed_in())
            .for_each(|index| self.check_account(index));
    }

    fn note_account(&mut self, index: usize, signed_out: bool) {
        if self.views[index].is_none() {
            return;
        }
        let before = self.accounts[index].signed_out;
        self.accounts[index].note(signed_out);
        if self.accounts[index].is_signed_out() && index != self.active {
            // It is asked again every few seconds.
            let now = Instant::now();
            if self.sleep.is_busy(index, now) || self.sleep.lingers(index, now) {
                return;
            }
            log::info("webview.closed", json!({ "service": services::get(index).id, "reason": "signed_out" }));
            self.close(index);
        } else if before && !signed_out {
            // Signing in to Facebook does it for Messenger as well.
            let service = services::get(index);
            for other in 0..self.views.len() {
                if self.views[other].is_none() && service.shares_account(services::get(other)) {
                    self.accounts[other] = Account::default();
                }
            }
            self.load_next();
        }
    }

    fn open(&mut self, index: usize) {
        self.accounts[index] = Account::default();
        self.sleep.start(index, Instant::now());
        match self.create_view(index) {
            Ok(view) => {
                self.views[index] = Some(view);
                self.dormant.remove(&index);
            }
            Err(error) => {
                self.dormant.insert(index);
                log::error(
                    "webview.open.failed",
                    json!({ "service": services::get(index).id, "error": error.to_string() }),
                );
            }
        }
    }

    /// Loads a page again after its process has crashed. One that keeps crashing is closed.
    fn recover(&mut self, index: usize) {
        let Some(view) = &self.views[index] else { return };
        let service = services::get(index);
        if let Some(attempt) = self.crashes.next(index, Instant::now()) {
            log::warn("webview.crashed", json!({ "service": service.id, "attempt": attempt }));
            return report(view.load_url(self.state.url_for(index)));
        }
        log::error("webview.crash_limit", json!({ "service": service.id }));
        self.give_up(
            index,
            &fill("dialog.crashing", &[("name", service.name)]),
            text("dialog.crashing_text"),
        );
    }

    /// Returns to the service from a page of another site. One that always leads elsewhere would
    /// go round in circles, so it is closed.
    fn come_back(&mut self, index: usize, host: Option<String>) {
        let Some(view) = &self.views[index] else { return };
        let service = services::get(index);
        if let Some(attempt) = self.strays.next(index, Instant::now()) {
            log::info("navigation.strayed", json!({ "service": service.id, "host": host, "attempt": attempt }));
            return report(view.load_url(service.home));
        }
        log::warn("navigation.stray_limit", json!({ "service": service.id, "host": host }));
        self.give_up(
            index,
            &fill("dialog.straying", &[("name", service.name)]),
            &fill(
                "dialog.straying_text",
                &[("host", host.as_deref().unwrap_or(text("dialog.unknown_address")))],
            ),
        );
    }

    /// Closes a service until it is chosen again, and says why if the user is looking at it.
    fn give_up(&mut self, index: usize, title: &str, details: &str) {
        self.dormant.insert(index);
        self.close(index);
        self.load_next();
        if index == self.active && !self.locked() {
            self.notify(title, details);
        }
    }

    /// Opens the remaining services in the background, one at a time, so that their unread
    /// counts are known and switching to them is instant.
    fn load_next(&mut self) {
        // The saver opens only chats, which have to receive messages.
        let saves = options::is_on(Choice::Saver);
        let open = |index: usize| self.views[index].is_some() || (saves && !services::get(index).keep_alive);
        let next = next_to_open(&self.state.order(), open, &self.accounts, &self.dormant);
        if let Some(index) = next.filter(|_| !self.locked()) {
            self.open(index);
            self.layout();
        }
    }

    fn set_badge(&self, index: usize, count: &str) {
        self.run_shell(&format!("setBadge({index}, {})", json!(count)));
    }

    /// Only `regular` looks tell how long a count has been missing: titles may change many times a second.
    fn read_unread(&self, index: usize, regular: bool) {
        if let (Some(script), Some(view)) = (services::get(index).unread, &self.views[index]) {
            let proxy = self.proxy.clone();
            report(view.evaluate_script_with_callback(script, move |result| {
                // Null means that the page is still loading: keep the last count for now.
                let _ = match serde_json::from_str::<String>(&result) {
                    Ok(count) => proxy.send_event(Msg::Unread(index, count)),
                    Err(_) if regular => proxy.send_event(Msg::UnreadMissing(index)),
                    Err(_) => return,
                };
            }));
        }
    }

    fn create_view(&mut self, index: usize) -> wry::Result<WebView> {
        let service = services::get(index);
        let visible = index == self.active;
        let (title, load, popup) = (self.proxy.clone(), self.proxy.clone(), self.proxy.clone());
        let gate = self.gate.clone();
        let (room, is_page_free) = (self.room(), self.is_page_free());
        // No IPC handler here: web pages get no way to talk to the app.
        let builder = WebViewBuilder::new_with_web_context(&mut self.web_context)
            .with_back_forward_navigation_gestures(true)
            .with_accept_first_mouse(true)
            .with_visible(visible)
            // Not while the list is open, as it would close.
            .with_focused(visible && is_page_free)
            .with_permission_handler(|_| PermissionResponse::Default)
            .with_document_title_changed_handler(move |new| {
                let _ = title.send_event(Msg::Title(index, new));
            })
            // A navigation handler would also see frames inside the page, such as captchas,
            // so this waits to see where the page itself ends up.
            .with_on_page_load_handler(move |event, url| {
                let msg = match event {
                    PageLoadEvent::Started if service.allows(&url) => return,
                    PageLoadEvent::Started => {
                        // The link has expired, for example.
                        if services::is_chat_file(&url) {
                            let _ = load.send_event(Msg::DownloadExpired(index, services::host_of(&url)));
                        }
                        Msg::Strayed(index, services::host_of(&url))
                    }
                    PageLoadEvent::Finished => Msg::Loaded(index),
                };
                let _ = load.send_event(msg);
            })
            .with_new_window_req_handler(move |url, features| match gate.check(index, service.new_window(&url)) {
                NewWindow::Popup => {
                    let _ = popup.send_event(Msg::PopupOpened(index));
                    platform::open_popup(features, service, &popup)
                }
                NewWindow::Download(url) => {
                    let _ = popup.send_event(Msg::Download(index, url));
                    NewWindowResponse::Deny
                }
                NewWindow::Block => NewWindowResponse::Deny,
            });
        let builder = match service.init_script() {
            Some(script) => builder.with_initialization_script_for_main_only(script, true),
            None => builder,
        };
        let builder = match service.stay_script() {
            Some(script) => builder.with_initialization_script_for_main_only(script, true),
            None => builder,
        };
        let builder = if visible && !service.is_covered() {
            // The user is waiting for it.
            let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
            let script = LOADING
                .replace("/*OPENED*/0", &now.to_string())
                .replace("/*LOOK*/{}", &json!({ "name": service.name, "color": service.color }).to_string())
                .replace("/*TEXTS*/{}", &i18n::section("loading").to_string());
            builder.with_initialization_script_for_main_only(script, true)
        } else {
            builder
        };
        let builder = if service.keep_alive {
            builder
        } else {
            builder
                .with_initialization_script(QUIET_WHEN_HIDDEN)
                // Also in frames, which may have players and windows of their own.
                .with_initialization_script_for_main_only(KEEPS_AWAKE, false)
        };
        let builder = match video::page_script() {
            // Also in frames, as players are often there.
            Some(script) => builder.with_initialization_script_for_main_only(script, false),
            None => builder,
        };
        let builder = if service.hides_ads() {
            // The data first: what is not there needs no hiding.
            builder
                .with_initialization_script_for_main_only(ads::DATA_SCRIPT, true)
                .with_initialization_script_for_main_only(ads::page_script(), true)
        } else {
            builder
        };
        // In every service, as people post videos everywhere. It does nothing outside YouTube's own pages and frames.
        let builder = if options::is_on(Choice::Ads) {
            builder.with_initialization_script_for_main_only(ads::YOUTUBE_SCRIPT, false)
        } else {
            builder
        };
        let builder = match ads::sponsors_script() {
            Some(script) => builder.with_initialization_script_for_main_only(script, false),
            None => builder,
        };
        let builder = match options::page_script(service) {
            Some(script) => builder.with_initialization_script_for_main_only(script, true),
            None => builder,
        };
        let builder = platform::configure(builder, Page::Service(index), service, &self.proxy);
        let view = self.host.build_content(&self.window, builder, room)?;
        platform::view_created(&view, Some(Page::Service(index)), &self.proxy);
        platform::darken(&view, self.window.theme() == Theme::Dark);
        // Only now: on Windows, requests can be blocked only by what was there before the page.
        view.load_url(self.state.url_for(index))?;
        Ok(view)
    }

    fn layout(&self) {
        let views = self.views.iter().flatten();
        report(self.host.layout(&self.window, &self.shell, views, self.locked(), self.room()));
    }

    fn room(&self) -> Room {
        let side = if i18n::current().right_to_left() { -1.0 } else { 1.0 };
        Room { bar: BAR_HEIGHT * self.scale, drawer: self.drawer * self.scale, panel: side * self.panel * self.scale }
    }

    /// Whether nothing of ours is open beside the page, so that it can have the keyboard.
    fn is_page_free(&self) -> bool {
        self.drawer == 0.0 && self.panel == 0.0
    }

    /// Moves the pages for what has opened or closed, and the keyboard with them.
    fn make_room(&mut self) {
        if !platform::slide(self.views.iter().flatten(), self.room()) {
            self.layout();
        }
        if self.is_page_free() {
            self.with_active(|v| v.focus());
        } else {
            report(self.shell.focus());
        }
    }

    /// Draws the shell as large as the user wants, and as the window allows.
    fn sync_scale(&mut self) {
        let size: LogicalSize<f64> = self.window.inner_size().to_logical(self.window.scale_factor());
        let scale = scale_for(self.state.size, size.width, size.height);
        if scale == self.scale || self.window.is_minimized() {
            return;
        }
        self.scale = scale;
        report(self.shell.zoom(scale));
        self.run_shell(&format!("setScale({scale})"));
        self.layout();
    }

    // ------------------------------------------------------------ Unread messages of all services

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
    fn check_inboxes(&self) {
        if !self.locked() && !self.reading.is_open() {
            (0..self.views.len()).filter(|&index| services::get(index).inbox.is_some()).for_each(|index| self.ask_inbox(index));
        }
    }

    fn note_inbox(&mut self, index: usize, answer: Option<Answer>) {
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
    fn inbox_failed(&mut self, index: usize, reason: &str) {
        if self.reading.settle(index) {
            log::warn("inbox.read.failed", json!({ "service": services::get(index).id, "reason": reason }));
            self.run_shell(&format!("setInbox({index}, {{ state: 'failed', chats: [] }})"));
        }
    }

    fn stop_reading(&mut self) {
        self.reading.stop();
        self.desk.close();
        self.close_readers();
    }

    /// Closes the pages that were opened only for the panel, but not one that is still sending.
    fn close_readers(&mut self) {
        self.readers.retain(|&index, _| self.desk.needs(index));
    }

    /// A page that was opened only for the panel has crashed. It is opened again while someone waits for it.
    fn recover_reader(&mut self, index: usize) {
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
    fn look(&mut self, now: Instant) {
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
    }

    fn next_look(&self) -> Option<Instant> {
        [self.inbox_due, self.desk_due].into_iter().flatten().min()
    }

    // ------------------------------------------------------------ The small window with one conversation

    fn talk_source(&self, index: usize) -> Source {
        let (has_page, has_reader) = (self.views[index].is_some(), self.readers.contains_key(&index));
        talk::source(services::get(index).keep_alive, has_page, self.reading.can_ask_page(index), has_reader)
    }

    /// The page that shows the chats of this service, if there is one.
    fn talk_view(&self, index: usize) -> Option<&WebView> {
        match self.talk_source(index) {
            Source::Page => self.views[index].as_ref(),
            Source::Reader => self.readers.get(&index),
            Source::NewPage | Source::NewReader => None,
        }
    }

    /// Opens a chat in the page of its service, out of sight, where it is decrypted as usual. The small window shows what
    /// the page has, and hands over what is written there.
    fn open_talk(&mut self, index: usize, path: String) {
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

    fn note_opened(&mut self, index: usize, path: &str, opened: bool) {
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

    fn note_talk(&mut self, index: usize, path: &str, answer: Option<inbox::Talk>) {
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
    fn open_chat(&mut self, index: usize, path: &str) {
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

    /// Only the words change: pages stay open, and so does what is typed in them and on the lock screen.
    fn set_language(&mut self, language: &'static Language) {
        i18n::set(language);
        self.state.language = Some(language.tag.into());
        platform::use_language(language.tag);
        if let Err(error) = self.menu.translate(&self.state.order()) {
            log::warn("menu.update.failed", json!({ "error": error.to_string() }));
        }
        self.run_shell(&format!("setLanguage({})", i18n::section("shell")));
        (0..self.views.len()).for_each(|index| self.translate(index));
        self.save();
    }

    /// Tells a page with a view of ours which language to use.
    fn translate(&self, index: usize) {
        if let (Some(view), Some(script)) = (&self.views[index], services::get(index).translation()) {
            report(view.evaluate_script(&script));
        }
    }

    fn sync_shell(&self, message: &str) {
        self.run_shell(&format!(
            "setLocked({}, {}, {})",
            self.locked(),
            json!(message),
            json!(self.lock_mode()),
        ));
    }

    /// Which of its two pictures the button for maximizing shows.
    fn sync_size(&self) {
        self.run_shell(&format!("setMaximized({})", self.window.is_maximized()));
    }

    fn run_shell(&self, script: &str) {
        report(self.shell.evaluate_script(script));
    }

    fn with_active(&self, action: impl Fn(&WebView) -> wry::Result<()>) {
        if let Some(view) = &self.views[self.active] {
            report(action(view));
        }
    }

    fn save(&mut self) {
        for index in self.state.order() {
            if let Some(url) = self.views[index].as_ref().and_then(|v| v.url().ok()) {
                self.state.remember(index, &url);
            }
        }
        // A minimized window has no size of its own.
        if !self.window.is_minimized() {
            // On macOS a window that fills the screen is one that the user has made this big.
            self.state.maximized = cfg!(windows) && self.window.is_maximized();
            if !self.state.maximized {
                let size: LogicalSize<f64> = self.window.inner_size().to_logical(self.window.scale_factor());
                (self.state.width, self.state.height) = (size.width, size.height);
            }
        }
        if self.state != self.saved && !self.state_unread {
            match self.state.save(&self.state_path) {
                Ok(()) => {
                    self.saved = self.state.clone();
                    self.save_failed = false;
                }
                Err(error) if !self.save_failed => {
                    log::error("state.save.failed", json!({ "error": error.to_string() }));
                    self.save_failed = true;
                }
                Err(_) => {}
            }
        }
    }
}

fn state_path() -> PathBuf {
    state::data_dir().join("state.json")
}

fn password_vault_path() -> PathBuf {
    state::data_dir().join("vault.bin")
}

/// Left after the system has verified the user, so that later a missing Touch ID or Windows
/// Hello is not taken for a first start, where anyone may choose a new password.
fn native_marker_path() -> PathBuf {
    state::data_dir().join("native-unlock")
}

/// Exists from the moment the user confirms a reset until everything is deleted.
fn reset_marker_path() -> PathBuf {
    state::data_dir().join("reset-pending")
}

/// "resetting" means that a reset has not finished, so nothing can be unlocked or set up.
/// "unavailable" means that the accounts were opened with Touch ID or Windows Hello before,
/// but the system does not offer it now.
fn lock_mode(resetting: bool, has_password: bool, native: bool, native_before: bool) -> &'static str {
    match (resetting, has_password, native, native_before) {
        (true, ..) => "resetting",
        (_, true, ..) => "password",
        (_, _, true, _) => "native",
        (.., true) => "unavailable",
        _ => "create",
    }
}

/// The first service that is not open. Those that sleep, failed or were closed for want of anyone
/// signed in are left out: they wait until they are chosen.
fn next_to_open(
    order: &[usize],
    open: impl Fn(usize) -> bool,
    accounts: &[Account],
    dormant: &HashSet<usize>,
) -> Option<usize> {
    let waiting = |&index: &usize| !open(index) && !accounts[index].is_signed_out() && !dormant.contains(&index);
    order.iter().copied().find(waiting)
}

fn check_native_unlock() -> bool {
    let result = platform::native_unlock_available();
    if let Err(reason) = &result
        && native_marker_path().exists()
    {
        log::warn("unlock.native.unavailable", json!({ "reason": reason }));
    }
    result.is_ok()
}

/// Runs `forget` only once the sites' data is gone. An error comes with the stage that failed.
fn after_clearing(
    cleared: Result<(), Problem>,
    forget: impl FnOnce() -> Result<(), Box<dyn std::error::Error>>,
) -> Result<(), (&'static str, Problem)> {
    cleared.map_err(|error| ("clear_data", error))?;
    forget().map_err(|error| ("remove_vault", error.into()))
}

/// Deletes the saved logins, a damaged state file and what tells how the app was unlocked. The marker of the
/// reset goes last, so that an interrupted one is repeated.
fn forget_unlocking() -> Result<(), Box<dyn std::error::Error>> {
    let native = native_marker_path();
    if native.exists() {
        Vault::System.clear()?;
        std::fs::remove_file(native)?;
    }
    let password = password_vault_path();
    if password.exists() {
        std::fs::remove_file(password)?;
    }
    // Tells where the user has been.
    let broken = state::broken_path(&state_path());
    if broken.exists() {
        std::fs::remove_file(broken)?;
    }
    std::fs::remove_file(reset_marker_path())?;
    Ok(())
}

/// How large to draw the shell for a `size` in percent, so that it never has less room than in the smallest window.
fn scale_for(size: u32, width: f64, height: f64) -> f64 {
    (f64::from(size) / 100.0).min((width / SMALLEST.0).min(height / SMALLEST.1).max(1.0))
}

fn report<T>(result: wry::Result<T>) {
    if let Err(error) = result {
        log::warn("webview.call.failed", json!({ "error": error.to_string() }));
    }
}

/// What the bar and its list show, as JSON.
fn bar(state: &State) -> String {
    let services: Vec<_> = (0..services::count())
        .map(services::get)
        .map(|s| json!({ "name": s.name, "icon": s.icon, "color": s.color, "look": s.look, "id": s.id, "inbox": s.inbox.is_some(), "home": s.home, "category": s.category }))
        .collect();
    json!({ "services": services, "categories": services::CATEGORIES, "order": state.order(), "theme": state.theme, "size": state.size, "sizes": state::SIZES, "autoLock": state.auto_lock, "autoLocks": state::AUTO_LOCK, "options": options::all() }).to_string()
}

fn shell_html(state: &State) -> String {
    // "</" would end the script element early.
    let bar = bar(state).replace("</", "<\\/");
    let languages: Vec<_> = i18n::LANGUAGES.iter().map(|language| [language.tag, language.name, language.continent]).collect();
    include_str!("ui/shell.html")
        .replace("/*BAR*/{}", &bar)
        .replace("/*HEIGHT*/0", &BAR_HEIGHT.to_string())
        .replace("/*TEXTS*/{}", &i18n::section("shell").to_string())
        .replace("/*LANGUAGES*/[]", &json!(languages).to_string())
        .replace("/*MIN*/0", &password::MIN_LENGTH.to_string())
        .replace("/*FRAMED*/false", &(!cfg!(target_os = "linux")).to_string())
        .replace("/*TITLELESS*/false", &cfg!(windows).to_string())
        .replace("/*SOLID*/false", &platform::reduce_transparency().to_string())
        .replace("/*MOD*/", if cfg!(target_os = "macos") { "⌘" } else { "Ctrl+" })
}

fn main() -> ExitCode {
    log::start();
    i18n::set(i18n::from_system(&platform::languages()));
    log::info("app.started", json!({ "version": env!("CARGO_PKG_VERSION"), "os": std::env::consts::OS }));
    let Err(error) = run() else { return ExitCode::SUCCESS };
    log::error("app.start.failed", json!({ "error": error.to_string() }));
    let details = fill("problem.details", &[("path", &log::path().display().to_string())]);
    let hint = if cfg!(windows) { format!("{}\n\n", text("problem.webview2")) } else { String::new() };
    platform::fatal(text("problem.start"), &format!("{error}\n\n{hint}{details}"));
    ExitCode::FAILURE
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let state_path = state_path();
    let (state, state_unread) = match State::load(&state_path) {
        Ok(state) => (state, false),
        Err(error) => {
            log::warn("state.load.failed", json!({ "reason": "read", "error": error.to_string() }));
            (State::default(), true)
        }
    };
    options::load(&state.options);
    // Until the user has chosen, the app follows the system.
    if let Some(language) = state.language.as_deref().and_then(i18n::find) {
        i18n::set(language);
    }
    let window = platform::frame(WindowBuilder::new())
        .with_title("Social Centre")
        .with_inner_size(LogicalSize::new(state.width, state.height))
        .with_min_inner_size(LogicalSize::new(SMALLEST.0, SMALLEST.1))
        .with_maximized(state.maximized)
        .build(&event_loop)?;

    let menu = AppMenu::new(&state.order())?;
    platform::attach_menu(&menu.bar, &window)?;
    platform::set_window_icon(&window);
    let menu_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(Arc::new(move |event: MenuEvent| {
        if let Some(msg) = Msg::parse(event.id.as_ref()) {
            let _ = menu_proxy.send_event(msg);
        }
    })));

    // Cookies and other site data. macOS manages the location itself.
    let web_dir = state::data_dir().join("web");
    if !cfg!(target_os = "macos") {
        state::create_private_dir(&web_dir)?;
    }
    let mut web_context = WebContext::new((!cfg!(target_os = "macos")).then_some(web_dir));

    platform::prepare_ads();
    platform::watch_use();
    let host = platform::Host::new(&window);
    let shell_proxy = proxy.clone();
    let shell = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_html(shell_html(&state))
        .with_accept_first_mouse(true)
        .with_ipc_handler(move |request| {
            let body = request.body();
            let msg = match body.strip_prefix("password:") {
                Some(password) => Some(Msg::Password(Zeroizing::new(password.into()))),
                None => Msg::parse(body),
            };
            if let Some(msg) = msg {
                let _ = shell_proxy.send_event(msg);
            }
        });
    let shell = host.build_shell(&window, shell)?;
    platform::view_created(&shell, None, &proxy);

    let mut app = App {
        shell,
        views: (0..services::count()).map(|_| None).collect(),
        accounts: vec![Account::default(); services::count()],
        dormant: HashSet::new(),
        sleep: Sleep::default(),
        idle: Idle::default(),
        unread_misses: Misses::default(),
        active: state.active_index(),
        vault: None,
        gate: Rc::default(),
        native_unlock: check_native_unlock(),
        save_failed: false,
        quit: false,
        host,
        web_context,
        window,
        menu,
        drawer: 0.0,
        panel: 0.0,
        reading: Reading::default(),
        readers: HashMap::new(),
        desk: Desk::default(),
        reader_crashes: Attempts::default(),
        inbox_due: None,
        desk_due: None,
        scale: 1.0,
        strays: Attempts::default(),
        crashes: Attempts::default(),
        unlocking: false,
        clearing: false,
        next_login: 0,
        saved: state.clone(),
        state,
        state_path,
        state_unread,
        proxy,
    };
    app.layout();

    let mut regular = Instant::now() + SAVE_INTERVAL;
    event_loop.run(move |event, _, control_flow| {
        let now = Instant::now();
        match event {
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) if now >= regular => {
                regular = now + SAVE_INTERVAL;
                app.save();
                (0..app.views.len()).for_each(|index| app.read_unread(index, true));
                app.check_inboxes();
                app.check_accounts();
                app.check_sleepy();
                app.check_idle();
                // In case a page never finishes loading.
                app.load_next();
            }
            Event::UserEvent(msg) => {
                app.handle(msg);
                if app.quit {
                    *control_flow = ControlFlow::Exit;
                }
            }
            Event::WindowEvent { window_id, event, .. } if window_id == app.window.id() => {
                match event {
                    WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                        app.sync_scale();
                        app.layout();
                        app.sync_size();
                    }
                    WindowEvent::ThemeChanged(theme) => {
                        app.views.iter().flatten().for_each(|view| platform::darken(view, theme == Theme::Dark));
                    }
                    WindowEvent::CloseRequested => *control_flow = ControlFlow::Exit,
                    _ => {}
                }
            }
            Event::LoopDestroyed => {
                app.save();
                // A run without this entry has crashed or was killed.
                log::info("app.stopped", json!({}));
            }
            _ => {}
        }
        if *control_flow != ControlFlow::Exit {
            app.look(now);
            *control_flow = ControlFlow::WaitUntil(app.next_look().map_or(regular, |look| look.min(regular)));
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_password_is_only_for_a_first_start() {
        assert_eq!(lock_mode(false, false, false, false), "create");
        assert_eq!(lock_mode(false, false, false, true), "unavailable");
        for native_before in [false, true] {
            assert_eq!(lock_mode(false, false, true, native_before), "native");
            for native in [false, true] {
                assert_eq!(lock_mode(false, true, native, native_before), "password");
                for has_password in [false, true] {
                    assert_eq!(lock_mode(true, has_password, native, native_before), "resetting");
                }
            }
        }
    }

    #[test]
    fn the_shell_is_never_too_large_for_its_window() {
        assert_eq!(scale_for(100, 1440.0, 920.0), 1.0);
        assert_eq!(scale_for(150, 1440.0, 920.0), 1.5);
        assert_eq!(scale_for(150, 800.0, 920.0), 1.25);
        for &size in state::SIZES {
            assert_eq!(scale_for(size, 640.0, 480.0), f64::from(size.min(100)) / 100.0);
            // Systems may give a little less than the least.
            assert_eq!(scale_for(size, 600.0, 400.0), f64::from(size.min(100)) / 100.0);
        }
    }

    #[test]
    fn a_reset_keeps_the_password_until_the_data_is_gone() {
        let kept = after_clearing(Err("busy".to_owned().into()), || panic!("deleted too early"));
        assert_eq!(kept, Err(("clear_data", "busy".to_owned().into())));
        assert_eq!(after_clearing(Ok(()), || Err("denied".into())), Err(("remove_vault", "denied".to_owned().into())));
        assert_eq!(after_clearing(Ok(()), || Ok(())), Ok(()));
    }

    #[test]
    fn a_service_that_failed_does_not_hold_up_the_others() {
        let mut accounts = vec![Account::default(); 4];
        let mut failed = HashSet::new();
        let next = |open: &[usize], accounts: &[Account], failed: &HashSet<usize>| {
            next_to_open(&[2, 0, 3], |index| open.contains(&index), accounts, failed)
        };
        assert_eq!(next(&[2], &accounts, &failed), Some(0));
        failed.insert(0);
        assert_eq!(next(&[2], &accounts, &failed), Some(3));
        accounts[3].note(true);
        accounts[3].note(true);
        assert_eq!(next(&[2], &accounts, &failed), None);
        failed.clear();
        assert_eq!(next(&[2], &accounts, &failed), Some(0));
    }

}
