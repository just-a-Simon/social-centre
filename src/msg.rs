//! What can happen in the app: commands from the bar, the menu and shortcuts, and news from pages and the system.
use crate::{
    i18n::{self, Language, Problem},
    options::{self, Choice},
    services,
    state::{AUTO_LOCK, THEMES},
    vault::Vault,
};
use std::path::PathBuf;
use zeroize::Zeroizing;

// No `Debug`: some messages carry the master password.
pub enum Msg {
    ShellReady,
    /// A service, by its index in `services`. Joins the bar if it is not there yet.
    Select(usize),
    /// A service, by the position of its icon.
    Slot(usize),
    /// The services on the bar, after icons were moved, added or removed.
    Order(Vec<usize>),
    AddSite(String),
    Theme(&'static str),
    /// Something to switch on or off, by its name.
    Choose(Choice, &'static str, bool),
    /// Whether the page of this service may be opened again at once, so that a choice takes effect.
    MayRenew(usize, bool),
    /// After how many minutes without use to lock.
    AutoLock(u32),
    Language(&'static Language),
    /// Show the list of apps, unless ⌘A is needed to select text.
    List,
    ListUnlessEditing(bool),
    SelectAll,
    /// The list below the bar now takes this much height.
    Drawer(f64),
    /// The view of this service is covered by another one.
    Covered(usize),
    Unlock,
    Password(Zeroizing<String>),
    UnlockFinished(Result<Vault, Problem>),
    AskReset,
    Reset,
    /// The sites' data is gone, or could not be deleted.
    DataCleared(Result<(), Problem>),
    Lock,
    Reload,
    Back,
    Forward,
    Home,
    Title(usize, String),
    Unread(usize, String),
    /// What keeps the page of this service from being closed for now, if anything.
    MaySleep(usize, Option<&'static str>),
    /// A window for signing in, for example, was opened by this service and depends on it.
    PopupOpened(usize),
    Downloading(usize),
    /// A file was saved, or not. Has only the host of its address.
    Downloaded(usize, Option<String>, bool),
    /// A link to a file led to a page with an error, so no download has begun.
    DownloadExpired(usize, Option<String>),
    /// The regular look at the page found no place to read the count from.
    UnreadMissing(usize),
    /// Whether the page of this service says that nobody is signed in.
    SignedOut(usize, bool),
    Loaded(usize),
    /// The page of this service went somewhere outside it.
    Strayed(usize, Option<String>),
    Download(usize, String),
    #[cfg_attr(windows, allow(dead_code))]
    Crashed(usize),
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    PopupClosed,
    Quit,
    Minimize,
    /// Or back to the size from before.
    Maximize,
    /// The user pulls the top edge of the window.
    Stretch,
    FillLogin,
    FillNextLogin,
    LoginFilled(bool),
    /// Show the menu of accounts, where there is no menu bar.
    #[cfg(windows)]
    Accounts,
    PickImport,
    Import(PathBuf),
    DeleteImportFile(PathBuf),
    AskForgetLogins,
    ForgetLogins,
}

impl Msg {
    /// Commands shared by the top bar and the menu.
    pub fn parse(command: &str) -> Option<Self> {
        Some(match command {
            "ready" => Msg::ShellReady,
            "unlock" => Msg::Unlock,
            "reset" => Msg::AskReset,
            "quit" => Msg::Quit,
            "minimize" => Msg::Minimize,
            "maximize" => Msg::Maximize,
            "stretch" => Msg::Stretch,
            "lock" => Msg::Lock,
            "reload" => Msg::Reload,
            "back" => Msg::Back,
            "forward" => Msg::Forward,
            "home" => Msg::Home,
            "list" => Msg::List,
            "select-all" => Msg::SelectAll,
            "fill" => Msg::FillLogin,
            "switch-login" => Msg::FillNextLogin,
            #[cfg(windows)]
            "accounts" => Msg::Accounts,
            "import" => Msg::PickImport,
            "forget" => Msg::AskForgetLogins,
            _ => {
                let (name, value) = command.split_once(':')?;
                let index = || value.parse().ok().filter(|&index| index < services::count());
                match name {
                    "select" => Msg::Select(index()?),
                    "slot" => Msg::Slot(value.parse().ok()?),
                    "site" => Msg::AddSite(value.into()),
                    "theme" => Msg::Theme(THEMES.iter().find(|&&theme| theme == value)?),
                    "choose" => {
                        let (name, on) = value.split_once('=')?;
                        let (choice, name) = options::find(name)?;
                        Msg::Choose(choice, name, on.parse().ok()?)
                    }
                    "auto-lock" => Msg::AutoLock(value.parse().ok().filter(|minutes| AUTO_LOCK.contains(minutes))?),
                    "language" => Msg::Language(i18n::find(value)?),
                    "drawer" => Msg::Drawer(value.parse().ok().filter(|h| (0.0..=600.0).contains(h))?),
                    "order" => {
                        let order: Vec<usize> =
                            value.split(',').map(str::parse).collect::<Result<_, _>>().ok()?;
                        let unique = |(at, index)| !order[..at].contains(index);
                        let valid = order.iter().all(|&index| index < services::count())
                            && order.iter().enumerate().all(unique);
                        valid.then_some(Msg::Order(order))?
                    }
                    _ => return None,
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_commands_from_the_bar() {
        assert!(matches!(Msg::parse("order:9,0,1"), Some(Msg::Order(o)) if o == [9, 0, 1]));
        for bad in ["order:", "order:0,0", "order:0,99999", "order:a", "select:99999", "theme:cheese", "language:xx", "auto-lock:7", "auto-lock:-5", "choose:ads", "choose:ads=2", "choose:x=true",
                    "drawer:-1", "drawer:NaN", "drawer:9999", "nonsense"] {
            assert!(Msg::parse(bad).is_none(), "{bad}");
        }
        assert!(matches!(Msg::parse("slot:4"), Some(Msg::Slot(4))));
        assert!(matches!(Msg::parse("choose:ads=false"), Some(Msg::Choose(Choice::Ads, "ads", false))));
        assert!(matches!(Msg::parse("auto-lock:15"), Some(Msg::AutoLock(15))));
        assert!(matches!(Msg::parse("theme:waves"), Some(Msg::Theme("waves"))));
        assert!(matches!(Msg::parse("language:zh-Hans"), Some(Msg::Language(l)) if l.tag == "zh-Hans"));
        assert!(matches!(Msg::parse("drawer:300"), Some(Msg::Drawer(300.0))));
        assert!(matches!(Msg::parse("site:https://a.pl/b:c"), Some(Msg::AddSite(a)) if a == "https://a.pl/b:c"));
    }
}
