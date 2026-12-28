//! What the app notes about each service: whether anyone is signed in, what goes wrong with it, when it may sleep and
//! whether it may open windows. Nothing here touches a page, so all of it is tested without one.
use crate::{
    log,
    options::{self, Choice},
    services::{self, NewWindow},
};
use serde_json::json;
use std::{
    cell::{Cell, RefCell},
    collections::{HashMap, HashSet},
    time::{Duration, Instant, SystemTime},
};

/// What the page of a service has said about being signed in, one answer after another.
/// A single one is not enough: pages may show a sign-in button for a moment while loading.
#[derive(Clone, Copy, Default)]
pub struct Account {
    pub signed_out: bool,
    answers: u8,
}

impl Account {
    pub fn note(&mut self, signed_out: bool) {
        if self.signed_out != signed_out {
            *self = Self { signed_out, answers: 0 };
        }
        self.answers = self.answers.saturating_add(1);
    }

    pub fn is_signed_out(self) -> bool {
        self.signed_out && self.answers >= 2
    }

    /// Asking a hidden page again would be a waste. Sign-in forms may take a while to appear.
    pub fn is_signed_in(self) -> bool {
        !self.signed_out && self.answers >= 6
    }
}

/// When services were last brought back, to notice when that does not help.
#[derive(Default)]
pub struct Attempts(Vec<(usize, Instant)>);

impl Attempts {
    pub const MAX: usize = 3;
    pub const RECENT: Duration = Duration::from_secs(30);

    /// The number of the next attempt, or `None` after too many.
    pub fn next(&mut self, index: usize, now: Instant) -> Option<usize> {
        self.0.retain(|(_, when)| now.duration_since(*when) < Self::RECENT);
        let made = self.0.iter().filter(|(other, _)| *other == index).count();
        (made < Self::MAX).then(|| {
            self.0.push((index, now));
            made + 1
        })
    }

    pub fn forget(&mut self, index: usize) {
        self.0.retain(|(other, _)| *other != index);
    }
}

/// How many times in a row each count could not be read. For a moment that is normal, as pages
/// take a while to load. For longer it means that the site has changed.
#[derive(Default)]
pub struct Misses(HashMap<usize, u32>);

impl Misses {
    /// A minute, as the counts are read every `SAVE_INTERVAL`.
    pub const MAX: u32 = 12;

    /// Whether this miss is the one after which the last count is out of date.
    pub fn note(&mut self, index: usize) -> bool {
        let misses = self.0.entry(index).or_default();
        *misses = misses.saturating_add(1);
        *misses == Self::MAX
    }

    /// Starts again. Tells whether the count had been given up on.
    pub fn forget(&mut self, index: usize) -> bool {
        self.0.remove(&index).is_some_and(|misses| misses >= Self::MAX)
    }
}

/// When to close services that nobody looks at.
#[derive(Default)]
pub struct Sleep {
    /// When each may be asked.
    due: HashMap<usize, Instant>,
    /// Why each stayed awake when it was last due.
    refused: HashMap<usize, &'static str>,
    /// How many files each is downloading.
    downloads: HashMap<usize, usize>,
    /// When each last opened a window, for signing in perhaps.
    windows: HashMap<usize, Instant>,
    /// When the user last looked at each and went elsewhere.
    left: HashMap<usize, Instant>,
}

impl Sleep {
    pub const AFTER: Duration = Duration::from_secs(10 * 60);
    /// With the saver on. Long enough to look something up elsewhere and come back.
    pub const SOON: Duration = Duration::from_secs(3 * 60);
    /// For a page that has something to lose.
    pub const AGAIN: Duration = Duration::from_secs(60);
    /// For a page that nobody is signed in to, so that going back to it at once does not load it again.
    pub const LINGER: Duration = Duration::from_secs(2 * 60);
    /// All that `may-sleep.js` answers. Anything else came from the page and must not reach the log.
    pub const REASONS: [&str; 7] = ["loading", "media", "text", "file", "frame", "window", "objects"];

    /// The answer of `may-sleep.js`: why the page has to stay, if it has to.
    pub fn reason(answer: &str) -> Option<&'static str> {
        match serde_json::from_str::<String>(answer) {
            Ok(word) if word.is_empty() => None,
            Ok(word) => Some(Self::REASONS.into_iter().find(|&reason| reason == word).unwrap_or("unknown")),
            Err(_) => Some("unknown"),
        }
    }

    /// The user has just looked at it, or it has just been opened.
    pub fn start(&mut self, index: usize, now: Instant) {
        let after = if options::is_on(Choice::Saver) { Self::SOON } else { Self::AFTER };
        self.start_for(index, now, after);
    }

    fn start_for(&mut self, index: usize, now: Instant, after: Duration) {
        self.due.insert(index, now + after);
        self.refused.remove(&index);
    }

    /// The user goes to another service.
    pub fn leave(&mut self, index: usize, now: Instant) {
        self.start(index, now);
        self.left.insert(index, now);
    }

    /// Whether the user may still come back at any moment.
    pub fn lingers(&self, index: usize, now: Instant) -> bool {
        self.left.get(&index).is_some_and(|&when| now < when + Self::LINGER)
    }

    /// Asks again later. Returns whether the reason is new and so worth a line in the log.
    pub fn refuse(&mut self, index: usize, reason: &'static str, now: Instant) -> bool {
        self.due.insert(index, now + Self::AGAIN);
        self.refused.insert(index, reason) != Some(reason)
    }

    /// Whether the user has not looked at this service for long enough. Chats stay awake to receive messages.
    pub fn is_due(&self, index: usize, active: usize, keep_alive: bool, now: Instant) -> bool {
        index != active && !keep_alive && self.due.get(&index).is_some_and(|&when| now >= when)
    }

    pub fn window_opened(&mut self, index: usize, now: Instant) {
        self.start(index, now);
        self.windows.insert(index, now);
    }

    /// Whether closing the page would break off a download or, perhaps, signing in. Not every window can be
    /// followed until it closes: frames of other sites, such as Google's button, open their own.
    pub fn is_busy(&self, index: usize, now: Instant) -> bool {
        self.is_downloading(index) || self.windows.get(&index).is_some_and(|&when| now < when + Self::AFTER)
    }

    pub fn is_downloading(&self, index: usize) -> bool {
        self.downloads.contains_key(&index)
    }

    pub fn download_started(&mut self, index: usize) {
        *self.downloads.entry(index).or_default() += 1;
    }

    pub fn download_ended(&mut self, index: usize) {
        if let Some(count) = self.downloads.get_mut(&index) {
            *count -= 1;
            if *count == 0 {
                self.downloads.remove(&index);
            }
        }
    }

    pub fn forget(&mut self, index: usize) {
        self.due.remove(&index);
        self.refused.remove(&index);
        self.downloads.remove(&index);
        self.windows.remove(&index);
        self.left.remove(&index);
    }
}

/// When the app locks itself, if the user has asked for that.
pub struct Idle {
    looked: SystemTime,
}

impl Default for Idle {
    fn default() -> Self {
        Self { looked: SystemTime::now() }
    }
}

impl Idle {
    /// `unused` is how long nobody has touched the computer, or the app on Linux. Looks come every few seconds, so a long
    /// time between two of them means that the computer has slept.
    pub fn is_over(&mut self, minutes: u32, unused: Option<Duration>, now: SystemTime) -> bool {
        let slept = now.duration_since(self.looked).unwrap_or_default();
        self.looked = now;
        let limit = Duration::from_secs(u64::from(minutes) * 60);
        minutes > 0 && (slept >= limit || unused.is_some_and(|unused| unused >= limit))
    }
}

/// Keeps pages from opening windows over the lock screen. They go on running under it, and may ask for
/// a window without a click.
#[derive(Default)]
pub struct Gate {
    unlocked: Cell<bool>,
    /// The services that were refused a window since the app was locked.
    refused: RefCell<HashSet<usize>>,
}

impl Gate {
    pub fn set_unlocked(&self, unlocked: bool) {
        self.unlocked.set(unlocked);
        self.refused.borrow_mut().clear();
    }

    /// What the service at `index` gets when it is allowed `wanted`.
    pub fn check(&self, index: usize, wanted: NewWindow) -> NewWindow {
        if self.unlocked.get() || wanted != NewWindow::Popup {
            return wanted;
        }
        // Once is enough: a page may try again and again.
        if self.refused.borrow_mut().insert(index) {
            log::info("popup.blocked", json!({ "service": services::get(index).id, "reason": "locked" }));
        }
        NewWindow::Block
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{KEEPS_AWAKE, MAY_SLEEP, SAVE_INTERVAL};

    #[test]
    fn the_app_locks_itself_only_when_asked_and_unused() {
        let start = SystemTime::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        let unused = |seconds| Some(Duration::from_secs(seconds));
        let mut idle = Idle { looked: start };
        assert!(!idle.is_over(0, unused(99_999), after(5)), "nobody asked");
        assert!(!idle.is_over(5, unused(299), after(10)));
        assert!(idle.is_over(5, unused(300), after(15)));
        assert!(!idle.is_over(5, None, after(20)), "the system does not tell");
        // The lid was closed for a while.
        assert!(!idle.is_over(15, unused(1), after(20 + 899)));
        assert!(idle.is_over(15, unused(1), after(20 + 899 + 900)));
        // The clock was set back.
        assert!(!idle.is_over(15, unused(1), start));
    }

    #[test]
    fn a_service_sleeps_after_ten_minutes_out_of_sight() {
        let mut sleep = Sleep::default();
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        let is_due = |sleep: &Sleep, index, seconds| sleep.is_due(index, 0, false, after(seconds));
        // Never opened.
        assert!(!is_due(&sleep, 1, 9999));
        sleep.start_for(1, start, Sleep::AFTER);
        assert!(!is_due(&sleep, 1, 599));
        assert!(is_due(&sleep, 1, 600));
        assert!(!is_due(&sleep, 2, 600));
        // The one that the user looks at, and a chat.
        assert!(!sleep.is_due(1, 1, false, after(600)));
        assert!(!sleep.is_due(1, 0, true, after(600)));
        // It had something to lose.
        sleep.refuse(1, "text", after(600));
        assert!(!is_due(&sleep, 1, 659));
        assert!(is_due(&sleep, 1, 660));
        // Looked at in the meantime.
        sleep.start_for(1, after(660), Sleep::SOON);
        assert!(!is_due(&sleep, 1, 839));
        assert!(is_due(&sleep, 1, 840));
    }

    #[test]
    fn a_reason_to_stay_awake_is_logged_once() {
        let (mut sleep, now) = (Sleep::default(), Instant::now());
        let logged = (0..10).filter(|_| sleep.refuse(1, "text", now)).count();
        assert_eq!(logged, 1);
        assert!(sleep.refuse(1, "media", now));
        assert!(sleep.refuse(2, "media", now));
        // Opened or looked at again.
        sleep.start(1, now);
        assert!(sleep.refuse(1, "media", now));
    }

    #[test]
    fn a_page_sleeps_only_if_it_plainly_agrees() {
        assert_eq!(Sleep::reason("\"\""), None);
        assert_eq!(Sleep::reason("\"text\""), Some("text"));
        for answer in ["", "null", "true", "{}", "\"anything a page made up\""] {
            assert_eq!(Sleep::reason(answer), Some("unknown"), "{answer}");
        }
        for reason in Sleep::REASONS {
            assert!(MAY_SLEEP.contains(&format!("'{reason}'")) || KEEPS_AWAKE.contains(&format!("'{reason}'")), "{reason}");
        }
    }

    #[test]
    fn a_download_or_a_new_window_keeps_a_guest_page_open() {
        let (mut sleep, now) = (Sleep::default(), Instant::now());
        assert!(!sleep.is_busy(1, now));
        sleep.download_started(1);
        assert!(sleep.is_busy(1, now));
        sleep.download_ended(1);
        assert!(!sleep.is_busy(1, now));

        sleep.window_opened(1, now);
        assert!(sleep.is_busy(1, now + Duration::from_secs(599)));
        assert!(!sleep.is_busy(1, now + Duration::from_secs(600)));
        assert!(!sleep.is_busy(2, now));
        // Looking at the page does not end what goes on in the window.
        sleep.start(1, now);
        assert!(sleep.is_busy(1, now));
        sleep.forget(1);
        assert!(!sleep.is_busy(1, now));
    }

    #[test]
    fn downloads_are_counted() {
        let mut sleep = Sleep::default();
        // It began before the data was cleared, for example.
        sleep.download_ended(1);
        assert!(!sleep.is_downloading(1));
        sleep.download_started(1);
        sleep.download_started(1);
        sleep.download_ended(1);
        assert!(sleep.is_downloading(1));
        assert!(!sleep.is_downloading(2));
        sleep.download_ended(1);
        assert!(!sleep.is_downloading(1));
        sleep.download_started(1);
        sleep.forget(1);
        assert!(!sleep.is_downloading(1));
    }

    /// Going back and forth between two services must not load them again each time.
    #[test]
    fn a_page_lingers_after_the_user_has_left() {
        let (mut sleep, now) = (Sleep::default(), Instant::now());
        sleep.start(1, now);
        assert!(!sleep.lingers(1, now), "only opened in the background");
        sleep.leave(1, now);
        assert!(sleep.lingers(1, now + Duration::from_secs(119)));
        assert!(!sleep.lingers(1, now + Duration::from_secs(120)));
        assert!(!sleep.lingers(2, now));
        sleep.forget(1);
        assert!(!sleep.lingers(1, now));
    }

    #[test]
    fn an_unread_count_is_given_up_once_after_a_minute() {
        assert_eq!(SAVE_INTERVAL * Misses::MAX, Duration::from_secs(60));
        let mut misses = Misses::default();
        // A page that takes a while to load.
        assert!((0..11).all(|_| !misses.note(1)));
        assert!(!misses.forget(1));
        assert!((0..11).all(|_| !misses.note(1)));
        assert!(!misses.note(2));
        assert!(misses.note(1));
        assert!((0..50).all(|_| !misses.note(1)));
        assert!(misses.forget(1));
        assert!(!misses.forget(1));
        assert!((0..11).all(|_| !misses.note(1)));
        assert!(misses.note(1));
    }

    #[test]
    fn gives_up_after_three_attempts_in_a_row() {
        let mut attempts = Attempts::default();
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        assert_eq!(attempts.next(1, start), Some(1));
        assert_eq!(attempts.next(1, after(10)), Some(2));
        assert_eq!(attempts.next(1, after(20)), Some(3));
        assert_eq!(attempts.next(1, after(29)), None);
        // Others have their own count.
        assert_eq!(attempts.next(2, after(29)), Some(1));
        // The first attempt no longer counts, and neither did the refused one.
        assert_eq!(attempts.next(1, after(30)), Some(3));
        assert_eq!(attempts.next(1, after(31)), None);
        attempts.forget(1);
        assert_eq!(attempts.next(1, after(31)), Some(1));
        assert_eq!(attempts.next(2, after(31)), Some(2));
    }

    #[test]
    fn one_answer_does_not_tell_who_is_signed_in() {
        let mut account = Account::default();
        assert!(!account.is_signed_out() && !account.is_signed_in());
        account.note(true);
        assert!(!account.is_signed_out());
        account.note(false);
        account.note(true);
        assert!(!account.is_signed_out());
        account.note(true);
        assert!(account.is_signed_out());
        (0..5).for_each(|_| account.note(false));
        assert!(!account.is_signed_out() && !account.is_signed_in());
        account.note(false);
        assert!(account.is_signed_in());
    }

    #[test]
    fn no_window_opens_over_the_lock_screen() {
        let gate = Gate::default();
        // Locked from the start.
        assert_eq!(gate.check(1, NewWindow::Popup), NewWindow::Block);
        gate.set_unlocked(true);
        assert_eq!(gate.check(1, NewWindow::Popup), NewWindow::Popup);
        assert_eq!(gate.check(1, NewWindow::Block), NewWindow::Block);
        gate.set_unlocked(false);
        assert!(gate.refused.borrow().is_empty());
        for _ in 0..2 {
            assert_eq!(gate.check(1, NewWindow::Popup), NewWindow::Block);
        }
        assert_eq!(gate.refused.borrow().len(), 1);
        // A file shows no window.
        let file = || NewWindow::Download("https://cdn.fbsbx.com/a".into());
        assert_eq!(gate.check(1, file()), file());
    }
}
