//! Layout for systems where web views are positioned by hand inside the window.
use super::Room;
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    window::Window,
};
use wry::{Rect, Result, WebView, WebViewBuilder};

/// Space below the page, where it floats in the window like the bar does. On Windows the page is as large as the
/// window allows, with only this much around it on all sides.
pub const PAGE_GAP: f64 = if cfg!(windows) { 4.0 } else { 14.0 };
/// The corners of a page; the same as `--round` in `shell.html`. On Windows they are those that Windows 11 gives to
/// the window itself.
pub const PAGE_RADIUS: f64 = if cfg!(windows) { 8.0 } else { 26.0 };
/// How long pages take to make room for the list, like the frame in `shell.html`. On Windows they do it at once.
#[cfg(any(target_os = "macos", test))]
pub const SLIDE_SECONDS: f64 = 0.24;

pub struct Host;

impl Host {
    pub fn new(_window: &Window) -> Self {
        Self
    }

    pub fn build_shell(&self, window: &Window, builder: WebViewBuilder) -> Result<WebView> {
        builder.with_bounds(bounds(window)).build_as_child(window)
    }

    pub fn build_content(&self, window: &Window, builder: WebViewBuilder, room: Room) -> Result<WebView> {
        builder.with_bounds(page_bounds(window, room)).build_as_child(window)
    }

    /// The bar and what opens from it lie under the pages, ready to be uncovered.
    pub fn layout<'a>(
        &self,
        window: &Window,
        shell: &WebView,
        views: impl Iterator<Item = &'a WebView>,
        _locked: bool,
        room: Room,
    ) -> Result<()> {
        shell.set_bounds(bounds(window))?;
        for view in views {
            view.set_bounds(page_bounds(window, room))?;
            super::resized(view);
        }
        Ok(())
    }
}

/// Where a page goes. The open list pushes it down, and the open panel aside, without changing its size.
fn page_bounds(window: &Window, room: Room) -> Rect {
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    let side = side(size.width);
    Rect {
        position: LogicalPosition::new(side - room.panel, room.bar + room.drawer).into(),
        size: LogicalSize::new(size.width - 2.0 * side, (size.height - room.bar - PAGE_GAP).max(1.0)).into(),
    }
}

/// Space at the sides of the bar and the page; the same as `--side` in `shell.html`.
pub fn side(width: f64) -> f64 {
    if cfg!(windows) { PAGE_GAP } else { (width * 0.02).clamp(PAGE_GAP, 36.0) }
}

/// The whole window.
fn bounds(window: &Window) -> Rect {
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    Rect {
        position: LogicalPosition::new(0.0, 0.0).into(),
        size: LogicalSize::new(size.width, size.height.max(1.0)).into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The page would otherwise not lie on the frame that the bar's view draws for it.
    #[test]
    fn the_page_matches_its_frame() {
        let shell = include_str!("../ui/shell.html");
        // The size of the menu changes neither of them, and it is the scale of all that the shell measures.
        let scaled = |length: f64| format!("calc({length}px / var(--scale))");
        let side_there = if cfg!(windows) { scaled(PAGE_GAP) } else { format!("clamp({}, 2vw, {})", scaled(PAGE_GAP), scaled(36.0)) };
        assert!(shell.contains(&format!("--side: {side_there}; --below: {}; --round: {};", scaled(PAGE_GAP), scaled(PAGE_RADIUS))));
        assert!(shell.contains(&format!("transform {}s ease-in-out", SLIDE_SECONDS.to_string().trim_start_matches('0'))));
        assert_eq!([640.0, 1440.0, 3000.0].map(side), if cfg!(windows) { [4.0; 3] } else { [14.0, 28.8, 36.0] });
    }
}
