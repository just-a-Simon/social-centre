//! The language of the user, and of what the system shows in the name of the app.
use objc2_foundation::{NSArray, NSLocale, NSString, NSUserDefaults, ns_string};

/// Those that the user prefers, first one first.
pub fn languages() -> Vec<String> {
    NSLocale::preferredLanguages().iter().map(|tag| tag.to_string()).collect()
}

/// Lets the system's own parts, such as the panel for choosing a file, follow from the next start on.
/// This is where macOS keeps a language chosen for one app in System Settings.
pub fn use_language(tag: &str) {
    let tags = NSArray::from_retained_slice(&[NSString::from_str(tag)]);
    // SAFETY: a list of texts is what the system expects under this name.
    unsafe { NSUserDefaults::standardUserDefaults().setObject_forKey(Some(&tags), ns_string!("AppleLanguages")) };
}
