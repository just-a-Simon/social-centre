//! Layout for systems where web views are positioned by hand inside the window.
use crate::BAR_HEIGHT;
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    window::Window,
};
use wry::{Rect, Result, WebView, WebViewBuilder};

/// Space below the page, where it floats in the window like the bar does.
pub const PAGE_GAP: f64 = 14.0;

pub struct Host;

impl Host {
    pub fn new(_window: &Window) -> Self {
        Self
    }

    pub fn build_shell(&self, window: &Window, builder: WebViewBuilder) -> Result<WebView> {
        builder.with_bounds(bounds(window, 0.0)).build_as_child(window)
    }

    pub fn build_content(&self, window: &Window, builder: WebViewBuilder) -> Result<WebView> {
        builder.with_bounds(page_bounds(window, 0.0)).build_as_child(window)
    }

    pub fn layout<'a>(
        &self,
        window: &Window,
        shell: &WebView,
        views: impl Iterator<Item = &'a WebView>,
        locked: bool,
        drawer: f64,
    ) -> Result<()> {
        let mut shell_bounds = bounds(window, 0.0);
        // On macOS the bar and its list simply lie under the views, ready to be uncovered.
        if !locked && !cfg!(target_os = "macos") {
            let width = window.inner_size().to_logical::<f64>(window.scale_factor()).width;
            shell_bounds.size = LogicalSize::new(width, BAR_HEIGHT + drawer).into();
        }
        shell.set_bounds(shell_bounds)?;
        for view in views {
            view.set_bounds(page_bounds(window, drawer))?;
        }
        Ok(())
    }
}

/// Where a page goes. The open list pushes it down without changing its size.
fn page_bounds(window: &Window, drawer: f64) -> Rect {
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    // Only on macOS does the bar's view lie behind the page and fill the space around it.
    let (side, gap) = if cfg!(target_os = "macos") { (side(size.width), PAGE_GAP) } else { (0.0, 0.0) };
    Rect {
        position: LogicalPosition::new(side, BAR_HEIGHT + drawer).into(),
        size: LogicalSize::new(size.width - 2.0 * side, (size.height - BAR_HEIGHT - gap).max(1.0)).into(),
    }
}

/// Space at the sides of the bar and the page; the same as `--side` in `shell.html`.
fn side(width: f64) -> f64 {
    (width * 0.04).clamp(18.0, 72.0)
}

/// The window area below `y`.
fn bounds(window: &Window, y: f64) -> Rect {
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    Rect {
        position: LogicalPosition::new(0.0, y).into(),
        size: LogicalSize::new(size.width, (size.height - y).max(1.0)).into(),
    }
}
