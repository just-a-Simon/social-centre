//! Keeps adverts out of pages, in two layers. The web engine itself refuses requests to the hosts of advertising
//! networks; each module in `platform` does that in its own way. What comes from the site's own host, such as
//! sponsored posts, is hidden by `ui/hide-ads.js`.
//!
//! Before both, `ui/clean-data.js` takes them out of the data that a page gets, so that they are never even loaded.
//!
//! A page that works matters more than one more advert, so whatever is uncertain stays.
use crate::options::{self, Choice};
use serde_json::json;
#[cfg(any(windows, test))]
use url::Url;

/// Hosts of advertising networks. Some have the beginning of a path, and then only that part counts.
pub fn hosts() -> impl Iterator<Item = &'static str> {
    include_str!("ads/hosts.txt").lines().filter(|line| !line.is_empty() && !line.starts_with('#'))
}

/// The host and the path of an entry. The path is empty or starts with "/".
fn parts(entry: &str) -> (&str, &str) {
    entry.split_at(entry.find('/').unwrap_or(entry.len()))
}

/// Rules for WebKit, which has the same format on macOS and Linux. It knows only simple expressions, and one that it
/// does not understand spoils the whole list.
#[cfg_attr(windows, allow(dead_code))]
pub fn rules<'a>(hosts: impl Iterator<Item = &'a str>) -> String {
    let escape = |text: &str| text.replace('.', "\\.").replace('?', "\\?");
    let rules: Vec<_> = hosts
        .map(|entry| {
            let (host, path) = parts(entry);
            let path = if path.is_empty() { "/" } else { path };
            let filter = format!("^[a-z]+://([^/?#]+\\.)?{}(:[0-9]+)?{}", escape(host), escape(path));
            // A site may load from its own domain; the user may have added the site of such a company.
            json!({ "trigger": { "url-filter": filter, "load-type": ["third-party"] }, "action": { "type": "block" } })
        })
        .collect();
    json!(rules).to_string()
}

/// Whether a page asks one of `hosts` for something. `is_own` tells which hosts belong to the site.
/// WebKit decides by itself; WebView2 only picks addresses that look similar.
#[cfg(any(windows, test))]
pub fn is_ad<'a>(mut hosts: impl Iterator<Item = &'a str>, url: &str, is_own: impl Fn(&str) -> bool) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    let Some(host) = url.host_str() else { return false };
    let rest = &url[url::Position::BeforePath..];
    !is_own(host)
        && hosts.any(|entry| {
            let (domain, path) = parts(entry);
            let before = host.strip_suffix(domain);
            before.is_some_and(|before| before.is_empty() || before.ends_with('.')) && rest.starts_with(path)
        })
}

/// Addresses that WebView2 should ask about, with "*" for anything. There are more of them than adverts: `is_ad` decides.
#[cfg(any(windows, test))]
pub fn patterns<'a>(hosts: impl Iterator<Item = &'a str>) -> impl Iterator<Item = String> {
    hosts.map(|entry| if entry.contains('/') { format!("*{entry}*") } else { format!("*{entry}/*") })
}

/// Hides what the engine cannot refuse.
pub fn page_script() -> String {
    // The script looks at the hosts of frames only.
    let hosts: Vec<_> = hosts().filter(|entry| !entry.contains('/')).collect();
    let partners = options::is_on(Choice::Partners).to_string();
    include_str!("ui/hide-ads.js").replace("/*HOSTS*/[]", &json!(hosts).to_string()).replace("/*PARTNERS*/false", &partners)
}

/// Takes adverts out of what a page gets from its own server, before the page sees them. Does nothing on sites that it
/// does not know.
pub const DATA_SCRIPT: &str = include_str!("ui/clean-data.js");

/// Leaves out the parts of videos on YouTube in which someone reads out an advert. SponsorBlock knows where they are.
pub fn sponsors_script() -> Option<&'static str> {
    options::is_on(Choice::Sponsors).then_some(include_str!("ui/sponsors.js"))
}

/// Plays videos on YouTube without adverts, which the player gets together with the video.
pub const YOUTUBE_SCRIPT: &str = include_str!("ui/youtube-ads.js");

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn is_blocked(url: &str) -> bool {
        is_ad(hosts(), url, |_| false)
    }

    #[test]
    fn advertising_networks_are_blocked() {
        for url in [
            "https://doubleclick.net/",
            "https://googleads.g.doubleclick.net/pagead/ads?client=x",
            "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js",
            "https://static.criteo.net/js/ld/publishertag.js",
            "https://cdn.taboola.com/libtrc/site/loader.js",
            "https://www.facebook.com/tr?id=1&ev=PageView",
            "https://www.facebook.com/tr/?id=1",
            "https://sc-static.net/scevent.min.js",
            "wss://ws.hotjar.com/api",
        ] {
            assert!(is_blocked(url), "{url}");
        }
    }

    #[test]
    fn everything_else_loads() {
        for url in [
            "https://www.facebook.com/",
            "https://www.facebook.com/trending",
            "https://sc-static.net/web/app.js",
            // Only similar.
            "https://notdoubleclick.net/",
            "https://doubleclick.net.example.com/",
            "https://example.com/doubleclick.net/",
            "https://example.com/?next=https://ad.doubleclick.net/x",
            "https://return.com/",
            "about:blank",
            "",
        ] {
            assert!(!is_blocked(url), "{url}");
        }
    }

    /// Signing in, captchas, players, consent banners and the files of the services.
    #[test]
    fn what_pages_need_is_never_blocked() {
        for host in [
            "accounts.google.com", "appleid.apple.com", "apis.google.com", "www.gstatic.com", "www.google.com",
            "www.recaptcha.net", "hcaptcha.com", "newassets.hcaptcha.com", "challenges.cloudflare.com",
            "client-api.arkoselabs.com", "geo.captcha-delivery.com", "connect.facebook.net", "cdn.fbsbx.com",
            "static.xx.fbcdn.net", "scontent.cdninstagram.com", "abs.twimg.com", "video.twimg.com", "static.licdn.com",
            "www.youtube-nocookie.com", "i.ytimg.com", "rr1.googlevideo.com", "player.vimeo.com", "imasdk.googleapis.com",
            "www.redditstatic.com", "v.redd.it", "static.twitchcdn.net", "i.pinimg.com", "s16.tiktokcdn.com",
            "cdn.discordapp.com", "mmg.whatsapp.net", "consent.cookiebot.com", "cdn.cookielaw.org",
            "sdk.privacy-center.org", "js.stripe.com",
        ] {
            assert!(!is_blocked(&format!("https://{host}/a/b.js?c=d")), "{host}");
        }
    }

    #[test]
    fn a_site_may_load_from_its_own_domain() {
        let own = |host: &str| host.ends_with("criteo.com");
        assert!(!is_ad(hosts(), "https://www.criteo.com/", own));
        assert!(is_ad(hosts(), "https://www.taboola.com/", own));
        assert!(rules(hosts()).matches("third-party").count() == hosts().count());
    }

    #[test]
    fn the_list_is_tidy() {
        let mut seen = HashSet::new();
        for entry in hosts() {
            let (host, path) = parts(entry);
            assert!(seen.insert(entry), "{entry} is there twice");
            assert!(host.contains('.') && !host.starts_with('.'), "{entry}");
            // `rules` escapes only what may be here.
            assert!(host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b".-".contains(&b)), "{entry}");
            assert!(path.bytes().all(|b| b.is_ascii_alphanumeric() || b"/.?-".contains(&b)), "{entry}");
            let covered = host.match_indices('.').any(|(dot, _)| seen.contains(&host[dot + 1..]));
            assert!(!covered, "{entry} is a part of another entry");
        }
    }

    #[test]
    fn rules_for_webkit_are_simple() {
        assert_eq!(
            rules(["ads.example", "site.example/tr?"].into_iter()),
            json!([
                { "trigger": { "url-filter": "^[a-z]+://([^/?#]+\\.)?ads\\.example(:[0-9]+)?/", "load-type": ["third-party"] },
                  "action": { "type": "block" } },
                { "trigger": { "url-filter": "^[a-z]+://([^/?#]+\\.)?site\\.example(:[0-9]+)?/tr\\?", "load-type": ["third-party"] },
                  "action": { "type": "block" } },
            ])
            .to_string()
        );
    }

    /// Otherwise WebView2 would not even ask.
    #[test]
    fn patterns_cover_every_entry() {
        for (entry, pattern) in hosts().zip(patterns(hosts())) {
            let (host, path) = parts(entry);
            let url = format!("https://sub.{host}{}", if path.is_empty() { "/x" } else { path });
            assert!(is_blocked(&url), "{url}");
            let middle = pattern.trim_matches('*');
            assert!(url.contains(middle), "{pattern}");
        }
    }

    #[test]
    fn the_page_script_gets_the_hosts() {
        let script = page_script();
        assert!(script.contains("\"doubleclick.net\"") && !script.contains("/*HOSTS*/") && !script.contains("facebook.com/tr"));
    }
}
