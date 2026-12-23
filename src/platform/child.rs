//! Layout for systems where web views are positioned by hand inside the window.
use crate::BAR_HEIGHT;
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    window::Window,
};
use wry::{Rect, Result, WebView, WebViewBuilder};

pub struct Host;

impl Host {
    pub fn new(_window: &Window) -> Self {
        Self
    }

    pub fn build_shell(&self, window: &Window, builder: WebViewBuilder) -> Result<WebView> {
        builder.with_bounds(bounds(window, 0.0)).build_as_child(window)
    }

    pub fn build_content(&self, window: &Window, builder: WebViewBuilder) -> Result<WebView> {
        builder.with_bounds(bounds(window, BAR_HEIGHT)).build_as_child(window)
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
            // The open list pushes the page down without changing its size.
            let mut rect = bounds(window, BAR_HEIGHT);
            rect.position = LogicalPosition::new(0.0, BAR_HEIGHT + drawer).into();
            view.set_bounds(rect)?;
        }
        Ok(())
    }
}

/// The window area below `y`.
fn bounds(window: &Window, y: f64) -> Rect {
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    Rect {
        position: LogicalPosition::new(0.0, y).into(),
        size: LogicalSize::new(size.width, (size.height - y).max(1.0)).into(),
    }
}
