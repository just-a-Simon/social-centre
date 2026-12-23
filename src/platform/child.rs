//! Layout for systems where web views are positioned by hand inside the window.
use crate::SIDEBAR_WIDTH;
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
        builder.with_bounds(bounds(window, SIDEBAR_WIDTH)).build_as_child(window)
    }

    pub fn layout<'a>(
        &self,
        window: &Window,
        shell: &WebView,
        views: impl Iterator<Item = &'a WebView>,
        locked: bool,
    ) -> Result<()> {
        let mut shell_bounds = bounds(window, 0.0);
        if !locked {
            let height = window.inner_size().to_logical::<f64>(window.scale_factor()).height;
            shell_bounds.size = LogicalSize::new(SIDEBAR_WIDTH, height).into();
        }
        shell.set_bounds(shell_bounds)?;
        for view in views {
            view.set_bounds(bounds(window, SIDEBAR_WIDTH))?;
        }
        Ok(())
    }
}

/// The window area to the right of `x`.
fn bounds(window: &Window, x: f64) -> Rect {
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    Rect {
        position: LogicalPosition::new(x, 0.0).into(),
        size: LogicalSize::new((size.width - x).max(1.0), size.height).into(),
    }
}
