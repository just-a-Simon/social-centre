//! How pages look and move inside the window: rounded corners, making room for the list, switching.
use crate::{BAR_HEIGHT, platform::child::PAGE_RADIUS};
use std::{cell::RefCell, collections::HashMap};
use windows::{
    Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::{CreateRoundRectRgn, GetWindowRgnBox, MapWindowPoints, RGN_ERROR, SetWindowRgn},
        UI::{
            HiDpi::GetDpiForWindow,
            WindowsAndMessaging::{
                GetClientRect, GetParent, HWND_TOP, KillTimer, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SetTimer,
                SetWindowPos,
            },
        },
    },
};
use wry::{WebView, WebViewExtWindows};

/// The window in which a page lies.
fn container(view: &WebView) -> Option<HWND> {
    let mut hwnd = HWND::default();
    // SAFETY: a plain getter writing to a local variable.
    unsafe { view.controller().ParentWindow(&mut hwnd) }.ok().map(|()| hwnd)
}

fn pixels(hwnd: HWND, length: f64) -> i32 {
    // SAFETY: a plain getter.
    (length * f64::from(unsafe { GetDpiForWindow(hwnd) }) / 96.0).round() as i32
}

/// Cuts the corners of a page. Unlike on macOS, the shape has to be made again for each size.
pub fn resized(view: &WebView) {
    let Some(hwnd) = container(view) else { return };
    let (mut size, mut shape) = (RECT::default(), RECT::default());
    // SAFETY: plain getters, and the system takes over the region.
    unsafe {
        if GetClientRect(hwnd, &mut size).is_err() || (GetWindowRgnBox(hwnd, &mut shape) != RGN_ERROR && shape == size) {
            return;
        }
        let corner = 2 * pixels(hwnd, PAGE_RADIUS);
        // The right and bottom edges are not part of a region.
        let region = CreateRoundRectRgn(0, 0, size.right + 1, size.bottom + 1, corner, corner);
        SetWindowRgn(hwnd, Some(region), true);
    }
}

/// Moves the pages down by `drawer`, which uncovers the list lying under them, or back. In one step: a timer of Windows
/// moves them about 60 times in a second, which looks rough on a quick display and only keeps the list waiting.
pub fn slide<'a>(views: impl Iterator<Item = &'a WebView>, drawer: f64) -> bool {
    for page in views.filter_map(container) {
        // SAFETY: the page belongs to a view that is open.
        let _ = unsafe {
            let y = pixels(page, BAR_HEIGHT + drawer);
            SetWindowPos(page, None, place(page).x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
        };
    }
    true
}

/// Where a page lies in the window.
fn place(page: HWND) -> POINT {
    let mut corner = [POINT::default()];
    // SAFETY: writes only to the local variable.
    unsafe { MapWindowPoints(Some(page), GetParent(page).ok(), &mut corner) };
    corner[0]
}

/// How long a page that was hidden may take to draw itself: about three pictures on a common display.
const DRAWING_MILLISECONDS: u32 = 48;

/// What to do when a page has had the time to draw itself.
struct Arrival {
    page: HWND,
    covered: Box<dyn Fn()>,
}

thread_local! {
    /// By their timers. The user may switch again before a page is there.
    static ARRIVALS: RefCell<HashMap<usize, Arrival>> = RefCell::default();
}

/// A page that was hidden is blank for a moment. It spends it under the old one, so nothing flashes in between.
pub fn show_instead(old: Option<&WebView>, new: &WebView, covered: impl Fn() + 'static) {
    let pages = old.and_then(container).zip(container(new));
    if let Some((old, page)) = pages {
        // SAFETY: both windows belong to views that are open.
        let _ = unsafe { SetWindowPos(page, Some(old), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
    }
    crate::report(new.set_visible(true));
    let Some((_, page)) = pages else { return covered() };
    // SAFETY: the callback only uses what belongs to this thread.
    let timer = unsafe { SetTimer(None, 0, DRAWING_MILLISECONDS, Some(arrive)) };
    if timer == 0 {
        raise(page);
        return covered();
    }
    ARRIVALS.with_borrow_mut(|arrivals| arrivals.insert(timer, Arrival { page, covered: Box::new(covered) }));
}

unsafe extern "system" fn arrive(_: HWND, _: u32, timer: usize, _: u32) {
    // SAFETY: the timer was started by this thread.
    let _ = unsafe { KillTimer(None, timer) };
    if let Some(Arrival { page, covered }) = ARRIVALS.with_borrow_mut(|arrivals| arrivals.remove(&timer)) {
        raise(page);
        covered();
    }
}

fn raise(page: HWND) {
    // SAFETY: the system refuses the handle of a page that has been closed meanwhile.
    let _ = unsafe { SetWindowPos(page, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
}
