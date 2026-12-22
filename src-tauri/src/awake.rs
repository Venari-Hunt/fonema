//! Keep screen on (owner, 2026-12-22): while the reader plays with the SCREEN key on, Windows keeps the display and the
//! PC awake. SetThreadExecutionState holds only while the thread that set it lives, so one thread of our own owns it.

use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};

static TX: OnceLock<Mutex<Sender<bool>>> = OnceLock::new();

#[cfg(windows)]
fn set(on: bool) {
    #[link(name = "kernel32")]
    extern "system" {
        fn SetThreadExecutionState(flags: u32) -> u32;
    }
    const CONTINUOUS: u32 = 0x8000_0000;
    const SYSTEM: u32 = 0x0000_0001;
    const DISPLAY: u32 = 0x0000_0002;
    unsafe {
        SetThreadExecutionState(if on { CONTINUOUS | SYSTEM | DISPLAY } else { CONTINUOUS });
    }
}

#[cfg(not(windows))]
fn set(_on: bool) {}

/// Asks Windows to keep the screen on (true) or lets it sleep as usual again (false).
pub fn keep(on: bool) {
    let tx = TX.get_or_init(|| {
        let (tx, rx) = channel::<bool>();
        std::thread::spawn(move || {
            for on in rx {
                set(on);
            }
            set(false);
        });
        Mutex::new(tx)
    });
    let _ = tx.lock().unwrap().send(on);
}
