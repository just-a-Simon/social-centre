//! Everything that differs between operating systems. Each module offers the same functions.
#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
compile_error!("Social Centre supports macOS, Windows and Linux");

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::*;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
pub use windows::*;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub use linux::*;

#[cfg(not(target_os = "linux"))]
mod child;

/// What the pages leave free for the bar and for what opens from it, in pixels of the window.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
pub struct Room {
    pub bar: f64,
    /// Height of the open list below the bar.
    pub drawer: f64,
    /// Width of the open panel with the unread messages. Less than zero where it is on the left.
    pub panel: f64,
}

/// What a view shows, for news of the system about it.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Page {
    /// A service, by its index in `services`.
    Service(usize),
    /// The chats of a service, opened out of sight only for the panel.
    Reader(usize),
}

impl Page {
    #[cfg_attr(not(any(target_os = "macos", target_os = "linux", target_os = "windows")), allow(dead_code))]
    fn crashed(self) -> crate::Msg {
        match self {
            Page::Service(index) => crate::Msg::Crashed(index),
            Page::Reader(index) => crate::Msg::ReaderCrashed(index),
        }
    }
}

/// What the system keeps for the app, encrypted for this user.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Secret {
    Logins,
    /// The key of the copies of conversations.
    Archive,
}

pub type SecretResult<T> = Result<T, Box<dyn std::error::Error>>;
