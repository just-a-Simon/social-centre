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

pub type SecretResult<T> = Result<T, Box<dyn std::error::Error>>;
