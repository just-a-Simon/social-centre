//! Switching between views, and the data they leave behind.
use crate::{i18n::Problem, log, platform::{Room, child::{PAGE_GAP, PAGE_RADIUS, SLIDE_SECONDS, side}}, services::is_known_domain};
use block2::RcBlock;
use objc2::{MainThreadMarker, msg_send, rc::Retained, runtime::AnyObject, sel};
use objc2_app_kit::{
    NSAnimatablePropertyContainer, NSAnimationContext, NSApplication, NSView, NSWorkspace,
};
use objc2_foundation::{NSArray, NSDate, NSPoint, NSSet, NSString};
use objc2_web_kit::{
    WKWebsiteDataRecord, WKWebsiteDataStore, WKWebsiteDataTypeCookies,
    WKWebsiteDataTypeFetchCache, WKWebsiteDataTypeIndexedDBDatabases,
    WKWebsiteDataTypeLocalStorage, WKWebsiteDataTypeServiceWorkerRegistrations,
};
use std::ptr::NonNull;
use wry::{WebView, WebViewExtMacOS};

const FADE_SECONDS: f64 = 0.16;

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

/// Rounds the corners of a page.
pub fn round(view: &NSView) {
    view.setWantsLayer(true);
    // SAFETY: a view that wants a layer has one, and these are plain setters of `CALayer`.
    unsafe {
        let layer: Option<Retained<AnyObject>> = msg_send![view, layer];
        if let Some(layer) = layer {
            let _: () = msg_send![&*layer, setCornerRadius: PAGE_RADIUS];
            let _: () = msg_send![&*layer, setCornerCurve: &*NSString::from_str("continuous")];
            let _: () = msg_send![&*layer, setMasksToBounds: true];
        }
    }
}

/// WebKit has no media query for this setting.
pub fn reduce_transparency() -> bool {
    NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency()
}

/// Glides the pages down or aside, which uncovers the list or the panel lying under them.
pub fn slide<'a>(views: impl Iterator<Item = &'a WebView>, room: Room) -> bool {
    let views: Vec<_> = views.map(|view| view.webview()).collect();
    let changes = RcBlock::new(move |context: NonNull<NSAnimationContext>| {
        // SAFETY: AppKit passes a valid context for the duration of the call.
        unsafe { context.as_ref() }.setDuration(seconds(SLIDE_SECONDS));
        for view in &views {
            let view: &NSView = view;
            // SAFETY: a plain getter.
            let Some(window) = (unsafe { view.superview() }) else { continue };
            // The origin is the bottom left corner.
            let x = side(window.bounds().size.width) - room.panel;
            view.animator().setFrameOrigin(NSPoint::new(x, PAGE_GAP - room.drawer));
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

/// Everything in which a site can keep someone signed in.
fn stored_types() -> Retained<NSSet<NSString>> {
    // SAFETY: the constants are always available.
    unsafe {
        NSSet::from_slice(&[
            WKWebsiteDataTypeCookies,
            WKWebsiteDataTypeFetchCache,
            WKWebsiteDataTypeIndexedDBDatabases,
            WKWebsiteDataTypeLocalStorage,
            WKWebsiteDataTypeServiceWorkerRegistrations,
        ])
    }
}

/// Sites that have stored something. Other names stand for local files and the like.
fn sites(records: &NSArray<WKWebsiteDataRecord>) -> Vec<(String, Retained<WKWebsiteDataRecord>)> {
    let named = records.iter().map(|record| (unsafe { record.displayName() }.to_string(), record));
    named.filter(|(name, _)| name.contains('.')).collect()
}

/// Deletes the data of all sites. WebKit does not say whether that worked, so look again.
pub fn clear_data(_shell: &WebView, done: impl Fn(Result<(), Problem>) + Send + 'static) {
    let mtm = MainThreadMarker::new().expect("called on the main thread");
    // SAFETY: the store outlives the calls, and WebKit passes a valid array.
    unsafe {
        let store = WKWebsiteDataStore::defaultDataStore(mtm);
        let check = RcBlock::new(move |records: NonNull<NSArray<WKWebsiteDataRecord>>| {
            done(match sites(records.as_ref()).len() {
                0 => Ok(()),
                left => Err(Problem::with("problem.data_left", &[("count", &left.to_string())])),
            });
        });
        let target = store.clone();
        store.removeDataOfTypes_modifiedSince_completionHandler(
            &WKWebsiteDataStore::allWebsiteDataTypes(mtm),
            &NSDate::dateWithTimeIntervalSince1970(0.0),
            &RcBlock::new(move || {
                target.fetchDataRecordsOfTypes_completionHandler(&stored_types(), &check);
            }),
        );
    }
}

/// Deletes what sites outside the services and the user's own sites have stored, for
/// example after following a link.
/// WebKit limits the size of its own network cache.
pub fn forget_strangers(_shell: &WebView, sites_added: Vec<String>) {
    let mtm = MainThreadMarker::new().expect("called on the main thread");
    // SAFETY: the store outlives the calls, and WebKit passes a valid array.
    unsafe {
        let store = WKWebsiteDataStore::defaultDataStore(mtm);
        let types = stored_types();
        let (target, kinds) = (store.clone(), types.clone());
        let handler = RcBlock::new(move |records: NonNull<NSArray<WKWebsiteDataRecord>>| {
            let strangers: Vec<_> = sites(records.as_ref())
                .into_iter()
                .filter(|(name, _)| !is_known_domain(name, &sites_added))
                .map(|(_, record)| record)
                .collect();
            let count = strangers.len();
            if count > 0 {
                target.removeDataOfTypes_forDataRecords_completionHandler(
                    &kinds,
                    &NSArray::from_retained_slice(&strangers),
                    // Not which ones: that would tell where the user has been.
                    &RcBlock::new(move || {
                        log::info("data.strangers.removed", serde_json::json!({ "count": count }));
                    }),
                );
            }
        });
        store.fetchDataRecordsOfTypes_completionHandler(&types, &handler);
    }
}
