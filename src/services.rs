//! Catalogue of supported services and the URL rules that go with them.
use url::Url;

pub struct Service {
    pub id: &'static str,
    pub name: &'static str,
    pub home: &'static str,
    /// Domains (including subdomains) that belong to the service.
    domains: &'static [&'static str],
    pub icon: &'static str,
    pub color: &'static str,
    /// Keep running at full speed while hidden (calls, incoming messages).
    pub keep_alive: bool,
    /// Runs on the service's pages; Messenger uses it to draw its own view.
    pub script: Option<&'static str>,
}

pub const SERVICES: &[Service] = &[
    Service {
        id: "messenger",
        name: "Messenger",
        // messenger.com was retired in April 2026; web chat lives on facebook.com.
        home: "https://www.facebook.com/messages/",
        domains: &["facebook.com", "messenger.com"],
        icon: include_str!("ui/icons/messenger.svg"),
        color: "#a855f7",
        keep_alive: true,
        script: Some(include_str!("ui/messenger.js")),
    },
    Service {
        id: "facebook",
        name: "Facebook",
        home: "https://www.facebook.com/",
        domains: &["facebook.com"],
        icon: include_str!("ui/icons/facebook.svg"),
        color: "#1877f2",
        keep_alive: false,
        script: None,
    },
    Service {
        id: "instagram",
        name: "Instagram",
        home: "https://www.instagram.com/",
        domains: &["instagram.com"],
        icon: include_str!("ui/icons/instagram.svg"),
        color: "#e1306c",
        keep_alive: false,
        script: None,
    },
    Service {
        id: "x",
        name: "X (Twitter)",
        home: "https://x.com/home",
        domains: &["x.com", "twitter.com"],
        icon: include_str!("ui/icons/x.svg"),
        color: "#3f4550",
        keep_alive: false,
        script: None,
    },
    Service {
        id: "tiktok",
        name: "TikTok",
        home: "https://www.tiktok.com/",
        domains: &["tiktok.com"],
        icon: include_str!("ui/icons/tiktok.svg"),
        color: "#fe2c55",
        keep_alive: false,
        script: None,
    },
];

/// Hosts that sign-in flows open in a popup which must stay connected to its opener.
const AUTH_HOSTS: &[&str] = &["accounts.google.com", "appleid.apple.com"];

/// Hosts that only redirect to external sites.
const LINK_SHIMS: &[&str] = &["l.facebook.com", "lm.facebook.com", "l.instagram.com"];

/// Path prefixes of sign-in pages, which are not worth restoring.
const TRANSIENT_PATHS: &[&str] = &[
    "/login", "/logout", "/checkpoint", "/two_step_verification", "/two_factor", "/accounts/",
    "/challenge", "/i/flow", "/oauth", "/dialog", "/recover",
];

fn in_domain(host: &str, domain: &str) -> bool {
    host == domain
        || host
            .strip_suffix(domain)
            .is_some_and(|prefix| prefix.ends_with('.'))
}

impl Service {
    pub fn owns_host(&self, host: &str) -> bool {
        self.domains.iter().any(|d| in_domain(host, d))
    }

    /// Whether `url` is a place inside the service the user would want to come back to.
    pub fn is_restorable(&self, url: &str) -> bool {
        let Ok(url) = Url::parse(url) else { return false };
        let Some(host) = url.host_str() else { return false };
        let path = url.path();
        url.scheme() == "https"
            && self.owns_host(host)
            && !LINK_SHIMS.contains(&host)
            && !TRANSIENT_PATHS.iter().any(|p| path.starts_with(p))
            // Facebook and Messenger share a domain; don't let one restore into the other.
            && (self.id != "messenger" || path.starts_with("/messages"))
    }
}

#[derive(Debug, PartialEq)]
pub enum NewWindow {
    /// Open inside the app, connected to the page that asked for it.
    Popup,
    /// Hand over to the default browser.
    Browser,
    Block,
}

pub fn classify_new_window(url: &str) -> NewWindow {
    // Pages often open an empty window first and navigate it afterwards.
    if url.is_empty() || url == "about:blank" {
        return NewWindow::Popup;
    }
    let Ok(url) = Url::parse(url) else { return NewWindow::Block };
    if !matches!(url.scheme(), "https" | "http") {
        return NewWindow::Block;
    }
    let host = url.host_str().unwrap_or_default();
    let internal = url.scheme() == "https"
        && !LINK_SHIMS.contains(&host)
        && (AUTH_HOSTS.contains(&host)
            || SERVICES.iter().any(|s| s.owns_host(host)));
    if internal { NewWindow::Popup } else { NewWindow::Browser }
}

/// Unread count from titles such as "(3) Messenger" or "(20+) Facebook".
pub fn unread_from_title(title: &str) -> Option<&str> {
    let (count, _) = title.trim_start().strip_prefix('(')?.split_once(')')?;
    let digits = count.strip_suffix('+').unwrap_or(count);
    (!digits.is_empty() && digits != "0" && digits.bytes().all(|b| b.is_ascii_digit()))
        .then_some(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn service(id: &str) -> &'static Service {
        SERVICES.iter().find(|s| s.id == id).unwrap()
    }

    #[test]
    fn restores_conversations_but_not_login_pages() {
        let m = service("messenger");
        assert!(m.is_restorable("https://www.facebook.com/messages/t/12345"));
        assert!(!m.is_restorable("https://www.facebook.com/some.profile"));
        assert!(!m.is_restorable("https://www.facebook.com/login.php?next=x"));
        assert!(service("instagram").is_restorable("https://www.instagram.com/direct/t/1/"));
        assert!(!service("x").is_restorable("https://x.com/i/flow/login"));
    }

    #[test]
    fn rejects_lookalike_and_insecure_urls() {
        let x = service("x");
        assert!(x.is_restorable("https://x.com/home"));
        assert!(!x.is_restorable("https://netflix.com/home"));
        assert!(!x.is_restorable("http://x.com/home"));
        assert!(!x.is_restorable("https://x.com.evil.test/home"));
        assert!(!x.is_restorable("about:blank"));
    }

    #[test]
    fn every_home_page_is_restorable() {
        for s in SERVICES {
            assert!(s.is_restorable(s.home), "{}", s.id);
        }
    }

    #[test]
    fn new_windows_go_to_the_right_place() {
        use NewWindow::*;
        assert_eq!(classify_new_window("about:blank"), Popup);
        assert_eq!(classify_new_window("https://accounts.google.com/o/oauth2"), Popup);
        assert_eq!(classify_new_window("https://www.facebook.com/groupcall/x"), Popup);
        assert_eq!(classify_new_window("https://l.facebook.com/l.php?u=x"), Browser);
        assert_eq!(classify_new_window("https://example.com/"), Browser);
        assert_eq!(classify_new_window("file:///etc/passwd"), Block);
        assert_eq!(classify_new_window("javascript:alert(1)"), Block);
    }

    #[test]
    fn reads_unread_count() {
        assert_eq!(unread_from_title("(3) Messenger"), Some("3"));
        assert_eq!(unread_from_title("(20+) Facebook"), Some("20+"));
        assert_eq!(unread_from_title("(0) X"), None);
        assert_eq!(unread_from_title("(new) post"), None);
        assert_eq!(unread_from_title("Instagram"), None);
    }
}
