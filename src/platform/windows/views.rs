//! How pages look and move inside the window: rounded corners, making room for the list, switching.
use crate::{BAR_HEIGHT, platform::child::{PAGE_RADIUS, SLIDE_SECONDS}};
use std::{cell::RefCell, collections::HashMap, time::Instant};
use windows::{
    Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::{CreateRoundRectRgn, GetWindowRgnBox, MapWindowPoints, RGN_ERROR, SetWindowRgn},
        UI::{
            HiDpi::GetDpiForWindow,
            WindowsAndMessaging::{
                GetClientRect, GetParent, HWND_TOP, KillTimer, SPI_GETCLIENTAREAANIMATION, SWP_NOACTIVATE, SWP_NOMOVE,
                SWP_NOSIZE, SWP_NOZORDER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SetTimer, SetWindowPos, SystemParametersInfoW,
                USER_TIMER_MINIMUM,
            },
        },
    },
    core::BOOL,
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
    // It is where it should be now.
    stop_sliding();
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

/// Pages on their way down, to make room for the list, or back.
struct Slide {
    pages: Vec<HWND>,
    from: i32,
    to: i32,
    start: Instant,
    timer: usize,
}

thread_local! {
    static SLIDE: RefCell<Option<Slide>> = const { RefCell::new(None) };
}

/// Glides the pages down by `drawer`, which uncovers the list lying under them.
pub fn slide<'a>(views: impl Iterator<Item = &'a WebView>, drawer: f64) -> bool {
    stop_sliding();
    let pages: Vec<_> = views.filter_map(container).collect();
    let Some(&first) = pages.first() else { return true };
    if !animates() {
        return false;
    }
    let to = pixels(first, BAR_HEIGHT + drawer);
    // SAFETY: the callback only uses what belongs to this thread.
    let timer = unsafe { SetTimer(None, 0, USER_TIMER_MINIMUM, Some(slide_on)) };
    SLIDE.set(Some(Slide { from: place(first).y, to, pages, start: Instant::now(), timer }));
    true
}

fn stop_sliding() {
    if let Some(slide) = SLIDE.take() {
        // SAFETY: the timer was started by this thread.
        let _ = unsafe { KillTimer(None, slide.timer) };
    }
}

unsafe extern "system" fn slide_on(_: HWND, _: u32, _: usize, _: u32) {
    let arrived = SLIDE.with_borrow(|slide| {
        let Some(slide) = slide else { return false };
        let part = (slide.start.elapsed().as_secs_f64() / SLIDE_SECONDS).min(1.0);
        let y = slide.from + (f64::from(slide.to - slide.from) * ease(part)).round() as i32;
        for &page in &slide.pages {
            // SAFETY: the system refuses the handle of a page that has been closed meanwhile.
            unsafe {
                let _ = SetWindowPos(page, None, place(page).x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            }
        }
        part == 1.0
    });
    if arrived {
        stop_sliding();
    }
}

/// Close to `ease-in-out` in CSS, with which the frame around the page moves.
fn ease(part: f64) -> f64 {
    part * part * (3.0 - 2.0 * part)
}

/// Where a page lies in the window.
fn place(page: HWND) -> POINT {
    let mut corner = [POINT::default()];
    // SAFETY: writes only to the local variable.
    unsafe { MapWindowPoints(Some(page), GetParent(page).ok(), &mut corner) };
    corner[0]
}

/// The setting that pages know as `prefers-reduced-motion`.
fn animates() -> bool {
    let mut on = BOOL::from(true);
    // SAFETY: the system writes a value of this type.
    let _ = unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            Some((&raw mut on).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    on.as_bool()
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
