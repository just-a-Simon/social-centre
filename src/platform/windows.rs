//! Windows: WebView2, Windows Hello and DPAPI.
mod ads;
mod views;

pub use super::child::Host;
pub use views::{resized, show_instead, slide};
use super::{Page, Secret, SecretResult};
use crate::{Msg, ads::{hosts, is_ad, patterns}, i18n::{self, Problem}, services::{self, Service}, state};
use muda::{ContextMenu, Menu, Submenu};
use std::{
    os::windows::ffi::OsStringExt,
    path::PathBuf,
    ptr,
    rc::Rc,
    thread,
    time::Duration,
};
use tao::{event_loop::EventLoopProxy, platform::windows::{IconExtWindows, WindowBuilderExtWindows, WindowExtWindows}, window::{Icon, Window, WindowBuilder}};
use webview2_com::{
    AcceleratorKeyPressedEventHandler, CallDevToolsProtocolMethodCompletedHandler, ClearBrowsingDataCompletedHandler, ProcessFailedEventHandler,
    Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
        ICoreWebView2_13, ICoreWebView2Profile2,
    },
};
use windows::{
    Security::Credentials::UI::{
        UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
    },
    Win32::{
        Foundation::{HLOCAL, HWND, LPARAM, LocalFree, WPARAM},
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
        Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME},
        System::{
            SystemInformation::{GetTickCount, GlobalMemoryStatusEx, MEMORYSTATUSEX},
            WinRT::IUserConsentVerifierInterop,
        },
        UI::{
            Controls::Dialogs::{
                GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_HIDEREADONLY, OFN_NOCHANGEDIR,
                OPENFILENAMEW,
            },
            Input::KeyboardAndMouse::{GetKeyState, GetLastInputInfo, LASTINPUTINFO, VK_CONTROL, VK_MENU, VK_SHIFT},
            WindowsAndMessaging::{
                EnumWindows, GetWindowThreadProcessId, IDYES, IsWindowVisible, MB_DEFBUTTON2,
                MB_ICONERROR, MB_ICONINFORMATION, MB_ICONWARNING, MB_OK, MB_RIGHT, MB_RTLREADING, MB_YESNO,
                MESSAGEBOX_STYLE, MessageBoxW, PostMessageW,
                WM_CLOSE,
            },
        },
    },
    core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, factory, w},
};
use windows_future::IAsyncOperation;
use wry::{
    MemoryUsageLevel, NewWindowFeatures, NewWindowResponse, WebView, WebViewBuilder, WebViewBuilderExtWindows,
    WebViewExtWindows,
};

/// Those in which the user has Windows, first one first.
pub fn languages() -> Vec<String> {
    let (mut count, mut size) = (0, 0);
    // SAFETY: the first call only tells the size of the list, and the second gets a buffer of that size.
    let names = unsafe {
        GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, None, &mut size).and_then(|()| {
            let mut names = vec![0u16; size as usize];
            let buffer = PWSTR(names.as_mut_ptr());
            GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, Some(buffer), &mut size).map(|()| names)
        })
    };
    let names = names.unwrap_or_default();
    names.split(|&c| c == 0).filter(|name| !name.is_empty()).map(String::from_utf16_lossy).collect()
}

/// The system's own parts follow the system.
pub fn use_language(_tag: &str) {}

/// Fails with the reason. Runs on its own thread, because waiting would block the window's
/// message loop.
pub fn native_unlock_available() -> Result<(), String> {
    thread::spawn(|| {
        let check = || UserConsentVerifier::CheckAvailabilityAsync()?.join();
        Err(match check() {
            Ok(UserConsentVerifierAvailability::Available) => return Ok(()),
            Ok(UserConsentVerifierAvailability::DeviceNotPresent) => "DeviceNotPresent".into(),
            Ok(UserConsentVerifierAvailability::NotConfiguredForUser) => "NotConfiguredForUser".into(),
            Ok(UserConsentVerifierAvailability::DisabledByPolicy) => "DisabledByPolicy".into(),
            Ok(UserConsentVerifierAvailability::DeviceBusy) => "DeviceBusy".into(),
            Ok(other) => format!("{other:?}"),
            Err(error) => error.code().to_string(),
        })
    })
    .join()
    .unwrap_or_else(|_| Err("Panicked".into()))
}

/// The system describes the error to the user in their language. The log gets its number.
fn describe(error: windows::core::Error) -> Problem {
    Problem { shown: error.message(), logged: error.code().to_string() }
}

/// Windows Hello: face, fingerprint or PIN.
pub fn verify_user(window: &Window, done: impl Fn(Result<(), Problem>) + Send + 'static) {
    let hwnd = window.hwnd();
    thread::spawn(move || {
        let verify = || -> windows::core::Result<UserConsentVerificationResult> {
            let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
            let message = HSTRING::from(i18n::text("verify.windows_hello"));
            // SAFETY: the main window lives as long as the app.
            let operation: IAsyncOperation<UserConsentVerificationResult> = unsafe {
                interop.RequestVerificationForWindowAsync(HWND(hwnd as _), &message)?
            };
            operation.join()
        };
        done(match verify() {
            Ok(UserConsentVerificationResult::Verified) => Ok(()),
            Ok(_) => Err(Problem::new("problem.not_confirmed")),
            Err(error) => Err(describe(error)),
        });
    });
}

fn secret_path(secret: Secret) -> PathBuf {
    state::data_dir().join(match secret {
        Secret::Logins => "logins.dpapi",
        Secret::Archive => "archive.dpapi",
    })
}

/// DPAPI ties the data to this Windows account on this computer.
fn dpapi(input: &[u8], encrypt: bool) -> windows::core::Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(input.len()).expect("the login list is small"),
        pbData: input.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: the system does not modify the input; it allocates the output, which is
    // copied, wiped and released below.
    unsafe {
        let flags = CRYPTPROTECT_UI_FORBIDDEN;
        if encrypt {
            CryptProtectData(&input, PCWSTR::null(), None, None, None, flags, &mut output)?;
        } else {
            CryptUnprotectData(&input, None, None, None, None, flags, &mut output)?;
        }
        let slice = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let bytes = slice.to_vec();
        zeroize::Zeroize::zeroize(slice);
        LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(bytes)
    }
}

pub fn load_secret(secret: Secret) -> SecretResult<Option<Vec<u8>>> {
    match std::fs::read(secret_path(secret)) {
        Ok(bytes) => Ok(Some(dpapi(&bytes, false)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub fn store_secret(secret: Secret, bytes: &[u8]) -> SecretResult<()> {
    Ok(state::write_private(&secret_path(secret), &dpapi(bytes, true)?)?)
}

/// Opens a file with the app that the user has chosen for its kind.
pub fn open_file(path: &std::path::Path) -> std::io::Result<()> {
    std::process::Command::new("explorer.exe").arg(path).spawn().map(drop)
}

/// Windows would put the menu into the window, under its title. The bar and the shortcuts, which `view_created`
/// catches, do the same without it. The rest is in `show_accounts`.
pub fn attach_menu(_menu: &Menu, _window: &Window) -> muda::Result<()> {
    Ok(())
}

/// Opens the menu of accounts at the mouse, and waits until it closes.
pub fn show_accounts(menu: &Submenu, window: &Window) {
    // SAFETY: the handle belongs to a window that lives as long as the app.
    unsafe { menu.show_context_menu_for_hwnd(window.hwnd(), None) };
}

/// No title bar: the shell has the buttons of the window and the place to move it by. The system still rounds the
/// corners, casts the shadow and resizes the window by its edges.
pub fn frame(builder: WindowBuilder) -> WindowBuilder {
    builder.with_decorations(false).with_undecorated_shadow(true)
}

/// Uses the icon that `build.rs` embeds as resource 1.
pub fn set_window_icon(window: &Window) {
    window.set_window_icon(Icon::from_resource(1, None).ok());
}

pub fn forget_strangers(_shell: &WebView, _sites: Vec<String>) {}

/// Deletes the data of all sites.
pub fn clear_data(shell: &WebView, done: impl Fn(Result<(), Problem>) + Send + 'static) {
    let done = Rc::new(done);
    let finished = done.clone();
    // SAFETY: called on the thread that owns the web view.
    let started = || unsafe {
        shell
            .webview()
            .cast::<ICoreWebView2_13>()?
            .Profile()?
            .cast::<ICoreWebView2Profile2>()?
            .ClearBrowsingDataAll(&ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                finished(result.map_err(describe));
                Ok(())
            })))
    };
    if let Err(error) = started() {
        done(Err(describe(error)));
    }
}

/// Lets the engine give dark colours to light pages, such as those for signing in to Facebook. `dark.js` keeps it away from
/// pages that are dark by themselves. Lasts as long as the view, also on pages visited later.
pub fn darken(view: &WebView, on: bool) {
    let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|result, _| {
        if let Err(error) = result {
            crate::log::warn("darkening.unavailable", serde_json::json!({ "code": error.code().to_string() }));
        }
        Ok(())
    }));
    let options = HSTRING::from(serde_json::json!({ "enabled": on }).to_string());
    // SAFETY: called on the thread that owns the web view, which copies the texts.
    let called = unsafe {
        view.webview().CallDevToolsProtocolMethod(w!("Emulation.setAutoDarkModeOverride"), &options, &done)
    };
    if let Err(error) = called {
        crate::log::warn("darkening.unavailable", serde_json::json!({ "code": error.code().to_string() }));
    }
}

/// Windows notes by itself when the computer was last used.
pub fn watch_use() {}

pub fn unused_for() -> Option<Duration> {
    let mut last = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, ..Default::default() };
    // SAFETY: a plain getter writing to a local variable.
    if !unsafe { GetLastInputInfo(&mut last) }.as_bool() {
        return None;
    }
    // Both count milliseconds and start again at zero after 49 days.
    let now = unsafe { GetTickCount() };
    Some(Duration::from_millis(now.wrapping_sub(last.dwTime).into()))
}

/// Lets the engine give back what a page out of sight can do without. The page goes on running.
pub fn save_memory(view: &WebView, hidden: bool) {
    crate::report(view.set_memory_usage_level(if hidden { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal }));
}

/// How many bytes of memory this computer has.
pub fn memory() -> Option<u64> {
    let mut status = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    unsafe { GlobalMemoryStatusEx(&mut status) }.ok()?;
    Some(status.ullTotalPhys)
}

/// WebView2 has a media query for this.
pub fn reduce_transparency() -> bool {
    false
}

pub fn select_all(view: &WebView) {
    crate::report(view.evaluate_script("document.execCommand('selectAll')"));
}

pub fn configure<'a>(
    builder: WebViewBuilder<'a>,
    page: Page,
    _service: &Service,
    proxy: &EventLoopProxy<Msg>,
) -> WebViewBuilder<'a> {
    let Page::Service(index) = page else { return builder };
    let (proxy, started) = (proxy.clone(), proxy.clone());
    builder
        // Keep Edge's own ⟨Ctrl+P⟩, ⟨F5⟩ and similar shortcuts.
        .with_browser_accelerator_keys(true)
        .with_initialization_script_for_main_only(include_str!("../ui/dark.js"), true)
        .with_download_started_handler(move |_, _| {
            let _ = started.send_event(Msg::Downloading(index));
            true
        })
        .with_download_completed_handler(move |url, _, ok| {
            let _ = proxy.send_event(Msg::Downloaded(index, services::host_of(&url), ok));
        })
}

/// WebView2 receives the keyboard directly, so menu shortcuts have to be caught here.
pub fn view_created(view: &WebView, page: Option<Page>, proxy: &EventLoopProxy<Msg>) {
    if let Some(page) = page {
        watch_for_crashes(view, page, proxy.clone());
    }
    if let Some(Page::Service(index)) = page {
        let service = services::get(index);
        if service.refuses_ad_requests()
            && let Err(error) = ads::attach(view, patterns(hosts()), |url| is_ad(hosts(), url, |host| service.owns_host(host)))
        {
            crate::log::warn("ads.filter.unavailable", serde_json::json!({ "code": error.code().to_string() }));
        }
    }
    let proxy = proxy.clone();
    let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
        let mut key = 0;
        // SAFETY: plain getters writing to local variables.
        unsafe {
            args.KeyEventKind(&mut kind)?;
            args.VirtualKey(&mut key)?;
        }
        let down = |key: u16| unsafe { GetKeyState(key.into()) } < 0;
        // AltGr reports Ctrl+Alt. Ignoring it keeps letters such as "ł" working.
        if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && down(VK_CONTROL.0) && !down(VK_MENU.0)
            && let Some(msg) = shortcut(key, down(VK_SHIFT.0)).and_then(|c| Msg::parse(&c))
        {
            unsafe { args.SetHandled(true)? };
            let _ = proxy.send_event(msg);
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: called on the thread that owns the controller.
    if let Err(error) = unsafe { view.controller().add_AcceleratorKeyPressed(&handler, &mut token) } {
        crate::log::warn("shortcuts.unavailable", serde_json::json!({ "error": error.message() }));
    }
}

fn watch_for_crashes(view: &WebView, page: Page, proxy: EventLoopProxy<Msg>) {
    let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        // SAFETY: a plain getter writing to a local variable.
        unsafe { args.ProcessFailedKind(&mut kind)? };
        // Other processes, such as the one for graphics, are restarted by WebView2.
        if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
            let _ = proxy.send_event(page.crashed());
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: called on the thread that owns the web view.
    if let Err(error) = unsafe { view.webview().add_ProcessFailed(&handler, &mut token) } {
        crate::log::warn("crashes.unwatched", serde_json::json!({ "error": error.message() }));
    }
}

/// Must match the accelerators in `menu.rs`. Keys are Windows virtual-key codes.
fn shortcut(key: u32, shift: bool) -> Option<String> {
    let command = match (key, shift) {
        (0x31..=0x39, false) => return Some(format!("slot:{}", key - 0x31)),
        (0x41, false) => "list",         // A
        (0x4C, false) => "lock",         // L
        (0x4C, true) => "fill",          // L
        (0x4B, true) => "switch-login",  // K
        (0x48, true) => "home",          // H
        (0x4E, true) => "inbox",         // N
        (0x51, false) => "quit",         // Q
        (0x52, false) => "reload",       // R
        (0xDB, false) => "back",         // [
        (0xDD, false) => "forward",      // ]
        _ => return None,
    };
    Some(command.into())
}

/// Nothing to prepare: each page gets its own filter in `view_created`.
pub fn prepare_ads() {}

/// WebView2 makes the window itself, so its later navigations are not checked here.
pub fn open_popup(
    _features: NewWindowFeatures,
    _service: &'static Service,
    _proxy: &EventLoopProxy<Msg>,
) -> NewWindowResponse {
    NewWindowResponse::Allow
}

pub fn purge_popups() {}

/// Popups belong to the WebView2 browser process, which serves only this app.
pub fn close_popups(_window: &Window, shell: &WebView) {
    unsafe extern "system" fn close(hwnd: HWND, browser: LPARAM) -> BOOL {
        let mut process = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, Some(&mut process));
            if process as isize == browser.0 && IsWindowVisible(hwnd).as_bool() {
                let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
        }
        true.into()
    }
    let mut browser = 0;
    // SAFETY: the callback only uses its arguments and does not outlive the call.
    unsafe {
        if shell.webview().BrowserProcessId(&mut browser).is_ok() && browser != 0 {
            let _ = EnumWindows(Some(close), LPARAM(browser as isize));
        }
    }
}

pub fn pick_csv(window: &Window, done: impl Fn(PathBuf) + Send + 'static) {
    let hwnd = window.hwnd();
    thread::spawn(move || {
        let mut path = vec![0u16; 32768];
        let title = HSTRING::from(i18n::text("dialog.pick_csv"));
        let mut dialog = OPENFILENAMEW {
            lStructSize: size_of::<OPENFILENAMEW>() as u32,
            hwndOwner: HWND(hwnd as _),
            lpstrFilter: w!("CSV\0*.csv\0"),
            lpstrTitle: PCWSTR(title.as_ptr()),
            lpstrFile: PWSTR(path.as_mut_ptr()),
            nMaxFile: path.len() as u32,
            Flags: OFN_FILEMUSTEXIST | OFN_HIDEREADONLY | OFN_NOCHANGEDIR,
            ..Default::default()
        };
        // SAFETY: `path` and `title` outlive the call and its length is passed along.
        if unsafe { GetOpenFileNameW(ptr::from_mut(&mut dialog)) }.as_bool() {
            let end = path.iter().position(|&c| c == 0).unwrap_or(path.len());
            done(PathBuf::from(std::ffi::OsString::from_wide(&path[..end])));
        }
    });
}

/// Message boxes do not notice by themselves that a text goes from right to left.
fn reading() -> MESSAGEBOX_STYLE {
    if i18n::current().right_to_left() { MB_RTLREADING | MB_RIGHT } else { MESSAGEBOX_STYLE(0) }
}

/// For when there is no window to show anything in. Waits for the user.
pub fn fatal(title: &str, text: &str) {
    let (title, text) = (HSTRING::from(title), HSTRING::from(text));
    // SAFETY: the strings outlive the call.
    unsafe { MessageBoxW(None, &text, &title, MB_OK | MB_ICONERROR | reading()) };
}

/// Shows a message. `done` receives the index of the chosen button; the first is the default.
/// Windows message boxes have fixed labels, so two buttons become "No" and "Yes".
pub fn ask(
    window: &Window,
    title: &str,
    text: &str,
    buttons: &[&str],
    done: impl Fn(usize) + Send + 'static,
) {
    let hwnd = window.hwnd();
    let style = if buttons.len() > 1 {
        MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING
    } else {
        MB_OK | MB_ICONINFORMATION
    };
    let style = style | reading();
    let (title, text) = (HSTRING::from(title), HSTRING::from(text));
    thread::spawn(move || {
        // SAFETY: the strings outlive the call.
        let answer = unsafe { MessageBoxW(Some(HWND(hwnd as _)), &text, &title, style) };
        done(usize::from(answer == IDYES));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_has_a_language() {
        assert!(!languages().is_empty());
        assert!(languages().iter().all(|name| name.is_ascii() && name.len() >= 2));
    }

    #[test]
    fn windows_tells_how_long_nobody_has_touched_it() {
        assert!(unused_for().is_some_and(|unused| unused < Duration::from_secs(50 * 24 * 60 * 60)));
    }

    #[test]
    fn dpapi_round_trip() {
        let secret = b"hunter2 hunter2";
        let encrypted = dpapi(secret, true).unwrap();
        assert!(!encrypted.windows(7).any(|w| w == b"hunter2"));
        assert_eq!(dpapi(&encrypted, false).unwrap(), secret);
    }

    #[test]
    fn every_shortcut_is_a_known_command() {
        for key in 0..=0xFF {
            for shift in [false, true] {
                if let Some(command) = shortcut(key, shift)
                    && !command.starts_with("slot:")
                {
                    assert!(Msg::parse(&command).is_some(), "{command}");
                }
            }
        }
    }
}
