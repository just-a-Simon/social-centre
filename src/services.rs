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
    script: Option<&'static str>,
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

/// Hosts of other companies that sign-in flows lead through.
const AUTH_HOSTS: &[&str] = &["accounts.google.com", "appleid.apple.com"];

/// Where Messenger and Facebook keep files sent in chats.
const FILE_HOST: &str = "cdn.fbsbx.com";

/// Hosts that only redirect to external sites.
const LINK_SHIMS: &[&str] = &["l.facebook.com", "lm.facebook.com", "l.instagram.com"];

/// Path prefixes of sign-in pages. They are not worth restoring, and any service may lead
/// to them, for example to sign in to Instagram with Facebook.
const TRANSIENT_PATHS: &[&str] = &[
    "/login", "/logout", "/checkpoint", "/two_step_verification", "/two_factor", "/accounts/",
    "/challenge", "/i/flow", "/i/oauth2", "/oauth", "/oidc", "/dialog", "/recover", "/privacy/consent",
];

/// Calls, which Messenger opens in a window of their own.
const CALL_PATHS: &[&str] = &["/groupcall", "/videocall", "/call/"];

fn is_sign_in(path: &str) -> bool {
    // Facebook puts a version first: /v21.0/dialog/oauth
    TRANSIENT_PATHS.iter().any(|p| path.starts_with(p)) || path.contains("/dialog/oauth")
}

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
            && !is_sign_in(path)
            // Facebook and Messenger share a domain; don't let one restore into the other.
            && (self.id != "messenger" || path.starts_with("/messages"))
    }

    /// Whether the service may show `url`: its own pages and whatever signing in needs.
    /// Everything else would lead out of the service.
    pub fn allows(&self, url: &str) -> bool {
        // Pages often open an empty window first and navigate it afterwards.
        if url.is_empty() || url.starts_with("about:") {
            return true;
        }
        let Ok(url) = Url::parse(url) else { return false };
        let Some(host) = url.host_str() else { return false };
        if url.scheme() != "https" || LINK_SHIMS.contains(&host) {
            return false;
        }
        AUTH_HOSTS.contains(&host)
            || (SERVICES.iter().any(|s| s.owns_host(host)) && is_sign_in(url.path()))
            || match self.id {
                // The rest of Facebook is left by `messenger.js`, which knows whether
                // someone is signed in: the sign-in form can be on any page.
                "messenger" => host == "www.facebook.com",
                _ => self.owns_host(host),
            }
    }

    /// What to do when a page asks for a new window.
    pub fn new_window(&self, url: &str) -> NewWindow {
        let target = Url::parse(url).ok();
        // Links to files may go through a redirect.
        let target = target.map(|url| {
            let shim = url.host_str().is_some_and(|host| LINK_SHIMS.contains(&host));
            let inner = url.query_pairs().find(|(key, _)| shim && key == "u");
            inner.and_then(|(_, u)| Url::parse(&u).ok()).unwrap_or(url)
        });
        if let Some(file) = &target
            && file.scheme() == "https"
            && file.host_str() == Some(FILE_HOST)
        {
            return NewWindow::Download(file.to_string());
        }
        let inside = self.id != "messenger"
            || target.is_none_or(|url| {
                let path = url.path();
                url.host_str() != Some("www.facebook.com")
                    || is_sign_in(path)
                    || CALL_PATHS.iter().any(|p| path.starts_with(p))
            });
        if inside && self.allows(url) { NewWindow::Popup } else { NewWindow::Block }
    }

    pub fn init_script(&self) -> Option<String> {
        let paths: Vec<_> = TRANSIENT_PATHS.iter().chain(CALL_PATHS).collect();
        self.script.map(|script| script.replace("/*PATHS*/[]", &serde_json::json!(paths).to_string()))
    }
}

#[derive(Debug, PartialEq)]
pub enum NewWindow {
    /// Open inside the app, connected to the page that asked for it.
    Popup,
    /// A file from a chat: save it.
    Download(String),
    /// It would lead out of the service.
    Block,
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
    fn new_windows_stay_inside_the_service() {
        use NewWindow::*;
        let (m, x) = (service("messenger"), service("x"));
        assert_eq!(m.new_window("about:blank"), Popup);
        assert_eq!(m.new_window(""), Popup);
        assert_eq!(m.new_window("https://www.facebook.com/groupcall/x"), Popup);
        assert_eq!(m.new_window("https://www.facebook.com/some.profile"), Block);
        assert_eq!(m.new_window("https://www.facebook.com/"), Block);
        assert_eq!(x.new_window("https://accounts.google.com/o/oauth2"), Popup);
        assert_eq!(x.new_window("https://x.com/someone"), Popup);
        for url in ["https://example.com/", "https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com",
                    "http://x.com/", "file:///etc/passwd", "javascript:alert(1)"] {
            assert_eq!(m.new_window(url), Block, "{url}");
            assert_eq!(x.new_window(url), Block, "{url}");
        }
    }

    #[test]
    fn files_from_chats_are_downloaded() {
        let file = "https://cdn.fbsbx.com/v/a.pdf?dl=1";
        let shim = "https://l.facebook.com/l.php?u=https%3A%2F%2Fcdn.fbsbx.com%2Fv%2Fa.pdf%3Fdl%3D1&h=x";
        let m = service("messenger");
        assert_eq!(m.new_window(file), NewWindow::Download(file.into()));
        assert_eq!(m.new_window(shim), NewWindow::Download(file.into()));
        assert_eq!(m.new_window("https://cdn.fbsbx.com.evil.test/a"), NewWindow::Block);
    }

    #[test]
    fn pages_stay_inside_the_service_except_for_signing_in() {
        for s in SERVICES {
            assert!(s.allows(s.home), "{}", s.id);
            assert!(s.allows("https://accounts.google.com/v3/signin"), "{}", s.id);
            assert!(s.allows("https://appleid.apple.com/auth/authorize"), "{}", s.id);
            assert!(s.allows("https://www.facebook.com/v21.0/dialog/oauth?x=1"), "{}", s.id);
            assert!(!s.allows("https://example.com/"), "{}", s.id);
            assert!(!s.allows("https://example.com/login"), "{}", s.id);
            assert!(!s.allows("https://l.facebook.com/l.php?u=x"), "{}", s.id);
        }
        assert!(!service("instagram").allows("https://www.facebook.com/some.profile"));
        assert!(!service("tiktok").allows("https://x.com/home"));
        assert!(!service("messenger").allows("https://business.facebook.com/"));
        assert!(service("facebook").allows("https://business.facebook.com/"));
    }

    #[test]
    fn messenger_script_gets_the_paths() {
        let script = service("messenger").init_script().unwrap();
        assert!(script.contains("[\"/login\","));
        assert!(service("x").init_script().is_none());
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
