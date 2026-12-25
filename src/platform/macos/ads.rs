//! Content rules of WebKit, the way in which Safari's own blockers work: the engine applies them outside the page.
use crate::log;
use block2::RcBlock;
use objc2::{MainThreadMarker, rc::Retained};
use objc2_foundation::{NSError, NSString};
use objc2_web_kit::{WKContentRuleList, WKContentRuleListStore, WKUserContentController};
use serde_json::json;
use std::cell::RefCell;

const NAME: &str = "social-centre-ads";

enum Filter {
    /// Pages opened before WebKit has read the rules.
    Waiting(Vec<Retained<WKUserContentController>>),
    Ready(Retained<WKContentRuleList>),
    Failed,
}

thread_local! {
    static FILTER: RefCell<Filter> = const { RefCell::new(Filter::Waiting(Vec::new())) };
}

/// Hands the rules to WebKit, which takes a moment to compile them.
pub fn prepare(rules: &str) {
    let mtm = MainThreadMarker::new().expect("called on the main thread");
    let done = RcBlock::new(|list: *mut WKContentRuleList, error: *mut NSError| {
        // SAFETY: WebKit passes a valid list or a valid error, on the main thread.
        let (list, error) = unsafe { (Retained::retain(list), error.as_ref()) };
        FILTER.with_borrow_mut(|filter| {
            let new = match &list {
                Some(list) => Filter::Ready(list.clone()),
                None => {
                    let code = error.map(|error| error.code());
                    log::warn("ads.filter.unavailable", json!({ "code": code }));
                    Filter::Failed
                }
            };
            if let (Filter::Waiting(pages), Some(list)) = (std::mem::replace(filter, new), list) {
                for page in pages {
                    // SAFETY: a plain setter, on the main thread.
                    unsafe { page.addContentRuleList(&list) };
                }
            }
        });
    });
    // SAFETY: called on the main thread; WebKit copies the strings and the block.
    unsafe {
        let Some(store) = WKContentRuleListStore::defaultStore(mtm) else {
            FILTER.set(Filter::Failed);
            return log::warn("ads.filter.unavailable", json!({ "code": null }));
        };
        store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
            Some(&NSString::from_str(NAME)),
            Some(&NSString::from_str(rules)),
            Some(&done),
        );
    }
}

/// Also covers the windows that the page opens, as they share its controller.
pub fn attach(page: Retained<WKUserContentController>) {
    FILTER.with_borrow_mut(|filter| match filter {
        Filter::Waiting(pages) => pages.push(page),
        // SAFETY: a plain setter, on the main thread.
        Filter::Ready(list) => unsafe { page.addContentRuleList(list) },
        Filter::Failed => {}
    });
}
