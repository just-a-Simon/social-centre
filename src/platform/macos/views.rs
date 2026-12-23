//! Switching between views, and the data they leave behind.
use crate::services::is_known_domain;
use block2::RcBlock;
use objc2::{MainThreadMarker, rc::Retained, sel};
use objc2_app_kit::{
    NSAnimatablePropertyContainer, NSAnimationContext, NSApplication, NSView, NSWorkspace,
};
use objc2_foundation::{NSArray, NSPoint, NSSet};
use objc2_web_kit::{
    WKWebsiteDataRecord, WKWebsiteDataStore, WKWebsiteDataTypeCookies,
    WKWebsiteDataTypeFetchCache, WKWebsiteDataTypeIndexedDBDatabases,
    WKWebsiteDataTypeLocalStorage, WKWebsiteDataTypeServiceWorkerRegistrations,
};
use std::ptr::NonNull;
use wry::{WebView, WebViewExtMacOS};

const FADE_SECONDS: f64 = 0.16;
const SLIDE_SECONDS: f64 = 0.24;

/// Fades from one view to the other. The lower one stays opaque, so the window behind them
/// never shows through. `covered` runs when the old view can no longer be seen.
pub fn show_instead(old: Option<&WebView>, new: &WebView, covered: impl Fn() + 'static) {
    let new = new.webview();
    let new: &NSView = &new;
    let Some(old) = old else {
        new.setAlphaValue(1.0);
        return new.setHidden(false);
    };
    let old = old.webview();
    let old: &NSView = &old;
    let place = |view: &NSView| {
        unsafe { view.superview() }
            .and_then(|parent| parent.subviews().iter().position(|v| std::ptr::eq(&*v, view)))
    };
    let (view, alpha) = if place(new) > place(old) {
        if new.isHidden() {
            new.setAlphaValue(0.0);
        }
        (new, 1.0)
    } else {
        new.setAlphaValue(1.0);
        (old, 0.0)
    };
    new.setHidden(false);
    let view: Retained<NSView> = view.into();
    let changes = RcBlock::new(move |context: NonNull<NSAnimationContext>| {
        // SAFETY: AppKit passes a valid context for the duration of the call.
        unsafe { context.as_ref() }.setDuration(seconds(FADE_SECONDS));
        view.animator().setAlphaValue(alpha);
    });
    let done = RcBlock::new(covered);
    NSAnimationContext::runAnimationGroup_completionHandler(&changes, Some(&done));
}

fn seconds(normally: f64) -> f64 {
    let reduce = NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion();
    if reduce { 0.0 } else { normally }
}

/// Glides the pages down by `drawer`, which uncovers the list lying under them.
pub fn slide<'a>(views: impl Iterator<Item = &'a WebView>, drawer: f64) -> bool {
    let views: Vec<_> = views.map(|view| view.webview()).collect();
    let changes = RcBlock::new(move |context: NonNull<NSAnimationContext>| {
        // SAFETY: AppKit passes a valid context for the duration of the call.
        unsafe { context.as_ref() }.setDuration(seconds(SLIDE_SECONDS));
        for view in &views {
            let view: &NSView = view;
            // The origin is the bottom left corner.
            view.animator().setFrameOrigin(NSPoint::new(0.0, -drawer));
        }
    });
    NSAnimationContext::runAnimationGroup_completionHandler(&changes, None);
    true
}

/// Goes to whatever has the keyboard, which may also be a sign-in window.
pub fn select_all(_view: &WebView) {
    let mtm = MainThreadMarker::new().expect("called on the main thread");
    // SAFETY: `selectAll:` is a standard action that takes the sender.
    unsafe { NSApplication::sharedApplication(mtm).sendAction_to_from(sel!(selectAll:), None, None) };
}

/// Deletes what sites outside the services have stored, for example after following a link.
/// WebKit limits the size of its own network cache.
pub fn forget_strangers(_shell: &WebView) {
    let mtm = MainThreadMarker::new().expect("called on the main thread");
    // SAFETY: the constants are always available, and the store outlives the calls.
    unsafe {
        let store = WKWebsiteDataStore::defaultDataStore(mtm);
        let types = NSSet::from_slice(&[
            WKWebsiteDataTypeCookies,
            WKWebsiteDataTypeFetchCache,
            WKWebsiteDataTypeIndexedDBDatabases,
            WKWebsiteDataTypeLocalStorage,
            WKWebsiteDataTypeServiceWorkerRegistrations,
        ]);
        let (target, kinds) = (store.clone(), types.clone());
        let handler = RcBlock::new(move |records: NonNull<NSArray<WKWebsiteDataRecord>>| {
            let strangers: Vec<_> = records
                .as_ref()
                .iter()
                .filter(|record| {
                    let name = record.displayName().to_string();
                    // Other names stand for local files and the like.
                    name.contains('.') && !is_known_domain(&name)
                })
                .collect();
            if !strangers.is_empty() {
                target.removeDataOfTypes_forDataRecords_completionHandler(
                    &kinds,
                    &NSArray::from_retained_slice(&strangers),
                    &RcBlock::new(|| {}),
                );
            }
        });
        store.fetchDataRecordsOfTypes_completionHandler(&types, &handler);
    }
}
