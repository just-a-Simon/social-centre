//! Native, non-blocking dialogs.
use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn, NSModalResponse, NSModalResponseOK, NSOpenPanel, NSWindow};
use objc2_foundation::{NSArray, NSString};
use std::{path::PathBuf, process::Command};
use tao::{platform::macos::WindowExtMacOS, window::Window};

pub fn pick_csv(_window: &Window, done: impl Fn(PathBuf) + Send + 'static) {
    let panel = NSOpenPanel::openPanel(main_thread());
    panel.setMessage(Some(&NSString::from_str(
        "Wybierz plik CSV z hasłami wyeksportowany z przeglądarki lub aplikacji Hasła",
    )));
    // The replacement needs another framework binding just to say "csv".
    #[allow(deprecated)]
    panel.setAllowedFileTypes(Some(&NSArray::from_retained_slice(&[NSString::from_str("csv")])));
    let keep = panel.clone();
    panel.beginWithCompletionHandler(&RcBlock::new(move |response: NSModalResponse| {
        if response == NSModalResponseOK
            && let Some(path) = keep.URLs().firstObject().and_then(|url| url.path())
        {
            done(PathBuf::from(path.to_string()));
        }
    }));
}

/// Shows a sheet. `done` receives the index of the chosen button; the first is the default.
pub fn ask(
    window: &Window,
    title: &str,
    text: &str,
    buttons: &[&str],
    done: impl Fn(usize) + Send + 'static,
) {
    let alert = NSAlert::new(main_thread());
    alert.setMessageText(&NSString::from_str(title));
    alert.setInformativeText(&NSString::from_str(text));
    for button in buttons {
        alert.addButtonWithTitle(&NSString::from_str(button));
    }
    let handler = RcBlock::new(move |response: NSModalResponse| {
        done(usize::try_from(response - NSAlertFirstButtonReturn).unwrap_or(0));
    });
    // SAFETY: tao returns its own live NSWindow.
    let window = unsafe { &*window.ns_window().cast::<NSWindow>() };
    alert.beginSheetModalForWindow_completionHandler(window, Some(&handler));
}

/// For when there is no window to show anything in. Waits for the user. Another process shows
/// it, because ours would run the event loop of tao, which panics once `main` has let go of it.
pub fn fatal(title: &str, text: &str) {
    // The texts are arguments, not parts of the script.
    let script = "on run {title, details}\ndisplay alert title message details as critical\nend run";
    let _ = Command::new("/usr/bin/osascript").args(["-e", script, title, text]).status();
}

fn main_thread() -> MainThreadMarker {
    MainThreadMarker::new().expect("dialogs are shown on the main thread")
}
