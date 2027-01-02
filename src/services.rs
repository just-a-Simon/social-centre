//! Catalogue of services, sites added by the user, and the URL rules that go with them.
use crate::{i18n, options::{self, Choice}};
use serde_json::json;
use std::sync::RwLock;
use url::Url;

pub struct Service {
    pub id: &'static str,
    pub name: &'static str,
    /// Heading in the list of apps, by the name of its text.
    pub category: &'static str,
    pub home: &'static str,
    /// Domains (including subdomains) that belong to the service.
    pub domains: &'static [&'static str],
    pub icon: &'static str,
    pub color: &'static str,
    /// The colours of its icon, as the stops of a gradient in CSS.
    pub look: &'static str,
    /// Keep running at full speed while hidden (calls, incoming messages).
    pub keep_alive: bool,
    /// Runs on the service's pages; Messenger and Instagram use it to draw their chats, with
    /// `CHATS_VIEW` in it, and Telegram only to tell its unread ones.
    script: Option<&'static str>,
    /// Reads the unread count from the page: text, or null when the page does not say.
    /// Without it the count comes from the page title.
    pub unread: Option<&'static str>,
    /// Where the unread chats can be read, by `readUnread` in its `script`.
    pub inbox: Option<Inbox>,
}

pub struct Inbox {
    /// The page with the list of chats. Opening it marks nothing as read.
    pub home: &'static str,
    /// How the path of every chat begins, with what follows "#" in an address.
    chats: &'static [&'static str],
}

/// Draws the chats of Messenger and Instagram.
const CHATS_VIEW: &str = include_str!("ui/chats.js");
/// What `CHATS_VIEW` and Telegram share for the copies of conversations.
const ARCHIVE: &str = include_str!("ui/archive.js");

const CHATS: &str = "chats";
const SOCIAL: &str = "social";
const VIDEO: &str = "video";
const ADDED: &str = "added";

/// In the order in which the list of apps shows them.
pub const CATEGORIES: &[&str] = &[CHATS, SOCIAL, VIDEO, ADDED];

pub const SERVICES: &[Service] = &[
    Service {
        id: "messenger",
        name: "Messenger",
        category: CHATS,
        // messenger.com was retired in April 2026; web chat lives on facebook.com.
        home: "https://www.facebook.com/messages/",
        domains: &["facebook.com", "messenger.com"],
        icon: include_str!("ui/icons/messenger.svg"),
        color: "#a855f7",
        look: "#0a7cff, #a033ff 60%, #ff5280",
        keep_alive: true,
        script: Some(include_str!("ui/messenger.js")),
        unread: Some(include_str!("ui/unread-messenger.js")),
        inbox: Some(Inbox { home: "https://www.facebook.com/messages/", chats: &["/messages/"] }),
    },
    Service {
        id: "facebook",
        name: "Facebook",
        category: SOCIAL,
        home: "https://www.facebook.com/",
        domains: &["facebook.com"],
        icon: include_str!("ui/icons/facebook.svg"),
        color: "#1877f2",
        look: "#2d88ff, #0b5ed7",
        keep_alive: false,
        script: None,
        // The title counts chats too, and those belong to Messenger.
        unread: Some(include_str!("ui/unread-facebook.js")),
        inbox: None,
    },
    Service {
        id: "instagram",
        name: "Instagram",
        category: SOCIAL,
        home: "https://www.instagram.com/",
        domains: &["instagram.com"],
        icon: include_str!("ui/icons/instagram.svg"),
        color: "#e1306c",
        look: "#f58529, #dd2a7b 50%, #8134af",
        keep_alive: false,
        script: Some(include_str!("ui/instagram.js")),
        unread: None,
        inbox: Some(Inbox { home: "https://www.instagram.com/direct/inbox/", chats: &["/direct/t/"] }),
    },
    Service {
        id: "x",
        name: "X (Twitter)",
        category: SOCIAL,
        home: "https://x.com/home",
        domains: &["x.com", "twitter.com"],
        icon: include_str!("ui/icons/x.svg"),
        color: "#3f4550",
        look: "#4b5563, #111418",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "tiktok",
        name: "TikTok",
        category: VIDEO,
        home: "https://www.tiktok.com/",
        domains: &["tiktok.com"],
        icon: include_str!("ui/icons/tiktok.svg"),
        color: "#fe2c55",
        look: "#1fa9a5, #16161a 45%, #fe2c55",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "whatsapp",
        name: "WhatsApp",
        category: CHATS,
        home: "https://web.whatsapp.com/",
        domains: &["whatsapp.com"],
        icon: include_str!("ui/icons/whatsapp.svg"),
        color: "#1fa855",
        look: "#1fa855, #0b6b4f",
        keep_alive: true,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "discord",
        name: "Discord",
        category: CHATS,
        home: "https://discord.com/channels/@me",
        domains: &["discord.com"],
        icon: include_str!("ui/icons/discord.svg"),
        color: "#5865f2",
        look: "#7983f5, #4752c4",
        keep_alive: true,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "threads",
        name: "Threads",
        category: SOCIAL,
        home: "https://www.threads.com/",
        domains: &["threads.com", "threads.net"],
        icon: include_str!("ui/icons/threads.svg"),
        color: "#52525b",
        look: "#71717a, #18181b",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "linkedin",
        name: "LinkedIn",
        category: SOCIAL,
        home: "https://www.linkedin.com/feed/",
        domains: &["linkedin.com"],
        icon: include_str!("ui/icons/linkedin.svg"),
        color: "#0a66c2",
        look: "#1b7fd4, #084d92",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "reddit",
        name: "Reddit",
        category: SOCIAL,
        home: "https://www.reddit.com/",
        domains: &["reddit.com"],
        icon: include_str!("ui/icons/reddit.svg"),
        color: "#ff4500",
        look: "#ff6a33, #d93a00",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "youtube",
        name: "YouTube",
        category: VIDEO,
        home: "https://www.youtube.com/",
        domains: &["youtube.com"],
        icon: include_str!("ui/icons/youtube.svg"),
        color: "#e00000",
        look: "#ff3b30, #b80000",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "pinterest",
        name: "Pinterest",
        category: SOCIAL,
        home: "https://www.pinterest.com/",
        domains: &["pinterest.com"],
        icon: include_str!("ui/icons/pinterest.svg"),
        color: "#bd081c",
        look: "#e0304a, #8f0612",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "twitch",
        name: "Twitch",
        category: VIDEO,
        home: "https://www.twitch.tv/",
        domains: &["twitch.tv"],
        icon: include_str!("ui/icons/twitch.svg"),
        color: "#9146ff",
        look: "#a970ff, #6b2fd0",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "bluesky",
        name: "Bluesky",
        category: SOCIAL,
        home: "https://bsky.app/",
        domains: &["bsky.app", "bsky.social"],
        icon: include_str!("ui/icons/bluesky.svg"),
        color: "#0285ff",
        look: "#3aa0ff, #0a5fd6",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "snapchat",
        name: "Snapchat",
        category: CHATS,
        home: "https://www.snapchat.com/web",
        domains: &["snapchat.com"],
        icon: include_str!("ui/icons/snapchat.svg"),
        color: "#c9a800",
        look: "#d9b800, #a38300",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "tumblr",
        name: "Tumblr",
        category: SOCIAL,
        home: "https://www.tumblr.com/",
        domains: &["tumblr.com"],
        icon: include_str!("ui/icons/tumblr.svg"),
        color: "#36465d",
        look: "#52678a, #1f2d42",
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    },
    Service {
        id: "telegram",
        name: "Telegram",
        category: CHATS,
        home: "https://web.telegram.org/",
        domains: &["telegram.org"],
        icon: include_str!("ui/icons/telegram.svg"),
        color: "#1f8fd6",
        look: "#37aee2, #1576b8",
        keep_alive: true,
        script: Some(include_str!("ui/telegram.js")),
        unread: None,
        inbox: Some(Inbox { home: "https://web.telegram.org/", chats: &["/a/#", "/k/#"] }),
    },
];

/// How many services from the start of the list are on the bar at first.
pub const DEFAULT_COUNT: usize = 5;

/// Sites the user has added by address. They follow `SERVICES` and only ever grow, so an
/// index always means the same service while the app runs.
static CUSTOM: RwLock<Vec<&'static Service>> = RwLock::new(Vec::new());

pub fn count() -> usize {
    SERVICES.len() + CUSTOM.read().unwrap().len()
}

/// Panics when `index` is not below `count()`.
pub fn get(index: usize) -> &'static Service {
    match SERVICES.get(index) {
        Some(service) => service,
        None => CUSTOM.read().unwrap()[index - SERVICES.len()],
    }
}

pub fn find(id: &str) -> Option<usize> {
    (0..count()).find(|&index| get(index).id == id)
}

/// An address typed by the user, with "https://" added if needed. Only of a site: no port, no user, no bare number.
fn parse_address(address: &str) -> Option<Url> {
    let address = address.trim();
    let rest = address.strip_prefix("https://").or(address.strip_prefix("http://"));
    let url = Url::parse(&format!("https://{}", rest.unwrap_or(address))).ok()?;
    let is_label = |label: &str| !label.is_empty() && !label.starts_with('-') && !label.ends_with('-');
    let is_site = |host: &str| host.contains('.') && host.split('.').all(is_label);
    (url.port().is_none() && url.username().is_empty() && url.domain().is_some_and(is_site)).then_some(url)
}

/// Where in the service at `index` the user wants to go with `address`, if it says more than the service itself.
pub fn place_in(index: usize, address: &str) -> Option<String> {
    let service = get(index);
    let url = parse_address(address)?;
    let is_deeper = url.path() != "/" || url.query().is_some() || (service.is_custom() && host_of(service.home).as_deref() != url.domain());
    (is_deeper && service.is_restorable(url.as_str())).then(|| url.into())
}

/// The site for an address typed by the user. An address of a known service gives that service.
pub fn add_custom(address: &str) -> Option<usize> {
    let url = parse_address(address)?;
    let host = url.domain()?;
    let known = |s: &&Service| s.id != "messenger" && s.owns_host(host);
    if let Some(index) = SERVICES.iter().position(|s| known(&s)) {
        return Some(index);
    }
    let domain = site_of(host);
    let id = format!("web:{domain}");
    if let Some(index) = find(&id) {
        return Some(index);
    }
    const COLORS: &[&str] = &["#7c5cff", "#0f9d8a", "#c2410c", "#be185d", "#4d7c0f", "#1d6fd1"];
    let color = COLORS[domain.bytes().map(usize::from).sum::<usize>() % COLORS.len()];
    let leak = |text: String| -> &'static str { Box::leak(text.into_boxed_str()) };
    // "zażółć.pl" and not "xn--...", as the user has typed it.
    let (name, _) = idna::domain_to_unicode(&domain);
    let domain = leak(domain);
    // Lives as long as the app, like the built-in ones; there are only ever a few.
    let service = Box::leak(Box::new(Service {
        id: leak(id),
        name: leak(name),
        category: ADDED,
        home: leak(url.to_string()),
        domains: Box::leak(Box::new([domain])),
        icon: "",
        color,
        look: leak(format!("{color}, color-mix(in srgb, {color}, #000 35%)")),
        keep_alive: false,
        script: None,
        unread: None,
        inbox: None,
    }));
    CUSTOM.write().unwrap().push(service);
    Some(count() - 1)
}

/// What the id of the site at `address` was, or would be, as one that the user has added.
pub fn custom_id(address: &str) -> Option<String> {
    Some(format!("web:{}", site_of(parse_address(address)?.domain()?)))
}

/// The part of a host name that one owner has: "example.com" of "forum.example.com", so
/// that signing in on "login.example.com" works too.
fn site_of(host: &str) -> String {
    let labels: Vec<&str> = host.split('.').collect();
    // "co.uk" or "com.pl" is not a site yet.
    let shared = labels.len() > 2
        && labels[labels.len() - 1].len() == 2
        && ["co", "com", "net", "org", "edu", "gov", "ac", "info"].contains(&labels[labels.len() - 2]);
    labels[labels.len().saturating_sub(if shared { 3 } else { 2 })..].join(".")
}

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
    /// Added by the user, not part of the catalogue.
    pub fn is_custom(&self) -> bool {
        self.id.starts_with("web:")
    }

    pub fn owns_host(&self, host: &str) -> bool {
        self.domains.iter().any(|d| in_domain(host, d))
    }

    /// Whether sponsored posts are looked for. Never in chats: nothing may hide a message there.
    pub fn hides_ads(&self) -> bool {
        !self.is_chat() && options::is_on(Choice::Ads)
    }

    pub fn is_chat(&self) -> bool {
        self.category == CHATS
    }

    /// Whether requests to advertising networks are refused. YouTube asks them before a video and may refuse to play
    /// without an answer, while its adverts come from its own hosts anyway.
    pub fn refuses_ad_requests(&self) -> bool {
        self.id != "youtube" && options::is_on(Choice::Ads)
    }

    /// Whether signing in to one of the two signs in to the other.
    pub fn shares_account(&self, other: &Service) -> bool {
        self.id != other.id && self.domains.iter().any(|d| other.domains.contains(d))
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
        self.script.map(|script| {
            script
                .replace("/*CHATS*/", CHATS_VIEW)
                .replace("/*ARCHIVE*/", ARCHIVE)
                .replace("/*PATHS*/[]", &json!(paths).to_string())
                .replace("/*TEXTS*/{}", &self.view_texts())
        })
    }

    /// Keeps a click on a link to another site from leaving the page. Messenger has rules of its own for that.
    pub fn stay_script(&self) -> Option<String> {
        let rules = || {
            json!({
                "own": self.domains,
                "signIn": SERVICES.iter().flat_map(|s| s.domains).collect::<Vec<_>>(),
                "paths": TRANSIENT_PATHS,
                "through": AUTH_HOSTS.iter().chain([&FILE_HOST]).collect::<Vec<_>>(),
                "away": LINK_SHIMS,
            })
        };
        (self.id != "messenger").then(|| include_str!("ui/stay.js").replace("/*RULES*/{}", &rules().to_string()))
    }

    /// The texts of the view, which name the service in some places.
    fn view_texts(&self) -> String {
        i18n::section("messenger").to_string().replace("{name}", self.name)
    }

    /// Whether the page is covered from the start by a view of ours, which shows by itself that it loads.
    pub fn is_covered(&self) -> bool {
        self.id == "messenger"
    }

    /// The address of the chat at `path`, which a page has named, if it is one of this service.
    pub fn chat_address(&self, path: &str) -> Option<String> {
        let url = Url::parse(self.home).ok()?.join(path).ok()?;
        let place = url.fragment().map_or_else(|| url.path().to_owned(), |fragment| format!("{}#{fragment}", url.path()));
        let is_number = |text: &str| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
        let is_chat = self.inbox.as_ref()?.chats.iter().any(|&start| match place.strip_prefix(start) {
            // After "#" pages take orders of all kinds, such as links to open. A chat has a number there.
            Some(rest) if start.ends_with('#') => is_number(rest.strip_prefix('-').unwrap_or(rest)),
            Some(rest) => !rest.is_empty(),
            None => false,
        });
        (is_chat && self.is_restorable(url.as_str())).then(|| url.into())
    }

    /// Changes the language of the view that `init_script` draws.
    pub fn translation(&self) -> Option<String> {
        self.script.map(|_| {
            let texts = json!(self.view_texts());
            format!("dispatchEvent(new CustomEvent('social-centre-language', {{ detail: {texts} }}))")
        })
    }
}

/// Domains whose data is worth keeping: the services, `sites` that the user has added,
/// signing in, and the files and pictures of all of them.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn is_known_domain(domain: &str, sites: &[String]) -> bool {
    const HELPERS: &[&str] = &[
        "google.com", "youtube.com", "apple.com", "icloud.com", "fbcdn.net", "fbsbx.com",
        "cdninstagram.com", "twimg.com", "tiktokcdn.com", "tiktokcdn-eu.com", "tiktokcdn-us.com",
        "tiktokv.com", "tiktokv.eu", "tiktokv.us", "ttwstatic.com",
    ];
    SERVICES.iter().any(|s| s.owns_host(domain))
        || HELPERS.iter().any(|d| in_domain(domain, d))
        || sites.iter().any(|d| in_domain(domain, d))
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

/// The site that an address leads to, for the log: the rest may say what the user looks at, or let
/// anyone fetch a file.
pub fn host_of(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    // Pages also save files that they have made themselves, as "blob:https://site/id".
    let url = if url.scheme() == "blob" { Url::parse(url.path()).ok()? } else { url };
    url.host_str().map(str::to_owned)
}

/// Whether `url` leads to a file from a chat. Such an address never opens as a page, unless
/// there is an error to show in place of the file.
pub fn is_chat_file(url: &str) -> bool {
    Url::parse(url).is_ok_and(|url| url.host_str() == Some(FILE_HOST))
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
    fn every_service_has_a_heading() {
        assert!(SERVICES.iter().all(|s| CATEGORIES.contains(&s.category) && s.category != ADDED));
        assert_eq!(get(add_custom("heading.example").unwrap()).category, ADDED);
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
        assert!(is_chat_file(file));
        assert!(!is_chat_file(shim));
        assert!(!is_chat_file("https://cdn.fbsbx.com.evil.test/a"));
    }

    #[test]
    fn only_the_host_of_an_address_is_kept_for_the_log() {
        let host = |url| host_of(url).unwrap_or_default();
        assert_eq!(host("https://cdn.fbsbx.com/v/secret.pdf?oh=token"), "cdn.fbsbx.com");
        assert_eq!(host("https://user:password@example.com/a"), "example.com");
        assert_eq!(host("blob:https://web.example.com/5f3c"), "web.example.com");
        assert_eq!(host("data:text/plain,secret"), "");
        assert_eq!(host("secret"), "");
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
    fn chats_are_never_searched_for_adverts() {
        for id in ["messenger", "whatsapp", "discord", "snapchat", "telegram"] {
            assert!(!service(id).hides_ads(), "{id}");
        }
        for id in ["facebook", "instagram", "x", "tiktok", "linkedin", "reddit", "youtube"] {
            assert!(service(id).hides_ads(), "{id}");
        }
        assert!(get(add_custom("adverts.example").unwrap()).hides_ads());
        assert!(!service("youtube").refuses_ad_requests() && service("messenger").refuses_ad_requests());
    }

    #[test]
    fn only_chats_of_the_service_open_from_the_list_of_unread_ones() {
        let (m, i) = (service("messenger"), service("instagram"));
        assert_eq!(m.chat_address("/messages/e2ee/t/12/").as_deref(), Some("https://www.facebook.com/messages/e2ee/t/12/"));
        assert_eq!(i.chat_address("/direct/t/34/").as_deref(), Some("https://www.instagram.com/direct/t/34/"));
        for path in ["", "/", "/messages/", "/some.profile", "/messages/../some.profile", "//evil.test/messages/t/1", "https://evil.test/messages/t/1", "javascript:alert(1)"] {
            assert_eq!(m.chat_address(path), None, "{path}");
        }
        assert_eq!(i.chat_address("/direct/t/../../accounts/logout/"), None);
        assert_eq!(service("x").chat_address("/messages/1"), None);
        let t = service("telegram");
        assert_eq!(t.chat_address("/a/#-100123").as_deref(), Some("https://web.telegram.org/a/#-100123"));
        assert_eq!(t.chat_address("/k/#42").as_deref(), Some("https://web.telegram.org/k/#42"));
        for path in ["/a/", "/a/#", "/a/#-", "/z/#42", "#42", "//evil.test/a/#42", "/k/#?tgaddr=tg://resolve", "/a/#42?x", "/k/#@someone"] {
            assert_eq!(t.chat_address(path), None, "{path}");
        }
        // Each page with a list of chats belongs to its service, and its script can read them.
        for s in SERVICES.iter().filter(|s| s.inbox.is_some()) {
            assert!(s.is_restorable(s.inbox.as_ref().unwrap().home), "{}", s.id);
            assert!(s.init_script().unwrap().contains("readUnread"), "{}", s.id);
        }
    }

    #[test]
    fn messenger_script_gets_the_paths() {
        let script = service("messenger").init_script().unwrap();
        assert!(script.contains("[\"/login\","));
        assert!(script.contains("{\"direction\":\"ltr\",\"language\":\"en-US\",\"texts\":{"));
        assert!(service("x").init_script().is_none() && service("x").translation().is_none());
        // Every placeholder has its value, and each view names its own service.
        for (id, name) in [("messenger", "Messenger"), ("instagram", "Instagram")] {
            let script = service(id).init_script().unwrap();
            assert!(!["/*CHATS*/", "/*ARCHIVE*/", "/*PATHS*/", "/*TEXTS*/", "{name} "].iter().any(|mark| script.contains(mark)), "{id}");
            assert!(script.contains("const chatView = ") && script.contains(&format!("{name} did not accept the file.")), "{id}");
            assert!(service(id).translation().unwrap().contains(&format!("{name} did not accept the file.")), "{id}");
        }
        // One text inside a script, which the page parses itself.
        assert!(service("messenger").translation().unwrap().contains("{ detail: \"{\\\"direction\\\":\\\"ltr\\\",\\\"language\\\":"));
    }

    #[test]
    fn adds_sites_by_address() {
        let forum = add_custom("forum.example.org/start").unwrap();
        let service = get(forum);
        assert_eq!((service.id, service.name), ("web:example.org", "example.org"));
        assert_eq!(service.home, "https://forum.example.org/start");
        assert!(service.is_custom() && service.is_restorable(service.home));
        assert!(service.allows("https://login.example.org/"));
        assert!(service.allows("https://accounts.google.com/"));
        assert!(!service.allows("https://example.com/"));
        assert_eq!(service.new_window("https://evil.test/"), NewWindow::Block);
        // The same site again, and one that is in the catalogue.
        assert_eq!(add_custom(" http://www.example.org "), Some(forum));
        assert_eq!(get(add_custom("www.facebook.com").unwrap()).id, "facebook");
        assert_eq!(get(add_custom("reddit.com/r/polska").unwrap()).id, "reddit");
        for bad in ["", "abc", "localhost", "javascript:alert(1)", "a b.com", "1.2.3.4", "x.org:8080", "u@x.org"] {
            assert!(add_custom(bad).is_none(), "{bad}");
        }
        assert_eq!(site_of("a.b.co.uk"), "b.co.uk");
        assert_eq!(site_of("wiadomosci.onet.pl"), "onet.pl");
    }

    #[test]
    fn a_site_has_its_name_in_its_own_letters() {
        let site = get(add_custom("sklep.zażółć.pl").unwrap());
        assert_eq!((site.name, site.domains), ("zażółć.pl", &["xn--za-6ja4f8n1l.pl"] as &[_]));
        assert!(site.owns_host("xn--za-6ja4f8n1l.pl"));
    }

    #[test]
    fn refuses_what_is_no_site() {
        for address in ["-.-", "a..b", "-a.pl", "a-.pl", "localhost", "127.0.0.1", "a.pl:8080", "me@a.pl", "javascript:alert(1)", ""] {
            assert_eq!(add_custom(address), None, "{address}");
        }
    }

    #[test]
    fn a_typed_address_leads_to_its_place() {
        let site = add_custom("news.place.example").unwrap();
        let place = |address| place_in(site, address);
        assert_eq!(place("news.place.example"), None);
        assert_eq!(place("place.example/other?a=b").as_deref(), Some("https://place.example/other?a=b"));
        assert_eq!(place("place.example").as_deref(), Some("https://place.example/"));
        assert_eq!(place("elsewhere.example/x"), None);
        let facebook = add_custom("facebook.com").unwrap();
        assert_eq!(place_in(facebook, "facebook.com"), None);
        assert_eq!(place_in(facebook, "www.facebook.com/groups").as_deref(), Some("https://www.facebook.com/groups"));
    }

    /// The script only repeats what `allows` decides, so they must not drift apart.
    #[test]
    fn the_script_for_links_gets_the_rules() {
        assert!(service("messenger").stay_script().is_none());
        let script = service("x").stay_script().unwrap();
        assert!(!script.contains("/*RULES*/"));
        for part in ["\"own\":[\"x.com\",\"twitter.com\"]", "accounts.google.com", "l.facebook.com", "\"/login\"", "cdn.fbsbx.com"] {
            assert!(script.contains(part), "{part}");
        }
    }

    #[test]
    fn only_facebook_and_messenger_share_an_account() {
        for a in SERVICES {
            for b in SERVICES {
                let both = [a.id, b.id];
                let expected = both == ["messenger", "facebook"] || both == ["facebook", "messenger"];
                assert_eq!(a.shares_account(b), expected, "{both:?}");
            }
        }
    }

    #[test]
    fn ids_are_unique() {
        for (index, service) in SERVICES.iter().enumerate() {
            assert_eq!(find(service.id), Some(index));
        }
    }

    #[test]
    fn keeps_only_data_of_known_domains() {
        for domain in ["facebook.com", "x.com", "www.tiktok.com", "google.com", "fbcdn.net"] {
            assert!(is_known_domain(domain, &[]), "{domain}");
        }
        for domain in ["coursera.org", "netflix.com", "notgoogle.com"] {
            assert!(!is_known_domain(domain, &[]), "{domain}");
        }
        let sites = ["example.org".to_string()];
        assert!(is_known_domain("forum.example.org", &sites));
        assert!(!is_known_domain("notexample.org", &sites));
        assert!(!is_known_domain("netflix.com", &sites));
    }

    #[test]
    fn reads_unread_count() {
        assert_eq!(unread_from_title("(3) Messenger"), Some("3"));
        assert_eq!(unread_from_title("(20+) Facebook"), Some("20+"));
        assert_eq!(unread_from_title("(7)TikTok"), Some("7"));
        assert_eq!(unread_from_title("(0) X"), None);
        assert_eq!(unread_from_title("(new) post"), None);
        assert_eq!(unread_from_title("Instagram"), None);
    }
}
