//! WebView2 has no list of rules, so it asks the app about each request to an address that looks like an advert.
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL, ICoreWebView2_22,
    },
    WebResourceRequestedEventHandler, take_pwstr,
};
use windows::core::{HSTRING, Interface, PWSTR, Result, w};
use wry::{WebView, WebViewExtWindows};

/// Has to run before the first page loads. Does not cover the windows that the page opens.
/// `patterns` pick the requests to ask about, and `is_ad` decides.
pub fn attach(
    view: &WebView,
    patterns: impl Iterator<Item = String>,
    is_ad: impl Fn(&str) -> bool + 'static,
) -> Result<()> {
    let (page, environment) = (view.webview(), view.environment());
    let answer = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut url = PWSTR::null();
        // SAFETY: a plain getter; `take_pwstr` releases the text.
        let url = unsafe {
            args.Request()?.Uri(&mut url)?;
            take_pwstr(url)
        };
        // Without an answer the request goes on as usual.
        if is_ad(&url) {
            // SAFETY: called on the thread that owns the web view.
            unsafe { args.SetResponse(&environment.CreateWebResourceResponse(None, 403, w!("Blocked"), w!(""))?)? };
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: called on the thread that owns the web view.
    unsafe {
        page.add_WebResourceRequested(&answer, &mut token)?;
        // Older versions of WebView2 do not tell about frames of other sites.
        let newer = page.cast::<ICoreWebView2_22>();
        for pattern in patterns {
            let pattern = HSTRING::from(pattern);
            match &newer {
                Ok(page) => page.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    &pattern,
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?,
                Err(_) => page.AddWebResourceRequestedFilter(&pattern, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
            }
        }
    }
    Ok(())
}
