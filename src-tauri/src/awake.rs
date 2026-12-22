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

/// Seconds since the last keyboard or mouse input anywhere on the PC (owner, 2026-12-22: "are you still there").
#[cfg(windows)]
pub fn idle_seconds() -> u64 {
    #[repr(C)]
    struct LastInput {
        size: u32,
        time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(info: *mut LastInput) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    let mut li = LastInput { size: std::mem::size_of::<LastInput>() as u32, time: 0 };
    unsafe {
        if GetLastInputInfo(&mut li) == 0 {
            return 0;
        }
        (GetTickCount().wrapping_sub(li.time) / 1000) as u64
    }
}

#[cfg(not(windows))]
pub fn idle_seconds() -> u64 {
    0
}

/// The sleep timer's end (shared/sleep.ts): "screen" turns the displays off, "sleep" puts the PC to sleep, "shutdown"
/// shuts it down. The 30 s warning before the last two is the UI's.
#[cfg(windows)]
pub fn power(kind: &str) -> Result<(), String> {
    #[link(name = "user32")]
    extern "system" {
        fn PostMessageW(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> i32;
    }
    #[link(name = "powrprof")]
    extern "system" {
        fn SetSuspendState(hibernate: u8, force: u8, wake_off: u8) -> u8;
    }
    match kind {
        // HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, 2 = off; posted, so a hung window never blocks us
        "screen" => unsafe {
            PostMessageW(0xffff, 0x0112, 0xF170, 2);
            Ok(())
        },
        "sleep" => unsafe {
            if SetSuspendState(0, 0, 0) == 0 {
                Err("Windows didn't go to sleep.".into())
            } else {
                Ok(())
            }
        },
        "shutdown" => std::process::Command::new("shutdown")
            .args(["/s", "/t", "0"])
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string()),
        _ => Err(format!("Unknown power action {kind}")),
    }
}

#[cfg(not(windows))]
pub fn power(_kind: &str) -> Result<(), String> {
    Ok(())
}
