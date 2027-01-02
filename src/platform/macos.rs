//! macOS: WebKit, Touch ID and the Keychain.
mod ads;
mod auth;
mod dialog;
mod language;
mod passkey;
mod popup;
mod views;

pub use super::child::Host;
use super::{Page, Secret, SecretResult};
use crate::{Msg, ads::{hosts, rules}, services::{self, Service}};
pub use language::{languages, use_language};
pub use auth::{native_unlock_available, verify_user};
pub use dialog::{ask, fatal, pick_csv};
use muda::Menu;
pub use popup::{close_all as close_popups, purge as purge_popups};
pub use views::{clear_data, forget_strangers, reduce_transparency, select_all, show_instead, slide};
use std::{process::Command, sync::OnceLock, time::Duration};
use tao::{event_loop::EventLoopProxy, window::{Window, WindowBuilder}};
use wry::{
    BackgroundThrottlingPolicy, NewWindowFeatures, NewWindowResponse, WebView, WebViewBuilder,
    WebViewBuilderExtDarwin, WebViewExtMacOS,
};

const KEYCHAIN_SERVICE: &str = "local.socialcentre.app";
const ITEM_NOT_FOUND: i32 = -25300;

fn keychain_account(secret: Secret) -> &'static str {
    match secret {
        Secret::Logins => "imported-logins",
        Secret::Archive => "archive-key",
    }
}

pub fn load_secret(secret: Secret) -> SecretResult<Option<Vec<u8>>> {
    match security_framework::passwords::get_generic_password(KEYCHAIN_SERVICE, keychain_account(secret)) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.code() == ITEM_NOT_FOUND => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub fn store_secret(secret: Secret, bytes: &[u8]) -> SecretResult<()> {
    security_framework::passwords::set_generic_password(KEYCHAIN_SERVICE, keychain_account(secret), bytes)?;
    Ok(())
}

/// Opens a file with the app that the user has chosen for its kind.
pub fn open_file(path: &std::path::Path) -> std::io::Result<()> {
    Command::new("/usr/bin/open").arg(path).spawn().map(drop)
}

pub fn attach_menu(menu: &Menu, _window: &Window) -> muda::Result<()> {
    menu.init_for_nsapp();
    Ok(())
}

/// The app bundle provides the icon.
pub fn set_window_icon(_window: &Window) {}

/// The system notes by itself when the Mac was last used.
pub fn watch_use() {}

pub fn unused_for() -> Option<Duration> {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    // All that the user does in this session, with any device: kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType.
    // SAFETY: a plain getter. It needs no permission, as it tells nothing about the events themselves.
    Duration::try_from_secs_f64(unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) }).ok()
}

/// How many bytes of memory this computer has.
pub fn memory() -> Option<u64> {
    Some(objc2_foundation::NSProcessInfo::processInfo().physicalMemory())
}

pub fn configure<'a>(
    builder: WebViewBuilder<'a>,
    page: Page,
    service: &Service,
    proxy: &EventLoopProxy<Msg>,
) -> WebViewBuilder<'a> {
    let builder = builder.with_user_agent(user_agent()).with_background_throttling(if service.keep_alive {
        BackgroundThrottlingPolicy::Disabled
    } else {
        BackgroundThrottlingPolicy::Throttle
    });
    let (proxy, started, files) = (proxy.clone(), proxy.clone(), proxy.clone());
    let builder = builder.with_on_web_content_process_terminate_handler(move || {
        let _ = proxy.send_event(page.crashed());
    });
    let Page::Service(index) = page else { return builder };
    builder
        .with_download_started_handler(move |_, _| {
            let _ = started.send_event(Msg::Downloading(index));
            true
        })
        .with_download_completed_handler(move |url, _, ok| {
            let _ = files.send_event(Msg::Downloaded(index, services::host_of(&url), ok));
        })
}

pub fn view_created(view: &WebView, page: Option<Page>, _proxy: &EventLoopProxy<Msg>) {
    // Not for the top bar, nor for what nobody sees.
    if let Some(Page::Service(index)) = page {
        if services::get(index).refuses_ad_requests() {
            ads::attach(view.manager());
        }
        passkey::install(&view.webview());
        views::round(&view.webview());
    }
}

/// The system draws the title bar.
pub fn frame(builder: WindowBuilder) -> WindowBuilder {
    builder
}

/// The rounded corners follow the size of the page by themselves.
pub fn resized(_view: &WebView) {}

/// WebKit cannot darken pages by itself.
pub fn darken(_view: &WebView, _on: bool) {}

/// WebKit does this by itself on a Mac.
pub fn save_memory(_view: &WebView, _hidden: bool) {}

/// Pages opened later refuse requests to advertising networks.
pub fn prepare_ads() {
    ads::prepare(&rules(hosts()));
}

pub fn open_popup(
    features: NewWindowFeatures,
    service: &'static Service,
    proxy: &EventLoopProxy<Msg>,
) -> NewWindowResponse {
    let proxy = proxy.clone();
    let webview = popup::open(features, service, user_agent(), move || {
        let _ = proxy.send_event(Msg::PopupClosed);
    });
    NewWindowResponse::Create { webview }
}

/// The bare WebKit user agent has no browser version, so sites treat it as unsupported.
/// This is the same engine as Safari; report the version installed on this Mac.
fn user_agent() -> &'static str {
    static USER_AGENT: OnceLock<String> = OnceLock::new();
    USER_AGENT.get_or_init(|| {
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
    })
}
