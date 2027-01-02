//! Linux: WebKitGTK. There is no unlock prompt that works on every desktop, so the
//! app always uses its own master password here.
mod ads;

use super::{Page, Room, Secret, SecretResult};
use crate::{Msg, ads::{hosts, rules}, i18n::{Problem, text}, log, services::{self, Service}, state};
use gtk::{gdk, prelude::*};
use muda::Menu;
use serde_json::json;
use std::{cell::Cell, path::PathBuf, rc::Rc, sync::OnceLock, time::{Duration, Instant}};
use tao::{event_loop::EventLoopProxy, platform::unix::WindowExtUnix, window::{Window, WindowBuilder}};
use webkit2gtk::{DownloadExt, HardwareAccelerationPolicy, LoadEvent, SettingsExt, URIRequestExt, WebContextExt, WebViewExt};
use wry::{
    NewWindowFeatures, NewWindowResponse, Result, WebView, WebViewBuilder, WebViewBuilderExtUnix,
    WebViewExtUnix,
};

/// Lets GTK do the layout. Positioning child windows by hand only works on X11.
pub struct Host {
    /// Fills the window.
    shell: gtk::Box,
    /// Lies on the shell, and leaves free by its margins what the bar and the things that open from it need.
    content: gtk::Box,
}

impl Host {
    pub fn new(window: &Window) -> Self {
        let row = || gtk::Box::new(gtk::Orientation::Horizontal, 0);
        let host = Self { shell: row(), content: row() };
        // The margins at the sides do not turn around with the language of the desktop.
        host.content.set_direction(gtk::TextDirection::Ltr);
        let layers = gtk::Overlay::new();
        layers.add(&host.shell);
        layers.add_overlay(&host.content);
        let root = window.default_vbox().expect("tao creates a default box");
        root.pack_start(&layers, true, true, 0);
        layers.show();
        host.shell.show();
        host
    }

    pub fn build_shell(&self, _window: &Window, builder: WebViewBuilder) -> Result<WebView> {
        builder.build_gtk(&self.shell)
    }

    pub fn build_content(&self, _window: &Window, builder: WebViewBuilder, _room: Room) -> Result<WebView> {
        builder.build_gtk(&self.content)
    }

    pub fn layout<'a>(
        &self,
        _window: &Window,
        _shell: &WebView,
        _views: impl Iterator<Item = &'a WebView>,
        locked: bool,
        room: Room,
    ) -> Result<()> {
        self.content.set_margin_top((room.bar + room.drawer) as i32);
        self.content.set_margin_start((-room.panel).max(0.0) as i32);
        self.content.set_margin_end(room.panel.max(0.0) as i32);
        self.content.set_visible(!locked);
        Ok(())
    }
}

/// Those that the user prefers, first one first; from the same variables that GTK reads.
pub fn languages() -> Vec<String> {
    languages_in(|name| std::env::var(name).ok().filter(|value| !value.is_empty()))
}

fn languages_in(read: impl Fn(&str) -> Option<String>) -> Vec<String> {
    let locale = ["LC_ALL", "LC_MESSAGES", "LANG"].into_iter().find_map(&read).unwrap_or_default();
    // Without a locale, a list of languages does not count either.
    if ["", "C", "POSIX"].contains(&locale.split('.').next().unwrap_or_default()) {
        return Vec::new();
    }
    let list = read("LANGUAGE").unwrap_or_default();
    list.split(':').map(str::to_owned).chain([locale]).collect()
}

/// The system's own parts follow the system.
pub fn use_language(_tag: &str) {}

pub fn native_unlock_available() -> std::result::Result<(), String> {
    Err("NotSupported".into())
}

pub fn verify_user(_window: &Window, done: impl Fn(std::result::Result<(), Problem>) + Send + 'static) {
    done(Err(Problem::new("problem.password_only")));
}

pub fn load_secret(_secret: Secret) -> SecretResult<Option<Vec<u8>>> {
    Err(Problem::new("problem.password_only").into())
}

pub fn store_secret(_secret: Secret, _bytes: &[u8]) -> SecretResult<()> {
    Err(Problem::new("problem.password_only").into())
}

/// Opens a file with the app that the user has chosen for its kind.
pub fn open_file(path: &std::path::Path) -> std::io::Result<()> {
    std::process::Command::new("xdg-open").arg(path).spawn().map(drop)
}

pub fn attach_menu(menu: &Menu, window: &Window) -> muda::Result<()> {
    menu.init_for_gtk_window(window.gtk_window(), window.default_vbox())
}

/// The icon theme finds the file that the package installs.
pub fn set_window_icon(_window: &Window) {
    gtk::Window::set_default_icon_name("social-centre");
}

/// The desktop draws the title bar.
pub fn frame(builder: WindowBuilder) -> WindowBuilder {
    builder
}

/// The views share one row, so the old one has to go first.
pub fn show_instead(old: Option<&WebView>, new: &WebView, covered: impl Fn() + 'static) {
    if let Some(old) = old {
        crate::report(old.set_visible(false));
    }
    crate::report(new.set_visible(true));
    covered();
}

pub fn forget_strangers(_shell: &WebView, _sites: Vec<String>) {}

/// Deletes the data of all sites.
pub fn clear_data(shell: &WebView, done: impl Fn(std::result::Result<(), Problem>) + Send + 'static) {
    use webkit2gtk::{WebContextExt, WebsiteDataManagerExtManual};
    let Some(manager) = shell.webview().context().and_then(|context| context.website_data_manager())
    else {
        return done(Err("WebsiteDataManager".to_owned().into()));
    };
    manager.clear(
        webkit2gtk::WebsiteDataTypes::ALL,
        gtk::glib::TimeSpan::from_seconds(0),
        None::<&gtk::gio::Cancellable>,
        move |result| done(result.map_err(|error| error.to_string().into())),
    );
}

/// What a window opened by a page does with a key: locking and quitting must work from everywhere.
fn shortcut(state: gdk::ModifierType, key: gdk::keys::Key) -> Option<Msg> {
    use gdk::ModifierType as Held;
    if state & (Held::CONTROL_MASK | Held::SHIFT_MASK | Held::MOD1_MASK) != Held::CONTROL_MASK {
        return None;
    }
    match key.to_unicode()?.to_ascii_lowercase() {
        'l' => Some(Msg::Lock),
        'q' => Some(Msg::Quit),
        _ => None,
    }
}

thread_local! {
    static USED: Cell<Instant> = Cell::new(Instant::now());
}

/// Notes when the app was last used. There is no way to ask every desktop how long the whole computer has not been, so
/// here only what happens in the windows of the app counts.
pub fn watch_use() {
    gdk::Event::set_handler(Some(|event: &mut gdk::Event| {
        use gdk::EventType as Type;
        if matches!(event.event_type(), Type::KeyPress | Type::ButtonPress | Type::MotionNotify | Type::Scroll | Type::TouchBegin) {
            USED.set(Instant::now());
        }
        gtk::main_do_event(event);
    }));
}

pub fn unused_for() -> Option<Duration> {
    Some(USED.get().elapsed())
}

/// Where the system does not name a folder for downloads, files would end up in the one that the app was started from.
fn use_download_folder() {
    if dirs::download_dir().is_some() {
        return;
    }
    let Some(folder) = dirs::home_dir().map(|home| home.join("Downloads")) else { return };
    if let Err(error) = std::fs::create_dir_all(&folder).and_then(|()| std::env::set_current_dir(&folder)) {
        log::warn("downloads.folder.failed", json!({ "error": error.to_string() }));
    }
}

/// Nothing to animate here; the layout makes room for what opens.
pub fn slide<'a>(_views: impl Iterator<Item = &'a WebView>, _room: Room) -> bool {
    false
}

/// WebKit cannot darken pages by itself.
pub fn darken(_view: &WebView, _on: bool) {}

/// How many bytes of memory this computer has.
pub fn memory() -> Option<u64> {
    // "MemTotal:       16303428 kB"
    let info = std::fs::read_to_string("/proc/meminfo").ok()?;
    let total = info.lines().find_map(|line| line.strip_prefix("MemTotal:"))?;
    total.trim().strip_suffix(" kB")?.parse::<u64>().ok().map(|kib| kib * 1024)
}

/// WebKitGTK has no such switch for one page; see `view_created` for what it saves.
pub fn save_memory(_view: &WebView, _hidden: bool) {}

/// WebKitGTK does not report such a setting. But without a graphics chip it cannot blur what lies behind glass.
pub fn reduce_transparency() -> bool {
    !has_graphics()
}

pub fn select_all(view: &WebView) {
    view.webview().execute_editing_command("SelectAll");
}

pub fn configure<'a>(
    builder: WebViewBuilder<'a>,
    _page: Page,
    _service: &Service,
    _proxy: &EventLoopProxy<Msg>,
) -> WebViewBuilder<'a> {
    builder
}

/// Whether there is a graphics chip to draw with. Without one the engine imitates it, which takes about four times the
/// memory of drawing plainly, and more work.
fn has_graphics() -> bool {
    static FOUND: OnceLock<bool> = OnceLock::new();
    *FOUND.get_or_init(|| {
        let is_chip = |entry: std::fs::DirEntry| entry.file_name().to_string_lossy().starts_with("renderD");
        let found = std::fs::read_dir("/dev/dri").is_ok_and(|entries| entries.flatten().any(is_chip));
        log::info("graphics.chosen", json!({ "accelerated": found }));
        found
    })
}

pub fn view_created(view: &WebView, page: Option<Page>, proxy: &EventLoopProxy<Msg>) {
    let view = view.webview();
    if !has_graphics() && let Some(settings) = WebViewExt::settings(&view) {
        settings.set_hardware_acceleration_policy(HardwareAccelerationPolicy::Never);
    }
    let Some(page) = page else { return };
    let crashed = proxy.clone();
    view.connect_web_process_terminated(move |_, _| {
        let _ = crashed.send_event(page.crashed());
    });
    let Page::Service(index) = page else { return };
    if let Some(settings) = WebViewExt::settings(&view) {
        // Whole pages kept for going back. These services change their pages by themselves, so it would hardly be used.
        settings.set_enable_page_cache(false);
        settings.set_enable_offline_web_application_cache(false);
    }
    if services::get(index).refuses_ad_requests()
        && let Some(page) = view.user_content_manager()
    {
        ads::attach(page);
    }
    // All pages share one context, so the handler of wry would report every file once for each
    // open service.
    let Some(context) = view.context() else { return };
    let (view, proxy) = (view.downgrade(), proxy.clone());
    context.connect_download_started(move |_, download| {
        if download.web_view().is_none_or(|from| view.upgrade() != Some(from)) {
            return;
        }
        let _ = proxy.send_event(Msg::Downloading(index));
        let failed = Rc::new(Cell::new(false));
        let ended = failed.clone();
        download.connect_failed(move |_, _| failed.set(true));
        let proxy = proxy.clone();
        // Also comes after a failure.
        download.connect_finished(move |download| {
            let host = download.request().and_then(|r| r.uri()).and_then(|url| services::host_of(&url));
            let _ = proxy.send_event(Msg::Downloaded(index, host, !ended.get()));
        });
    });
}

/// Pages opened later refuse requests to advertising networks.
pub fn prepare_ads() {
    ads::prepare(&rules(hosts()), &state::data_dir().join("ads"));
    use_download_folder();
}

/// wry can open popups by itself, but leaves an empty window behind when the page calls
/// `window.close()`, which is how "Sign in with…" windows finish.
pub fn open_popup(
    features: NewWindowFeatures,
    service: &'static Service,
    proxy: &EventLoopProxy<Msg>,
) -> NewWindowResponse {
    let opener = features.opener.webview;
    let webview = webkit2gtk::WebView::builder().related_view(&opener).build();
    if let Some(settings) = WebViewExt::settings(&opener) {
        webview.set_settings(&settings);
    }
    let window = gtk::Window::new(gtk::WindowType::Toplevel);
    window.set_title("Social Centre");
    window.set_default_size(600, 720);
    // Lets `close_popups` find it.
    if let Some(main) = opener.toplevel().and_then(|w| w.downcast::<gtk::Window>().ok()) {
        window.set_application(main.application().as_ref());
    }
    window.add(&webview);
    // The menu with the shortcuts belongs to the main window.
    let proxy = proxy.clone();
    window.connect_key_press_event(move |_, key| match shortcut(key.state(), key.keyval()) {
        Some(msg) => {
            let _ = proxy.send_event(msg);
            gtk::glib::Propagation::Stop
        }
        None => gtk::glib::Propagation::Proceed,
    });
    let weak = window.downgrade();
    webview.connect_close(move |_| {
        if let Some(window) = weak.upgrade() {
            window.close();
        }
    });
    let weak = window.downgrade();
    webview.connect_load_changed(move |webview, event| {
        let url = webview.uri().unwrap_or_default();
        if event == LoadEvent::Committed && !service.allows(&url) && let Some(window) = weak.upgrade() {
            log::info("popup.strayed", json!({ "service": service.id, "host": services::host_of(&url) }));
            window.close();
        }
    });
    window.show_all();
    NewWindowResponse::Create { webview }
}

pub fn purge_popups() {}

pub fn close_popups(window: &Window, _shell: &WebView) {
    let main = window.gtk_window();
    let Some(app) = main.application() else { return };
    for other in app.windows() {
        if other != *main.upcast_ref::<gtk::Window>() {
            other.close();
        }
    }
}

pub fn pick_csv(window: &Window, done: impl Fn(PathBuf) + Send + 'static) {
    let dialog = gtk::FileChooserDialog::with_buttons(
        Some(text("dialog.pick_csv")),
        Some(window.gtk_window()),
        gtk::FileChooserAction::Open,
        &[(text("dialog.cancel"), gtk::ResponseType::Cancel), (text("dialog.open"), gtk::ResponseType::Accept)],
    );
    dialog.set_modal(true);
    let filter = gtk::FileFilter::new();
    filter.set_name(Some("CSV"));
    filter.add_pattern("*.csv");
    dialog.add_filter(filter);
    dialog.connect_response(move |dialog, response| {
        let path = dialog.filename();
        dialog.close();
        if response == gtk::ResponseType::Accept
            && let Some(path) = path
        {
            done(path);
        }
    });
    dialog.show();
}

/// For when there is no window to show anything in. Waits for the user.
pub fn fatal(title: &str, text: &str) {
    if !gtk::is_initialized_main_thread() {
        return;
    }
    let dialog = gtk::MessageDialog::new(
        None::<&gtk::Window>,
        gtk::DialogFlags::MODAL,
        gtk::MessageType::Error,
        gtk::ButtonsType::Close,
        title,
    );
    dialog.set_secondary_text(Some(text));
    dialog.run();
    dialog.close();
}

/// Shows a message. `done` receives the index of the chosen button; the first is the default.
pub fn ask(
    window: &Window,
    title: &str,
    text: &str,
    buttons: &[&str],
    done: impl Fn(usize) + Send + 'static,
) {
    let dialog = gtk::MessageDialog::new(
        Some(window.gtk_window()),
        gtk::DialogFlags::MODAL,
        gtk::MessageType::Info,
        gtk::ButtonsType::None,
        title,
    );
    dialog.set_secondary_text(Some(text));
    for (index, button) in buttons.iter().enumerate() {
        dialog.add_button(button, gtk::ResponseType::Other(index as u16));
    }
    dialog.set_default_response(gtk::ResponseType::Other(0));
    dialog.connect_response(move |dialog, response| {
        dialog.close();
        done(match response {
            gtk::ResponseType::Other(index) => index.into(),
            _ => 0,
        });
    });
    dialog.show();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_of_pages_know_how_to_lock() {
        use gdk::{ModifierType as Held, keys::constants as keys};
        let ctrl = Held::CONTROL_MASK;
        assert!(matches!(shortcut(ctrl, keys::l), Some(Msg::Lock)));
        // With Caps Lock on.
        assert!(matches!(shortcut(ctrl | Held::LOCK_MASK, keys::L), Some(Msg::Lock)));
        assert!(matches!(shortcut(ctrl, keys::q), Some(Msg::Quit)));
        for (state, key) in [(Held::empty(), keys::l), (ctrl | Held::SHIFT_MASK, keys::L), (ctrl | Held::MOD1_MASK, keys::l), (ctrl, keys::a), (ctrl, keys::Left)] {
            assert!(shortcut(state, key).is_none());
        }
    }

    #[test]
    fn reads_the_language_like_gtk() {
        let tag = |variables: &[(&str, &str)]| {
            let read = |name: &str| variables.iter().find(|(known, _)| *known == name).map(|(_, value)| value.to_string());
            crate::i18n::from_system(&languages_in(read)).tag
        };
        assert_eq!(tag(&[("LANG", "de_AT.UTF-8")]), "de");
        assert_eq!(tag(&[("LANG", "de_AT.UTF-8"), ("LC_MESSAGES", "zh_TW.UTF-8")]), "zh-Hant");
        assert_eq!(tag(&[("LANG", "de_AT.UTF-8"), ("LC_ALL", "ko_KR.UTF-8")]), "ko");
        assert_eq!(tag(&[("LANG", "de_AT.UTF-8"), ("LANGUAGE", "eu:es:fr")]), "es");
        assert_eq!(tag(&[("LANG", "hi_IN.UTF-8"), ("LANGUAGE", "eu")]), "hi");
        assert_eq!(tag(&[("LANG", "C.UTF-8"), ("LANGUAGE", "pl")]), "en-US");
        assert_eq!(tag(&[]), "en-US");
    }
}
