// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ads;
mod i18n;
mod log;
mod menu;
mod password;
mod platform;
mod services;
mod state;
mod vault;
mod video;

use i18n::{Language, Problem, fill, text};
use menu::AppMenu;
use muda::MenuEvent;
use password::PasswordVault;
use serde_json::json;
use services::{NewWindow, unread_from_title};
use state::{State, THEMES};
use std::{
    cell::{Cell, RefCell},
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
use wry::{NewWindowResponse, PageLoadEvent, PermissionResponse, WebContext, WebView, WebViewBuilder};
use zeroize::Zeroizing;

#[cfg(not(windows))]
const BAR_HEIGHT: f64 = 76.0;
/// The bar is as high there, but has less space around it.
#[cfg(windows)]
const BAR_HEIGHT: f64 = 68.0;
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

// No `Debug`: some messages carry the master password.
pub enum Msg {
    ShellReady,
    /// A service, by its index in `services`. Joins the bar if it is not there yet.
    Select(usize),
    /// A service, by the position of its icon.
    Slot(usize),
    /// The services on the bar, after icons were moved, added or removed.
    Order(Vec<usize>),
    AddSite(String),
    Theme(&'static str),
    Language(&'static Language),
    /// Show the list of apps, unless ⌘A is needed to select text.
    List,
    ListUnlessEditing(bool),
    SelectAll,
    /// The list below the bar now takes this much height.
    Drawer(f64),
    /// The view of this service is covered by another one.
    Covered(usize),
    Unlock,
    Password(Zeroizing<String>),
    UnlockFinished(Result<Vault, Problem>),
    AskReset,
    Reset,
    /// The sites' data is gone, or could not be deleted.
    DataCleared(Result<(), Problem>),
    Lock,
    Reload,
    Back,
    Forward,
    Home,
    Title(usize, String),
    Unread(usize, String),
    /// What keeps the page of this service from being closed for now, if anything.
    MaySleep(usize, Option<&'static str>),
    /// A window for signing in, for example, was opened by this service and depends on it.
    PopupOpened(usize),
    Downloading(usize),
    /// A file was saved, or not. Has only the host of its address.
    Downloaded(usize, Option<String>, bool),
    /// A link to a file led to a page with an error, so no download has begun.
    DownloadExpired(usize, Option<String>),
    /// The regular look at the page found no place to read the count from.
    UnreadMissing(usize),
    /// Whether the page of this service says that nobody is signed in.
    SignedOut(usize, bool),
    Loaded(usize),
    /// The page of this service went somewhere outside it.
    Strayed(usize, Option<String>),
    Download(usize, String),
    #[cfg_attr(windows, allow(dead_code))]
    Crashed(usize),
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    PopupClosed,
    Quit,
    Minimize,
    /// Or back to the size from before.
    Maximize,
    /// The user pulls the top edge of the window.
    Stretch,
    FillLogin,
    FillNextLogin,
    LoginFilled(bool),
    /// Show the menu of accounts, where there is no menu bar.
    #[cfg(windows)]
    Accounts,
    PickImport,
    Import(PathBuf),
    DeleteImportFile(PathBuf),
    AskForgetLogins,
    ForgetLogins,
}

impl Msg {
    /// Commands shared by the top bar and the menu.
    pub fn parse(command: &str) -> Option<Self> {
        Some(match command {
            "ready" => Msg::ShellReady,
            "unlock" => Msg::Unlock,
            "reset" => Msg::AskReset,
            "quit" => Msg::Quit,
            "minimize" => Msg::Minimize,
            "maximize" => Msg::Maximize,
            "stretch" => Msg::Stretch,
            "lock" => Msg::Lock,
            "reload" => Msg::Reload,
            "back" => Msg::Back,
            "forward" => Msg::Forward,
            "home" => Msg::Home,
            "list" => Msg::List,
            "select-all" => Msg::SelectAll,
            "fill" => Msg::FillLogin,
            "switch-login" => Msg::FillNextLogin,
            #[cfg(windows)]
            "accounts" => Msg::Accounts,
            "import" => Msg::PickImport,
            "forget" => Msg::AskForgetLogins,
            _ => {
                let (name, value) = command.split_once(':')?;
                let index = || value.parse().ok().filter(|&index| index < services::count());
                match name {
                    "select" => Msg::Select(index()?),
                    "slot" => Msg::Slot(value.parse().ok()?),
                    "site" => Msg::AddSite(value.into()),
                    "theme" => Msg::Theme(THEMES.iter().find(|&&theme| theme == value)?),
                    "language" => Msg::Language(i18n::find(value)?),
                    "drawer" => Msg::Drawer(value.parse().ok().filter(|h| (0.0..=600.0).contains(h))?),
                    "order" => {
                        let order: Vec<usize> =
                            value.split(',').map(str::parse).collect::<Result<_, _>>().ok()?;
                        let unique = |(at, index)| !order[..at].contains(index);
                        let valid = order.iter().all(|&index| index < services::count())
                            && order.iter().enumerate().all(unique);
                        valid.then_some(Msg::Order(order))?
                    }
                    _ => return None,
                }
            }
        })
    }
}

/// What the page of a service has said about being signed in, one answer after another.
/// A single one is not enough: pages may show a sign-in button for a moment while loading.
#[derive(Clone, Copy, Default)]
struct Account {
    signed_out: bool,
    answers: u8,
}

impl Account {
    fn note(&mut self, signed_out: bool) {
        if self.signed_out != signed_out {
            *self = Self { signed_out, answers: 0 };
        }
        self.answers = self.answers.saturating_add(1);
    }

    fn is_signed_out(self) -> bool {
        self.signed_out && self.answers >= 2
    }

    /// Asking a hidden page again would be a waste. Sign-in forms may take a while to appear.
    fn is_signed_in(self) -> bool {
        !self.signed_out && self.answers >= 6
    }
}

/// When services were last brought back, to notice when that does not help.
#[derive(Default)]
struct Attempts(Vec<(usize, Instant)>);

impl Attempts {
    const MAX: usize = 3;
    const RECENT: Duration = Duration::from_secs(30);

    /// The number of the next attempt, or `None` after too many.
    fn next(&mut self, index: usize, now: Instant) -> Option<usize> {
        self.0.retain(|(_, when)| now.duration_since(*when) < Self::RECENT);
        let made = self.0.iter().filter(|(other, _)| *other == index).count();
        (made < Self::MAX).then(|| {
            self.0.push((index, now));
            made + 1
        })
    }

    fn forget(&mut self, index: usize) {
        self.0.retain(|(other, _)| *other != index);
    }
}

/// How many times in a row each count could not be read. For a moment that is normal, as pages
/// take a while to load. For longer it means that the site has changed.
#[derive(Default)]
struct Misses(HashMap<usize, u32>);

impl Misses {
    /// A minute, as the counts are read every `SAVE_INTERVAL`.
    const MAX: u32 = 12;

    /// Whether this miss is the one after which the last count is out of date.
    fn note(&mut self, index: usize) -> bool {
        let misses = self.0.entry(index).or_default();
        *misses = misses.saturating_add(1);
        *misses == Self::MAX
    }

    /// Starts again. Tells whether the count had been given up on.
    fn forget(&mut self, index: usize) -> bool {
        self.0.remove(&index).is_some_and(|misses| misses >= Self::MAX)
    }
}

/// When to close services that nobody looks at.
#[derive(Default)]
struct Sleep {
    /// When each may be asked.
    due: HashMap<usize, Instant>,
    /// Why each stayed awake when it was last due.
    refused: HashMap<usize, &'static str>,
    /// How many files each is downloading.
    downloads: HashMap<usize, usize>,
    /// When each last opened a window, for signing in perhaps.
    windows: HashMap<usize, Instant>,
    /// When the user last looked at each and went elsewhere.
    left: HashMap<usize, Instant>,
}

impl Sleep {
    const AFTER: Duration = Duration::from_secs(10 * 60);
    /// For a page that has something to lose.
    const AGAIN: Duration = Duration::from_secs(60);
    /// For a page that nobody is signed in to, so that going back to it at once does not load it again.
    const LINGER: Duration = Duration::from_secs(2 * 60);
    /// All that `may-sleep.js` answers. Anything else came from the page and must not reach the log.
    const REASONS: [&str; 7] = ["loading", "media", "text", "file", "frame", "window", "objects"];

    /// The answer of `may-sleep.js`: why the page has to stay, if it has to.
    fn reason(answer: &str) -> Option<&'static str> {
        match serde_json::from_str::<String>(answer) {
            Ok(word) if word.is_empty() => None,
            Ok(word) => Some(Self::REASONS.into_iter().find(|&reason| reason == word).unwrap_or("unknown")),
            Err(_) => Some("unknown"),
        }
    }

    /// The user has just looked at it, or it has just been opened.
    fn start(&mut self, index: usize, now: Instant) {
        self.due.insert(index, now + Self::AFTER);
        self.refused.remove(&index);
    }

    /// The user goes to another service.
    fn leave(&mut self, index: usize, now: Instant) {
        self.start(index, now);
        self.left.insert(index, now);
    }

    /// Whether the user may still come back at any moment.
    fn lingers(&self, index: usize, now: Instant) -> bool {
        self.left.get(&index).is_some_and(|&when| now < when + Self::LINGER)
    }

    /// Asks again later. Returns whether the reason is new and so worth a line in the log.
    fn refuse(&mut self, index: usize, reason: &'static str, now: Instant) -> bool {
        self.due.insert(index, now + Self::AGAIN);
        self.refused.insert(index, reason) != Some(reason)
    }

    /// Whether the user has not looked at this service for long enough. Chats stay awake to receive messages.
    fn is_due(&self, index: usize, active: usize, keep_alive: bool, now: Instant) -> bool {
        index != active && !keep_alive && self.due.get(&index).is_some_and(|&when| now >= when)
    }

    fn window_opened(&mut self, index: usize, now: Instant) {
        self.start(index, now);
        self.windows.insert(index, now);
    }

    /// Whether closing the page would break off a download or, perhaps, signing in. Not every window can be
    /// followed until it closes: frames of other sites, such as Google's button, open their own.
    fn is_busy(&self, index: usize, now: Instant) -> bool {
        self.is_downloading(index) || self.windows.get(&index).is_some_and(|&when| now < when + Self::AFTER)
    }

    fn is_downloading(&self, index: usize) -> bool {
        self.downloads.contains_key(&index)
    }

    fn download_started(&mut self, index: usize) {
        *self.downloads.entry(index).or_default() += 1;
    }

    fn download_ended(&mut self, index: usize) {
        if let Some(count) = self.downloads.get_mut(&index) {
            *count -= 1;
            if *count == 0 {
                self.downloads.remove(&index);
            }
        }
    }

    fn forget(&mut self, index: usize) {
        self.due.remove(&index);
        self.refused.remove(&index);
        self.downloads.remove(&index);
        self.windows.remove(&index);
        self.left.remove(&index);
    }
}

/// Keeps pages from opening windows over the lock screen. They go on running under it, and may ask for
/// a window without a click.
#[derive(Default)]
struct Gate {
    unlocked: Cell<bool>,
    /// The services that were refused a window since the app was locked.
    refused: RefCell<HashSet<usize>>,
}

impl Gate {
    fn set_unlocked(&self, unlocked: bool) {
        self.unlocked.set(unlocked);
        self.refused.borrow_mut().clear();
    }

    /// What the service at `index` gets when it is allowed `wanted`.
    fn check(&self, index: usize, wanted: NewWindow) -> NewWindow {
        if self.unlocked.get() || wanted != NewWindow::Popup {
            return wanted;
        }
        // Once is enough: a page may try again and again.
        if self.refused.borrow_mut().insert(index) {
            log::info("popup.blocked", json!({ "service": services::get(index).id, "reason": "locked" }));
        }
        NewWindow::Block
    }
}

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
    unread_misses: Misses,
    host: platform::Host,
    web_context: WebContext,
    window: Window,
    menu: AppMenu,
    /// Height of the open list below the bar, or zero.
    drawer: f64,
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
            // Also for the lock screen, which is what a new user sees first.
            Msg::Language(language) => self.set_language(language),
            // Everything below acts on unlocked content only.
            _ if self.locked() => {}
            Msg::AskReset | Msg::Reset => {}
            Msg::Select(index) => self.activate(index),
            Msg::Slot(slot) => {
                if let Some(&index) = self.state.order().get(slot) {
                    self.select(index);
                }
            }
            Msg::Order(order) => self.set_order(&order),
            Msg::AddSite(address) => match services::add_custom(&address) {
                Some(index) => self.activate(index),
                None => self.notify(text("dialog.not_address"), text("dialog.not_address_text")),
            },
            Msg::Theme(theme) => {
                self.state.theme = theme.into();
                self.save();
            }
            Msg::List => match &self.views[self.active] {
                Some(view) if self.drawer == 0.0 => {
                    let proxy = self.proxy.clone();
                    report(view.evaluate_script_with_callback(IS_EDITING, move |editing| {
                        let _ = proxy.send_event(Msg::ListUnlessEditing(editing == "true"));
                    }));
                }
                _ => self.run_shell("toggleList()"),
            },
            Msg::ListUnlessEditing(true) => platform::select_all(self.focused_view()),
            Msg::ListUnlessEditing(false) => self.run_shell("toggleList()"),
            Msg::Drawer(height) => {
                self.drawer = height;
                if !platform::slide(self.views.iter().flatten(), height) {
                    self.layout();
                }
                if height > 0.0 {
                    report(self.shell.focus());
                } else {
                    self.with_active(|v| v.focus());
                }
            }
            Msg::Loaded(index) => {
                // Its scripts still have the language in which it was opened.
                self.translate(index);
                self.load_next();
            }
            Msg::Lock => self.lock(),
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

    fn lock(&mut self) {
        self.save();
        self.vault = None;
        self.gate.set_unlocked(false);
        self.drawer = 0.0;
        platform::close_popups(&self.window, &self.shell);
        for index in 0..self.views.len() {
            self.hide(index);
        }
        self.layout();
        self.sync_shell("");
        report(self.shell.focus());
        log::info("app.locked", json!({}));
    }

    /// Where ⌘A should select text.
    fn focused_view(&self) -> &WebView {
        match &self.views[self.active] {
            Some(view) if !self.locked() && self.drawer == 0.0 => view,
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
            let old = self.views[previous].as_ref().filter(|_| index != previous);
            let proxy = self.proxy.clone();
            platform::show_instead(old, view, move || {
                let _ = proxy.send_event(Msg::Covered(previous));
            });
            report(view.focus());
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
        self.views[index].is_some() && self.sleep.is_due(index, self.active, keep_alive, Instant::now())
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
        let open = |index: usize| self.views[index].is_some();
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
        // No IPC handler here: web pages get no way to talk to the app.
        let builder = WebViewBuilder::new_with_web_context(&mut self.web_context)
            .with_back_forward_navigation_gestures(true)
            .with_accept_first_mouse(true)
            .with_visible(visible)
            .with_focused(visible)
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
        let builder = if visible && !service.is_covered() {
            // The user is waiting for it.
            let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
            let script = LOADING
                .replace("/*OPENED*/0", &now.to_string())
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
            builder.with_initialization_script_for_main_only(ads::page_script(), true)
        } else {
            builder
        };
        // In every service, as people post videos everywhere. It does nothing outside YouTube's own pages and frames.
        let builder = builder.with_initialization_script_for_main_only(ads::YOUTUBE_SCRIPT, false);
        let builder = platform::configure(builder, index, service, &self.proxy);
        let view = self.host.build_content(&self.window, builder)?;
        platform::view_created(&view, Some(index), &self.proxy);
        platform::darken(&view, self.window.theme() == Theme::Dark);
        // Only now: on Windows, requests can be blocked only by what was there before the page.
        view.load_url(self.state.url_for(index))?;
        Ok(view)
    }

    fn layout(&self) {
        let views = self.views.iter().flatten();
        report(self.host.layout(&self.window, &self.shell, views, self.locked(), self.drawer));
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

fn report<T>(result: wry::Result<T>) {
    if let Err(error) = result {
        log::warn("webview.call.failed", json!({ "error": error.to_string() }));
    }
}

/// What the bar and its list show, as JSON.
fn bar(state: &State) -> String {
    let services: Vec<_> = (0..services::count())
        .map(services::get)
        .map(|s| json!({ "name": s.name, "icon": s.icon, "color": s.color, "home": s.home, "category": s.category }))
        .collect();
    json!({ "services": services, "categories": services::CATEGORIES, "order": state.order(), "theme": state.theme }).to_string()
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
    // Until the user has chosen, the app follows the system.
    if let Some(language) = state.language.as_deref().and_then(i18n::find) {
        i18n::set(language);
    }
    let window = platform::frame(WindowBuilder::new())
        .with_title("Social Centre")
        .with_inner_size(LogicalSize::new(state.width, state.height))
        .with_min_inner_size(LogicalSize::new(640.0, 480.0))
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

    event_loop.run(move |event, _, control_flow| {
        match event {
            Event::NewEvents(StartCause::Init) => {
                *control_flow = ControlFlow::WaitUntil(Instant::now() + SAVE_INTERVAL);
            }
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                app.save();
                (0..app.views.len()).for_each(|index| app.read_unread(index, true));
                app.check_accounts();
                app.check_sleepy();
                // In case a page never finishes loading.
                app.load_next();
                *control_flow = ControlFlow::WaitUntil(Instant::now() + SAVE_INTERVAL);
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

    #[test]
    fn a_service_sleeps_after_ten_minutes_out_of_sight() {
        let mut sleep = Sleep::default();
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        let is_due = |sleep: &Sleep, index, seconds| sleep.is_due(index, 0, false, after(seconds));
        // Never opened.
        assert!(!is_due(&sleep, 1, 9999));
        sleep.start(1, start);
        assert!(!is_due(&sleep, 1, 599));
        assert!(is_due(&sleep, 1, 600));
        assert!(!is_due(&sleep, 2, 600));
        // The one that the user looks at, and a chat.
        assert!(!sleep.is_due(1, 1, false, after(600)));
        assert!(!sleep.is_due(1, 0, true, after(600)));
        // It had something to lose.
        sleep.refuse(1, "text", after(600));
        assert!(!is_due(&sleep, 1, 659));
        assert!(is_due(&sleep, 1, 660));
        // Looked at in the meantime.
        sleep.start(1, after(660));
        assert!(!is_due(&sleep, 1, 1259));
    }

    #[test]
    fn a_reason_to_stay_awake_is_logged_once() {
        let (mut sleep, now) = (Sleep::default(), Instant::now());
        let logged = (0..10).filter(|_| sleep.refuse(1, "text", now)).count();
        assert_eq!(logged, 1);
        assert!(sleep.refuse(1, "media", now));
        assert!(sleep.refuse(2, "media", now));
        // Opened or looked at again.
        sleep.start(1, now);
        assert!(sleep.refuse(1, "media", now));
    }

    #[test]
    fn a_page_sleeps_only_if_it_plainly_agrees() {
        assert_eq!(Sleep::reason("\"\""), None);
        assert_eq!(Sleep::reason("\"text\""), Some("text"));
        for answer in ["", "null", "true", "{}", "\"anything a page made up\""] {
            assert_eq!(Sleep::reason(answer), Some("unknown"), "{answer}");
        }
        for reason in Sleep::REASONS {
            assert!(MAY_SLEEP.contains(&format!("'{reason}'")) || KEEPS_AWAKE.contains(&format!("'{reason}'")), "{reason}");
        }
    }

    #[test]
    fn a_download_or_a_new_window_keeps_a_guest_page_open() {
        let (mut sleep, now) = (Sleep::default(), Instant::now());
        assert!(!sleep.is_busy(1, now));
        sleep.download_started(1);
        assert!(sleep.is_busy(1, now));
        sleep.download_ended(1);
        assert!(!sleep.is_busy(1, now));

        sleep.window_opened(1, now);
        assert!(sleep.is_busy(1, now + Duration::from_secs(599)));
        assert!(!sleep.is_busy(1, now + Duration::from_secs(600)));
        assert!(!sleep.is_busy(2, now));
        // Looking at the page does not end what goes on in the window.
        sleep.start(1, now);
        assert!(sleep.is_busy(1, now));
        sleep.forget(1);
        assert!(!sleep.is_busy(1, now));
    }

    #[test]
    fn downloads_are_counted() {
        let mut sleep = Sleep::default();
        // It began before the data was cleared, for example.
        sleep.download_ended(1);
        assert!(!sleep.is_downloading(1));
        sleep.download_started(1);
        sleep.download_started(1);
        sleep.download_ended(1);
        assert!(sleep.is_downloading(1));
        assert!(!sleep.is_downloading(2));
        sleep.download_ended(1);
        assert!(!sleep.is_downloading(1));
        sleep.download_started(1);
        sleep.forget(1);
        assert!(!sleep.is_downloading(1));
    }

    /// Going back and forth between two services must not load them again each time.
    #[test]
    fn a_page_lingers_after_the_user_has_left() {
        let (mut sleep, now) = (Sleep::default(), Instant::now());
        sleep.start(1, now);
        assert!(!sleep.lingers(1, now), "only opened in the background");
        sleep.leave(1, now);
        assert!(sleep.lingers(1, now + Duration::from_secs(119)));
        assert!(!sleep.lingers(1, now + Duration::from_secs(120)));
        assert!(!sleep.lingers(2, now));
        sleep.forget(1);
        assert!(!sleep.lingers(1, now));
    }

    #[test]
    fn an_unread_count_is_given_up_once_after_a_minute() {
        assert_eq!(SAVE_INTERVAL * Misses::MAX, Duration::from_secs(60));
        let mut misses = Misses::default();
        // A page that takes a while to load.
        assert!((0..11).all(|_| !misses.note(1)));
        assert!(!misses.forget(1));
        assert!((0..11).all(|_| !misses.note(1)));
        assert!(!misses.note(2));
        assert!(misses.note(1));
        assert!((0..50).all(|_| !misses.note(1)));
        assert!(misses.forget(1));
        assert!(!misses.forget(1));
        assert!((0..11).all(|_| !misses.note(1)));
        assert!(misses.note(1));
    }

    #[test]
    fn gives_up_after_three_attempts_in_a_row() {
        let mut attempts = Attempts::default();
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        assert_eq!(attempts.next(1, start), Some(1));
        assert_eq!(attempts.next(1, after(10)), Some(2));
        assert_eq!(attempts.next(1, after(20)), Some(3));
        assert_eq!(attempts.next(1, after(29)), None);
        // Others have their own count.
        assert_eq!(attempts.next(2, after(29)), Some(1));
        // The first attempt no longer counts, and neither did the refused one.
        assert_eq!(attempts.next(1, after(30)), Some(3));
        assert_eq!(attempts.next(1, after(31)), None);
        attempts.forget(1);
        assert_eq!(attempts.next(1, after(31)), Some(1));
        assert_eq!(attempts.next(2, after(31)), Some(2));
    }

    #[test]
    fn one_answer_does_not_tell_who_is_signed_in() {
        let mut account = Account::default();
        assert!(!account.is_signed_out() && !account.is_signed_in());
        account.note(true);
        assert!(!account.is_signed_out());
        account.note(false);
        account.note(true);
        assert!(!account.is_signed_out());
        account.note(true);
        assert!(account.is_signed_out());
        (0..5).for_each(|_| account.note(false));
        assert!(!account.is_signed_out() && !account.is_signed_in());
        account.note(false);
        assert!(account.is_signed_in());
    }

    #[test]
    fn no_window_opens_over_the_lock_screen() {
        let gate = Gate::default();
        // Locked from the start.
        assert_eq!(gate.check(1, NewWindow::Popup), NewWindow::Block);
        gate.set_unlocked(true);
        assert_eq!(gate.check(1, NewWindow::Popup), NewWindow::Popup);
        assert_eq!(gate.check(1, NewWindow::Block), NewWindow::Block);
        gate.set_unlocked(false);
        assert!(gate.refused.borrow().is_empty());
        for _ in 0..2 {
            assert_eq!(gate.check(1, NewWindow::Popup), NewWindow::Block);
        }
        assert_eq!(gate.refused.borrow().len(), 1);
        // A file shows no window.
        let file = || NewWindow::Download("https://cdn.fbsbx.com/a".into());
        assert_eq!(gate.check(1, file()), file());
    }

    #[test]
    fn parses_commands_from_the_bar() {
        assert!(matches!(Msg::parse("order:9,0,1"), Some(Msg::Order(o)) if o == [9, 0, 1]));
        for bad in ["order:", "order:0,0", "order:0,99999", "order:a", "select:99999", "theme:cheese", "language:xx",
                    "drawer:-1", "drawer:NaN", "drawer:9999", "nonsense"] {
            assert!(Msg::parse(bad).is_none(), "{bad}");
        }
        assert!(matches!(Msg::parse("slot:4"), Some(Msg::Slot(4))));
        assert!(matches!(Msg::parse("theme:waves"), Some(Msg::Theme("waves"))));
        assert!(matches!(Msg::parse("language:zh-Hans"), Some(Msg::Language(l)) if l.tag == "zh-Hans"));
        assert!(matches!(Msg::parse("drawer:300"), Some(Msg::Drawer(300.0))));
        assert!(matches!(Msg::parse("site:https://a.pl/b:c"), Some(Msg::AddSite(a)) if a == "https://a.pl/b:c"));
    }
}
