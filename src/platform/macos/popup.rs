//! Popup windows for sign-in flows and calls.
//!
//! wry can open popups by itself, but those ignore `window.close()` and lose the
//! user agent, which leaves "Sign in with…" windows hanging after a successful login.
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained,
    runtime::ProtocolObject,
};
use objc2_app_kit::{NSBackingStoreType, NSWindow, NSWindowDelegate, NSWindowStyleMask};
use objc2_foundation::{
    NSNotification, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString,
};
use objc2_web_kit::{WKNavigation, WKNavigationDelegate, WKUIDelegate, WKWebView};
use std::cell::{Cell, RefCell};
use crate::{log, services::{Service, host_of}};
use serde_json::json;
use tao::window::Window;
use wry::{NewWindowFeatures, WebView};

struct Ivars {
    service: &'static Service,
    closed: Cell<bool>,
    on_close: Box<dyn Fn()>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Ivars]
    struct PopupDelegate;

    unsafe impl NSObjectProtocol for PopupDelegate {}

    unsafe impl NSWindowDelegate for PopupDelegate {
        #[unsafe(method(windowWillClose:))]
        fn will_close(&self, notification: &NSNotification) {
            if let Some(window) = notification.object().and_then(|o| o.downcast::<NSWindow>().ok()) {
                super::passkey::cancel_for(&window);
            }
            self.ivars().closed.set(true);
            (self.ivars().on_close)();
        }
    }

    unsafe impl WKNavigationDelegate for PopupDelegate {
        /// Windows may open empty and go elsewhere later; only sign-in and the service stay.
        #[unsafe(method(webView:didCommitNavigation:))]
        fn did_commit(&self, webview: &WKWebView, _navigation: Option<&WKNavigation>) {
            let url = unsafe { webview.URL() }.and_then(|url| url.absoluteString());
            let service = self.ivars().service;
            if let Some(url) = url.map(|url| url.to_string()).filter(|url| !service.allows(url))
                && let Some(window) = webview.window()
            {
                log::info("popup.strayed", json!({ "service": service.id, "host": host_of(&url) }));
                window.close();
            }
        }
    }

    unsafe impl WKUIDelegate for PopupDelegate {
        /// The page called `window.close()`.
        #[unsafe(method(webViewDidClose:))]
        fn did_close(&self, webview: &WKWebView) {
            if let Some(window) = webview.window() {
                window.close();
            }
        }
    }
);

struct Popup {
    window: Retained<NSWindow>,
    webview: Retained<WKWebView>,
    delegate: Retained<PopupDelegate>,
}

thread_local! {
    static POPUPS: RefCell<Vec<Popup>> = const { RefCell::new(Vec::new()) };
}

/// `on_close` must arrange for [`purge`] to run later: the popup cannot be
/// released from inside its own delegate callback.
pub fn open(
    features: NewWindowFeatures,
    service: &'static Service,
    user_agent: &str,
    on_close: impl Fn() + 'static,
) -> Retained<WKWebView> {
    let mtm = MainThreadMarker::new().expect("popups are opened on the main thread");
    let (width, height) = features
        .size
        .map_or((600.0, 720.0), |s| (s.width.max(360.0), s.height.max(400.0)));
    let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(width, height));
    let style = NSWindowStyleMask::Titled
        | NSWindowStyleMask::Closable
        | NSWindowStyleMask::Miniaturizable
        | NSWindowStyleMask::Resizable;
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm),
            frame,
            style,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    // SAFETY: the window is owned by `POPUPS`, so AppKit must not release it too.
    unsafe { window.setReleasedWhenClosed(false) };
    let webview = unsafe {
        WKWebView::initWithFrame_configuration(
            WKWebView::alloc(mtm),
            frame,
            &features.opener.target_configuration,
        )
    };
    let delegate = PopupDelegate::alloc(mtm)
        .set_ivars(Ivars { service, closed: Cell::new(false), on_close: Box::new(on_close) });
    let delegate: Retained<PopupDelegate> = unsafe { msg_send![super(delegate), init] };
    unsafe {
        webview.setCustomUserAgent(Some(&NSString::from_str(user_agent)));
        webview.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        webview.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    }
    window.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    window.setTitle(&NSString::from_str("Social Centre"));
    window.setContentView(Some(&webview));
    window.center();
    window.makeKeyAndOrderFront(None);
    POPUPS.with_borrow_mut(|p| p.push(Popup { window, webview: webview.clone(), delegate }));
    webview
}

/// Releases popups that have been closed.
pub fn purge() {
    let closed: Vec<Popup> = POPUPS.with_borrow_mut(|p| {
        p.extract_if(.., |popup| popup.delegate.ivars().closed.get()).collect()
    });
    for popup in closed {
        popup.window.setDelegate(None);
        popup.webview.removeFromSuperview();
    }
}

pub fn close_all(_window: &Window, _shell: &WebView) {
    super::passkey::cancel();
    let windows: Vec<_> = POPUPS.with_borrow(|p| p.iter().map(|p| p.window.clone()).collect());
    for window in windows {
        window.close();
    }
}
