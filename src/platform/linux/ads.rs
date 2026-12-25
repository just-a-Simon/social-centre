//! Content filters of WebKitGTK. They take the same rules as WebKit on macOS, but `webkit2gtk` has no safe functions
//! for them.
use crate::log;
use gtk::glib::{self, ffi::GError, translate::{ToGlibPtr, from_glib_full}};
use serde_json::json;
use std::{cell::RefCell, ffi::CString, os::unix::ffi::OsStrExt, path::Path, ptr};
use webkit2gtk::UserContentManager;
use webkit2gtk_sys as ffi;

const NAME: &std::ffi::CStr = c"social-centre-ads";

enum Filter {
    /// Pages opened before WebKit has read the rules.
    Waiting(Vec<UserContentManager>),
    /// Never released, as every page needs it.
    Ready(*mut ffi::WebKitUserContentFilter),
    Failed,
}

thread_local! {
    static FILTER: RefCell<Filter> = const { RefCell::new(Filter::Waiting(Vec::new())) };
}

/// Hands the rules to WebKit, which compiles them into files in `folder`. That takes a moment.
pub fn prepare(rules: &str, folder: &Path) {
    let Ok(folder) = CString::new(folder.as_os_str().as_bytes()) else { return FILTER.set(Filter::Failed) };
    let rules = glib::Bytes::from(rules.as_bytes());
    // SAFETY: WebKit copies the path and the name, and holds on to the store and the rules until `compiled` runs.
    unsafe {
        let store = ffi::webkit_user_content_filter_store_new(folder.as_ptr());
        ffi::webkit_user_content_filter_store_save(
            store,
            NAME.as_ptr(),
            rules.to_glib_none().0,
            ptr::null_mut(),
            Some(compiled),
            ptr::null_mut(),
        );
        glib::gobject_ffi::g_object_unref(store.cast());
    }
}

/// Runs on the main thread, from the event loop.
unsafe extern "C" fn compiled(
    store: *mut glib::gobject_ffi::GObject,
    result: *mut gtk::gio::ffi::GAsyncResult,
    _data: glib::ffi::gpointer,
) {
    let mut error: *mut GError = ptr::null_mut();
    // SAFETY: WebKit passes the store and the result that belong together. The filter or the error is ours.
    let list = unsafe { ffi::webkit_user_content_filter_store_save_finish(store.cast(), result, &mut error) };
    let new = if list.is_null() {
        if !error.is_null() {
            // SAFETY: a valid error, which is released here.
            let error: glib::Error = unsafe { from_glib_full(error) };
            log::warn("ads.filter.unavailable", json!({ "error": error.message() }));
        }
        Filter::Failed
    } else {
        Filter::Ready(list)
    };
    let old = FILTER.replace(new);
    if let Filter::Waiting(pages) = old {
        pages.into_iter().for_each(attach);
    }
}

/// Does not cover the windows that the page opens, which are for signing in and calls.
pub fn attach(page: UserContentManager) {
    FILTER.with_borrow_mut(|filter| match filter {
        Filter::Waiting(pages) => pages.push(page),
        // SAFETY: both are valid, and the manager takes a reference of its own.
        Filter::Ready(list) => unsafe { ffi::webkit_user_content_manager_add_filter(page.to_glib_none().0, *list) },
        Filter::Failed => {}
    });
}
