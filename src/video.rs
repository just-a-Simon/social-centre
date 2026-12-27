//! Lighter videos on weaker computers: pages are asked to play H.264 there; see `ui/light-video.js`.
//!
//! Stronger computers keep the choice of the page: the other formats look better and are the only ones above 1080p.
use crate::{log, platform};
use serde_json::json;
use std::{sync::OnceLock, thread};

const SCRIPT: &str = include_str!("ui/light-video.js");

const GIB: u64 = 1 << 30;
/// Up to this much memory, a computer counts as weak. A part of it often belongs to the graphics chip.
const LITTLE_MEMORY: u64 = 8 * GIB;
/// Up to this many threads, playing a heavy format on the processor leaves too little for everything else.
const FEW_THREADS: usize = 4;

/// What is unknown does not make a computer weak.
fn is_weak(memory: Option<u64>, threads: Option<usize>) -> bool {
    memory.is_some_and(|bytes| bytes <= LITTLE_MEMORY) || threads.is_some_and(|count| count <= FEW_THREADS)
}

/// The script for pages, if this computer needs it. Neither value changes while the app runs.
pub fn page_script() -> Option<&'static str> {
    static WEAK: OnceLock<bool> = OnceLock::new();
    let weak = *WEAK.get_or_init(|| {
        let memory = platform::memory();
        let threads = thread::available_parallelism().ok().map(|count| count.get());
        let weak = is_weak(memory, threads);
        // Explains why a video looks worse, or does not play, on one computer only.
        log::info("video.format.chosen", json!({ "light": weak, "memory_mb": memory.map(|bytes| bytes >> 20), "threads": threads }));
        weak
    });
    weak.then_some(SCRIPT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn little_memory_or_few_threads_make_a_computer_weak() {
        assert!(is_weak(Some(4 * GIB), Some(8)));
        // The system keeps a part to itself, so "8 GB" is always a bit less.
        assert!(is_weak(Some(8 * GIB - 300_000_000), Some(16)));
        assert!(is_weak(Some(32 * GIB), Some(4)));
        assert!(!is_weak(Some(16 * GIB - 500_000_000), Some(8)));
        assert!(!is_weak(None, Some(8)));
        assert!(!is_weak(None, None));
    }

    #[test]
    fn the_system_tells_how_much_memory_there_is() {
        let memory = platform::memory().unwrap();
        assert!((GIB / 4..GIB << 14).contains(&memory), "{memory}");
    }
}
