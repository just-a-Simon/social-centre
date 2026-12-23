// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod menu;
mod password;
mod platform;
mod services;
mod state;
mod vault;

use muda::MenuEvent;
use password::PasswordVault;
use serde_json::json;
use services::{NewWindow, SERVICES, unread_from_title};
use state::State;
use std::{
    path::PathBuf,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Window, WindowBuilder},
};
use vault::Vault;
use wry::{NewWindowResponse, PageLoadEvent, PermissionResponse, WebContext, WebView, WebViewBuilder};
use zeroize::Zeroizing;

const SIDEBAR_WIDTH: f64 = 72.0;
/// Single-page apps change their address without a navigation event, so it is polled.
const SAVE_INTERVAL: Duration = Duration::from_secs(5);
const PAUSE_MEDIA: &str = "document.querySelectorAll('video,audio').forEach(m => m.pause())";

// No `Debug`: some messages carry the master password.
pub enum Msg {
    ShellReady,
    Select(usize),
    Unlock,
    Password(Zeroizing<String>),
    UnlockFinished(Result<Vault, String>),
    AskReset,
    Reset,
    Lock,
    Reload,
    Back,
    Forward,
    Home,
    Title(usize, String),
    /// The page of this service went somewhere outside it.
    Strayed(usize),
    Download(usize, String),
    #[cfg_attr(windows, allow(dead_code))]
    Crashed(usize),
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    PopupClosed,
    Quit,
    FillLogin,
    FillNextLogin,
    LoginFilled(bool),
    PickImport,
    Import(PathBuf),
    DeleteImportFile(PathBuf),
    AskForgetLogins,
    ForgetLogins,
}

impl Msg {
    /// Commands shared by the sidebar and the menu.
    pub fn parse(command: &str) -> Option<Self> {
        Some(match command {
            "ready" => Msg::ShellReady,
            "unlock" => Msg::Unlock,
            "reset" => Msg::AskReset,
            "quit" => Msg::Quit,
            "lock" => Msg::Lock,
            "reload" => Msg::Reload,
            "back" => Msg::Back,
            "forward" => Msg::Forward,
            "home" => Msg::Home,
            "fill" => Msg::FillLogin,
            "switch-login" => Msg::FillNextLogin,
            "import" => Msg::PickImport,
            "forget" => Msg::AskForgetLogins,
            _ => {
                let index = command.strip_prefix("select:")?.parse().ok()?;
                (index < SERVICES.len()).then_some(Msg::Select(index))?
            }
        })
    }
}

struct App {
    // Fields are dropped in order: web views before the context and the window.
    shell: WebView,
    /// Created on first use and then kept alive: switching only toggles visibility,
    /// so open chats, scroll positions and half-written messages stay as they were.
    views: Vec<Option<WebView>>,
    host: platform::Host,
    web_context: WebContext,
    window: Window,
    active: usize,
    /// Present only while unlocked.
    vault: Option<Vault>,
    native_unlock: bool,
    quit: bool,
    unlocking: bool,
    /// Which saved login to use next, for services with several accounts.
    next_login: usize,
    state: State,
    saved: State,
    state_path: PathBuf,
    proxy: EventLoopProxy<Msg>,
}

impl App {
    fn handle(&mut self, msg: Msg) {
        match msg {
            Msg::ShellReady => {
                self.sync_shell("");
                if self.locked() && self.lock_mode() == "native" {
                    self.unlock();
                }
            }
            Msg::Unlock => self.unlock(),
            Msg::Password(password) => self.unlock_with_password(password),
            Msg::AskReset if self.locked() => {
                let proxy = self.proxy.clone();
                platform::ask(
                    &self.window,
                    "Zacząć od nowa?",
                    "Hasła głównego nie da się odzyskać. Zaimportowane loginy zostaną usunięte, \
                     a wszystkie serwisy wylogowane na tym komputerze. Kontynuować?",
                    &["Anuluj", "Zacznij od nowa"],
                    move |button| {
                        if button == 1 {
                            let _ = proxy.send_event(Msg::Reset);
                        }
                    },
                );
            }
            Msg::Reset if self.locked() => self.reset(),
            Msg::Quit => self.quit = true,
            Msg::UnlockFinished(result) => {
                self.unlocking = false;
                match result {
                    Ok(vault) => {
                        self.vault = Some(vault);
                        self.sync_shell("");
                        self.select(self.active);
                    }
                    Err(message) => self.sync_shell(&message),
                }
            }
            Msg::Title(index, title) => {
                let count = unread_from_title(&title).unwrap_or_default();
                self.run_shell(&format!("setBadge({index}, {})", json!(count)));
            }
            Msg::Crashed(index) => {
                if let Some(view) = &self.views[index] {
                    report(view.load_url(self.state.url_for(index)));
                }
            }
            Msg::Strayed(index) => {
                if let Some(view) = &self.views[index] {
                    report(view.load_url(SERVICES[index].home));
                }
            }
            // An attachment is saved to Downloads and the page stays where it is.
            Msg::Download(index, url) => {
                if let Some(view) = &self.views[index] {
                    report(view.load_url(&url));
                }
            }
            Msg::PopupClosed => platform::purge_popups(),
            Msg::DeleteImportFile(path) => {
                if let Err(error) = std::fs::remove_file(&path) {
                    self.notify("Nie udało się usunąć pliku", &error.to_string());
                }
            }
            // Everything below acts on unlocked content only.
            _ if self.locked() => {}
            Msg::AskReset | Msg::Reset => {}
            Msg::Select(index) => self.select(index),
            Msg::Lock => self.lock(),
            Msg::Reload => self.with_active(|v| v.reload()),
            Msg::Back => self.with_active(|v| v.go_back()),
            Msg::Forward => self.with_active(|v| v.go_forward()),
            Msg::Home => {
                let home = SERVICES[self.active].home;
                self.with_active(|v| v.load_url(home));
            }
            Msg::FillLogin => self.fill_login(),
            Msg::FillNextLogin => {
                self.next_login += 1;
                self.fill_login();
            }
            Msg::LoginFilled(true) => {}
            Msg::LoginFilled(false) => self.notify(
                "Nie widzę pól logowania",
                "Otwórz stronę logowania serwisu i spróbuj ponownie. \
                 Gdy hasło jest na drugim ekranie, użyj uzupełniania także tam.",
            ),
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
                    "Usunąć zaimportowane loginy?",
                    "Sesje w serwisach pozostaną aktywne. Usunąć loginy?",
                    &["Anuluj", "Usuń"],
                    move |button| {
                        if button == 1 {
                            let _ = proxy.send_event(Msg::ForgetLogins);
                        }
                    },
                );
            }
            Msg::ForgetLogins => {
                if let Some(Err(error)) = self.vault.as_ref().map(Vault::clear) {
                    self.notify("Nie udało się usunąć loginów", &error.to_string());
                }
            }
        }
    }

    fn notify(&self, title: &str, text: &str) {
        platform::ask(&self.window, title, text, &["OK"], |_| {});
    }

    fn import_logins(&self, path: PathBuf) {
        let Some(vault) = &self.vault else { return };
        match vault.import(&path) {
            Ok(0) => self.notify(
                "Brak pasujących loginów",
                "W pliku nie ma haseł do żadnego z obsługiwanych serwisów.",
            ),
            Ok(count) => {
                let proxy = self.proxy.clone();
                platform::ask(
                    &self.window,
                    &format!("Zaimportowane loginy: {count}"),
                    "Są zapisane w zaszyfrowanej postaci. Wybrany plik CSV nadal zawiera wszystkie \
                     hasła jawnym tekstem. Usunąć go trwale?",
                    &["Zachowaj plik", "Usuń plik"],
                    move |button| {
                        if button == 1 {
                            let _ = proxy.send_event(Msg::DeleteImportFile(path.clone()));
                        }
                    },
                );
            }
            Err(error) => self.notify("Import nie powiódł się", &error.to_string()),
        }
    }

    /// Fills the sign-in form only when asked to, and only on the service's own pages.
    fn fill_login(&mut self) {
        let service = &SERVICES[self.active];
        let Some(view) = &self.views[self.active] else { return };
        let Some(vault) = &self.vault else { return };
        let logins = match vault.load() {
            Ok(logins) => logins,
            Err(error) => return self.notify("Nie można odczytać loginów", &error.to_string()),
        };
        if logins.is_empty() {
            return self.handle(Msg::PickImport);
        }
        let matching = vault::for_service(&logins, service);
        if matching.is_empty() {
            return self.notify("Brak loginu", &format!("Nie zaimportowano loginu do {}.", service.name));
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
        if !self.locked() || self.unlocking || self.lock_mode() != "native" {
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
        if !self.locked() || self.unlocking || mode == "native" {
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
        if password_vault_path().exists() {
            "password"
        } else if self.native_unlock {
            "native"
        } else {
            "create"
        }
    }

    /// For a forgotten master password. Signs out everywhere, so that a reset is not
    /// a way around the lock screen.
    fn reset(&mut self) {
        self.views.iter_mut().for_each(|view| *view = None);
        report(self.shell.clear_all_browsing_data());
        self.state.urls.clear();
        self.save();
        let message = match std::fs::remove_file(password_vault_path()) {
            Ok(()) => String::new(),
            Err(error) => error.to_string(),
        };
        self.sync_shell(&message);
    }

    fn lock(&mut self) {
        self.save();
        self.vault = None;
        platform::close_popups(&self.window, &self.shell);
        for index in 0..self.views.len() {
            self.hide(index);
        }
        self.layout();
        self.sync_shell("");
        report(self.shell.focus());
    }

    fn select(&mut self, index: usize) {
        if index != self.active {
            self.hide(self.active);
            self.next_login = 0;
        }
        self.active = index;
        self.state.active = SERVICES[index].id.into();
        if self.views[index].is_none() {
            match self.create_view(index) {
                Ok(view) => self.views[index] = Some(view),
                Err(error) => eprintln!("Cannot open {}: {error}", SERVICES[index].name),
            }
        }
        self.layout();
        if let Some(view) = &self.views[index] {
            report(view.set_visible(true));
            report(view.focus());
        }
        self.window.set_title(SERVICES[index].name);
        self.run_shell(&format!("setActive({index})"));
        self.save();
    }

    fn hide(&self, index: usize) {
        if let Some(view) = &self.views[index] {
            if !SERVICES[index].keep_alive {
                report(view.evaluate_script(PAUSE_MEDIA));
            }
            report(view.set_visible(false));
        }
    }

    fn create_view(&mut self, index: usize) -> wry::Result<WebView> {
        let service = &SERVICES[index];
        let (title, load, popup) = (self.proxy.clone(), self.proxy.clone(), self.proxy.clone());
        // No IPC handler here: web pages get no way to talk to the app.
        let builder = WebViewBuilder::new_with_web_context(&mut self.web_context)
            .with_url(self.state.url_for(index))
            .with_back_forward_navigation_gestures(true)
            .with_accept_first_mouse(true)
            .with_permission_handler(|_| PermissionResponse::Default)
            .with_document_title_changed_handler(move |text| {
                let _ = title.send_event(Msg::Title(index, text));
            })
            // A navigation handler would also see frames inside the page, such as captchas,
            // so this waits to see where the page itself ends up.
            .with_on_page_load_handler(move |event, url| {
                if matches!(event, PageLoadEvent::Started) && !service.allows(&url) {
                    let _ = load.send_event(Msg::Strayed(index));
                }
            })
            .with_new_window_req_handler(move |url, features| match service.new_window(&url) {
                NewWindow::Popup => platform::open_popup(features, service, &popup),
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
        let builder = platform::configure(builder, index, service, &self.proxy);
        let view = self.host.build_content(&self.window, builder)?;
        platform::view_created(&view, Some(index), &self.proxy);
        Ok(view)
    }

    fn layout(&self) {
        let views = self.views.iter().flatten();
        report(self.host.layout(&self.window, &self.shell, views, self.locked()));
    }

    fn sync_shell(&self, message: &str) {
        self.run_shell(&format!(
            "setLocked({}, {}, {})",
            self.locked(),
            json!(message),
            json!(self.lock_mode()),
        ));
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
        for (index, view) in self.views.iter().enumerate() {
            if let Some(url) = view.as_ref().and_then(|v| v.url().ok()) {
                self.state.remember(index, &url);
            }
        }
        let size: LogicalSize<f64> = self.window.inner_size().to_logical(self.window.scale_factor());
        (self.state.width, self.state.height) = (size.width, size.height);
        if self.state != self.saved {
            match self.state.save(&self.state_path) {
                Ok(()) => self.saved = self.state.clone(),
                Err(error) => eprintln!("Cannot save state: {error}"),
            }
        }
    }
}

fn password_vault_path() -> PathBuf {
    state::data_dir().join("vault.bin")
}

fn report<T>(result: wry::Result<T>) {
    if let Err(error) = result {
        eprintln!("WebView error: {error}");
    }
}

fn shell_html() -> String {
    let services: Vec<_> = SERVICES
        .iter()
        .map(|s| json!({ "name": s.name, "icon": s.icon, "color": s.color }))
        .collect();
    // "</" would end the script element early.
    let services = json!(services).to_string().replace("</", "<\\/");
    include_str!("ui/shell.html")
        .replace("/*SERVICES*/[]", &services)
        .replace("/*MIN*/0", &password::MIN_LENGTH.to_string())
        .replace("/*MOD*/", if cfg!(target_os = "macos") { "⌘" } else { "Ctrl+" })
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let state_path = state::data_dir().join("state.json");
    let state = State::load(&state_path);
    let window = WindowBuilder::new()
        .with_title("Social Centre")
        .with_inner_size(LogicalSize::new(state.width, state.height))
        .with_min_inner_size(LogicalSize::new(640.0, 480.0))
        .build(&event_loop)?;

    let menu = menu::build()?;
    platform::attach_menu(&menu, &window)?;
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

    let host = platform::Host::new(&window);
    let shell_proxy = proxy.clone();
    let shell = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_html(shell_html())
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
        views: SERVICES.iter().map(|_| None).collect(),
        active: state.active_index(),
        vault: None,
        native_unlock: platform::native_unlock_available(),
        quit: false,
        host,
        web_context,
        window,
        unlocking: false,
        next_login: 0,
        saved: state.clone(),
        state,
        state_path,
        proxy,
    };
    app.layout();

    event_loop.run(move |event, _, control_flow| {
        // The menu must live as long as the app.
        let _ = &menu;
        match event {
            Event::NewEvents(StartCause::Init) => {
                *control_flow = ControlFlow::WaitUntil(Instant::now() + SAVE_INTERVAL);
            }
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                app.save();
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
                        app.layout()
                    }
                    WindowEvent::CloseRequested => *control_flow = ControlFlow::Exit,
                    _ => {}
                }
            }
            Event::LoopDestroyed => app.save(),
            _ => {}
        }
    })
}
