#[cfg(not(target_os = "macos"))]
compile_error!("Social Centre currently supports macOS only");

mod auth;
mod popup;
mod services;
mod state;

use muda::{
    Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu,
    accelerator::{Accelerator, Code, Modifiers},
};
use serde_json::json;
use services::{NewWindow, SERVICES, classify_new_window, unread_from_title};
use state::State;
use std::{
    path::PathBuf,
    process::Command,
    sync::Arc,
    time::{Duration, Instant},
};
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Window, WindowBuilder},
};
use wry::{
    BackgroundThrottlingPolicy, NewWindowResponse, PermissionResponse, Rect, WebView,
    WebViewBuilder, WebViewBuilderExtDarwin,
};

const SIDEBAR_WIDTH: f64 = 72.0;
/// Single-page apps change their address without a navigation event, so it is polled.
const SAVE_INTERVAL: Duration = Duration::from_secs(5);
const PAUSE_MEDIA: &str = "document.querySelectorAll('video,audio').forEach(m => m.pause())";

#[derive(Debug)]
enum Msg {
    ShellReady,
    Select(usize),
    Unlock,
    UnlockFinished(Result<(), String>),
    Lock,
    Reload,
    Back,
    Forward,
    Home,
    Title(usize, String),
    Crashed(usize),
    PopupClosed,
}

impl Msg {
    /// Commands shared by the sidebar and the menu.
    fn parse(command: &str) -> Option<Self> {
        Some(match command {
            "ready" => Msg::ShellReady,
            "unlock" => Msg::Unlock,
            "lock" => Msg::Lock,
            "reload" => Msg::Reload,
            "back" => Msg::Back,
            "forward" => Msg::Forward,
            "home" => Msg::Home,
            _ => {
                let index = command.strip_prefix("select:")?.parse().ok()?;
                (index < SERVICES.len()).then_some(Msg::Select(index))?
            }
        })
    }
}

struct App {
    window: Window,
    shell: WebView,
    /// Created on first use and then kept alive: switching only toggles visibility,
    /// so open chats, scroll positions and half-written messages stay as they were.
    views: Vec<Option<WebView>>,
    active: usize,
    locked: bool,
    unlocking: bool,
    state: State,
    saved: State,
    state_path: PathBuf,
    user_agent: String,
    proxy: EventLoopProxy<Msg>,
}

impl App {
    fn handle(&mut self, msg: Msg) {
        match msg {
            Msg::ShellReady => {
                self.sync_shell("");
                if self.locked {
                    self.unlock();
                }
            }
            Msg::Unlock => self.unlock(),
            Msg::UnlockFinished(result) => {
                self.unlocking = false;
                match result {
                    Ok(()) => {
                        self.locked = false;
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
            Msg::PopupClosed => popup::purge(),
            // Everything below acts on unlocked content only.
            _ if self.locked => {}
            Msg::Select(index) => self.select(index),
            Msg::Lock => self.lock(),
            Msg::Reload => self.with_active(|v| v.reload()),
            Msg::Back => self.with_active(|v| v.go_back()),
            Msg::Forward => self.with_active(|v| v.go_forward()),
            Msg::Home => {
                let home = SERVICES[self.active].home;
                self.with_active(|v| v.load_url(home));
            }
        }
    }

    fn unlock(&mut self) {
        if !self.locked || self.unlocking {
            return;
        }
        self.unlocking = true;
        let proxy = self.proxy.clone();
        auth::verify_user(move |result| {
            let _ = proxy.send_event(Msg::UnlockFinished(result));
        });
    }

    fn lock(&mut self) {
        self.save();
        self.locked = true;
        popup::close_all();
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

    fn create_view(&self, index: usize) -> wry::Result<WebView> {
        let service = &SERVICES[index];
        let (title, crash, popup) = (self.proxy.clone(), self.proxy.clone(), self.proxy.clone());
        let user_agent = self.user_agent.clone();
        // No IPC handler here: web pages get no way to talk to the app.
        WebViewBuilder::new()
            .with_url(self.state.url_for(index))
            .with_user_agent(&self.user_agent)
            .with_bounds(self.content_bounds())
            .with_back_forward_navigation_gestures(true)
            .with_accept_first_mouse(true)
            .with_background_throttling(if service.keep_alive {
                BackgroundThrottlingPolicy::Disabled
            } else {
                BackgroundThrottlingPolicy::Throttle
            })
            .with_permission_handler(|_| PermissionResponse::Default)
            .with_document_title_changed_handler(move |text| {
                let _ = title.send_event(Msg::Title(index, text));
            })
            .with_on_web_content_process_terminate_handler(move || {
                let _ = crash.send_event(Msg::Crashed(index));
            })
            .with_new_window_req_handler(move |url, features| match classify_new_window(&url) {
                NewWindow::Popup => {
                    let proxy = popup.clone();
                    let webview = popup::open(features, &user_agent, move || {
                        let _ = proxy.send_event(Msg::PopupClosed);
                    });
                    NewWindowResponse::Create { webview }
                }
                NewWindow::Browser => {
                    open_in_browser(&url);
                    NewWindowResponse::Deny
                }
                NewWindow::Block => NewWindowResponse::Deny,
            })
            .build_as_child(&self.window)
    }

    fn size(&self) -> LogicalSize<f64> {
        self.window.inner_size().to_logical(self.window.scale_factor())
    }

    fn content_bounds(&self) -> Rect {
        let size = self.size();
        rect(SIDEBAR_WIDTH, (size.width - SIDEBAR_WIDTH).max(1.0), size.height)
    }

    fn layout(&self) {
        let size = self.size();
        let shell_width = if self.locked { size.width } else { SIDEBAR_WIDTH };
        report(self.shell.set_bounds(rect(0.0, shell_width, size.height)));
        for view in self.views.iter().flatten() {
            report(view.set_bounds(self.content_bounds()));
        }
    }

    fn sync_shell(&self, message: &str) {
        self.run_shell(&format!("setLocked({}, {})", self.locked, json!(message)));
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
        let size = self.size();
        (self.state.width, self.state.height) = (size.width, size.height);
        if self.state != self.saved {
            match self.state.save(&self.state_path) {
                Ok(()) => self.saved = self.state.clone(),
                Err(error) => eprintln!("Cannot save state: {error}"),
            }
        }
    }
}

fn rect(x: f64, width: f64, height: f64) -> Rect {
    Rect {
        position: LogicalPosition::new(x, 0.0).into(),
        size: LogicalSize::new(width, height).into(),
    }
}

fn report<T>(result: wry::Result<T>) {
    if let Err(error) = result {
        eprintln!("WebView error: {error}");
    }
}

fn open_in_browser(url: &str) {
    match Command::new("/usr/bin/open").arg(url).spawn() {
        // Reap the short-lived helper so it does not linger as a zombie.
        Ok(mut child) => drop(std::thread::spawn(move || child.wait())),
        Err(error) => eprintln!("Cannot open the browser: {error}"),
    }
}

/// The bare WebKit user agent has no browser version, so sites treat it as unsupported.
/// This is the same engine as Safari; report the version installed on this Mac.
fn user_agent() -> String {
    let version = Command::new("/usr/bin/defaults")
        .args(["read", "/Applications/Safari.app/Contents/Info", "CFBundleShortVersionString"])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .map(|v| v.trim().to_owned())
        .unwrap_or_else(|| "26.0".into());
    format!(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
         (KHTML, like Gecko) Version/{version} Safari/605.1.15"
    )
}

fn shell_html() -> String {
    let services: Vec<_> = SERVICES
        .iter()
        .map(|s| json!({ "name": s.name, "icon": s.icon, "color": s.color }))
        .collect();
    // "</" would end the script element early.
    let services = json!(services).to_string().replace("</", "<\\/");
    include_str!("ui/shell.html").replace("/*SERVICES*/[]", &services)
}

fn build_menu() -> muda::Result<Menu> {
    let item = |id: &str, text: &str, modifiers: Modifiers, key: Code| {
        MenuItem::with_id(id, text, true, Some(Accelerator::new(modifiers, key)))
    };
    let cmd = Modifiers::META;
    let app = Submenu::with_items(
        "Social Centre",
        true,
        &[
            &PredefinedMenuItem::about(None, None),
            &PredefinedMenuItem::separator(),
            &item("lock", "Zablokuj", cmd, Code::KeyL),
            &PredefinedMenuItem::separator(),
            &PredefinedMenuItem::hide(None),
            &PredefinedMenuItem::hide_others(None),
            &PredefinedMenuItem::quit(None),
        ],
    )?;
    // Without this menu macOS does not deliver ⌘C / ⌘V to web pages.
    let edit = Submenu::with_items(
        "Edycja",
        true,
        &[
            &PredefinedMenuItem::undo(None),
            &PredefinedMenuItem::redo(None),
            &PredefinedMenuItem::separator(),
            &PredefinedMenuItem::cut(None),
            &PredefinedMenuItem::copy(None),
            &PredefinedMenuItem::paste(None),
            &PredefinedMenuItem::select_all(None),
        ],
    )?;
    let go = Submenu::with_items(
        "Nawigacja",
        true,
        &[
            &item("back", "Wstecz", cmd, Code::BracketLeft),
            &item("forward", "Dalej", cmd, Code::BracketRight),
            &item("reload", "Odśwież", cmd, Code::KeyR),
            &item("home", "Strona główna", cmd | Modifiers::SHIFT, Code::KeyH),
        ],
    )?;
    let apps = Submenu::new("Aplikacje", true);
    let digits = [
        Code::Digit1, Code::Digit2, Code::Digit3, Code::Digit4, Code::Digit5, Code::Digit6,
        Code::Digit7, Code::Digit8, Code::Digit9,
    ];
    for (index, (service, key)) in SERVICES.iter().zip(digits).enumerate() {
        apps.append(&item(&format!("select:{index}"), service.name, cmd, key))?;
    }
    let window = Submenu::with_items(
        "Okno",
        true,
        &[&PredefinedMenuItem::minimize(None), &PredefinedMenuItem::fullscreen(None)],
    )?;
    Menu::with_items(&[&app, &edit, &go, &apps, &window])
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let state_path = State::path();
    let state = State::load(&state_path);
    let window = WindowBuilder::new()
        .with_title("Social Centre")
        .with_inner_size(LogicalSize::new(state.width, state.height))
        .with_min_inner_size(LogicalSize::new(640.0, 480.0))
        .build(&event_loop)?;

    let menu = build_menu()?;
    menu.init_for_nsapp();
    let menu_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(Arc::new(move |event: MenuEvent| {
        if let Some(msg) = Msg::parse(event.id.as_ref()) {
            let _ = menu_proxy.send_event(msg);
        }
    })));

    let shell_proxy = proxy.clone();
    let shell = WebViewBuilder::new()
        .with_html(shell_html())
        .with_accept_first_mouse(true)
        .with_ipc_handler(move |request| {
            if let Some(msg) = Msg::parse(request.body()) {
                let _ = shell_proxy.send_event(msg);
            }
        })
        .build_as_child(&window)?;

    let mut app = App {
        window,
        shell,
        views: SERVICES.iter().map(|_| None).collect(),
        active: state.active_index(),
        locked: true,
        unlocking: false,
        saved: state.clone(),
        state,
        state_path,
        user_agent: user_agent(),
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
            Event::UserEvent(msg) => app.handle(msg),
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
