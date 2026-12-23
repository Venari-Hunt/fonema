//! Help › Tell us: a small log of what Fonema did, for bug reports. It can end up in a public GitHub issue, so no book
//! title, link, file path or Windows user name is ever written: books go by a short code, and `scrub` takes the rest out.

use crate::library::Book;
use crate::setup;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

/// Past this the file becomes fonema.old.log (the one before it goes), so the log never takes more than twice this.
const MAX_BYTES: u64 = 256 * 1024;
/// An engine's raw error can be pages long; its start says what happened.
const MAX_LINE: usize = 400;
/// The screen can repeat one error on every frame; after this many the rest are left out until the next start.
const MAX_SCREEN_ERRORS: u32 = 20;

static LOCK: Mutex<()> = Mutex::new(());

/// None before setup::init (tests, or a panic very early): nothing is written then.
pub fn dir() -> Option<PathBuf> {
    setup::try_root().map(|r| r.join("logs"))
}

pub fn line(text: &str) {
    put(text, &[]);
}

/// "book 3f2a: added from a link"
pub fn book(b: &Book, text: &str) {
    let file = Path::new(&b.source);
    let part = |p: Option<&std::ffi::OsStr>| p.map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    let hide = [b.source.clone(), part(file.file_name()), part(file.file_stem()), b.title.clone(), b.author.clone(), b.id.clone()];
    put(&format!("book {}: {text}", code(&b.id)), &hide);
}

fn put(text: &str, hide: &[String]) {
    let Some(dir) = dir() else { return };
    let user = std::env::var("USERNAME").unwrap_or_default();
    let text = scrub(text, hide, &user);
    // a panic in another thread must not end the log, so a poisoned lock is taken as it is
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let _ = append(&dir, &format!("{} {text}", stamp()), MAX_BYTES);
}

fn append(dir: &Path, line: &str, max: u64) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let file = dir.join("fonema.log");
    if std::fs::metadata(&file).map(|m| m.len() >= max).unwrap_or(false) {
        std::fs::rename(&file, dir.join("fonema.old.log"))?;
    }
    let mut f: File = OpenOptions::new().create(true).append(true).open(&file)?;
    writeln!(f, "{line}")
}

/// The last n lines, reaching into the older file right after a swap. No file yet is an empty log, not an error.
fn tail(dir: &Path, n: usize) -> std::io::Result<Vec<String>> {
    let read = |name: &str| match std::fs::read(dir.join(name)) {
        Ok(b) => Ok(String::from_utf8_lossy(&b).lines().map(String::from).collect::<Vec<_>>()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e),
    };
    let mut all = read("fonema.log")?;
    if all.len() < n {
        let mut old = read("fonema.old.log")?;
        old.append(&mut all);
        all = old;
    }
    Ok(all.split_off(all.len().saturating_sub(n)))
}

/// Four hex digits from the book's folder name (FNV-1a): the same book keeps its code, and nobody can read the title back.
fn code(id: &str) -> String {
    let h = id.bytes().fold(0x811c_9dc5_u32, |h, b| (h ^ b as u32).wrapping_mul(0x0100_0193));
    format!("{:04x}", (h >> 16) ^ (h & 0xffff))
}

/// One line with everything private taken out: links, file paths, what is in `hide`, the Windows user name, video ids.
fn scrub(text: &str, hide: &[String], user: &str) -> String {
    let flat = text.split(['\r', '\n']).map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" / ");
    let mut c: Vec<char> = flat.chars().collect();
    c = without_links(&c);
    c = without_paths(&c);
    let mut hide: Vec<&String> = hide.iter().filter(|h| h.chars().count() > 2).collect();
    // the longest first: a title inside a longer one must not leave the rest of it behind
    hide.sort_by_key(|h| std::cmp::Reverse(h.len()));
    for h in hide {
        c = replaced(&c, h, "(book)");
    }
    if user.chars().count() > 2 {
        c = replaced(&c, user, "(user)");
    }
    without_ids(&c.into_iter().collect::<String>()).chars().take(MAX_LINE).collect()
}

fn at(c: &[char], i: usize, s: &str) -> bool {
    s.chars().enumerate().all(|(k, x)| c.get(i + k).is_some_and(|y| y.eq_ignore_ascii_case(&x)))
}

fn without_links(c: &[char]) -> Vec<char> {
    let mut out = vec![];
    let mut i = 0;
    while i < c.len() {
        if at(c, i, "http://") || at(c, i, "https://") {
            out.extend("(link)".chars());
            while i < c.len() && !c[i].is_whitespace() && !"\"<>".contains(c[i]) {
                i += 1;
            }
        } else {
            out.push(c[i]);
            i += 1;
        }
    }
    out
}

/// A path has no sure end (names hold spaces and quotes), so it runs up to a character no file name can have.
fn without_paths(c: &[char]) -> Vec<char> {
    let drive = |i: usize| c.get(i).is_some_and(char::is_ascii_alphabetic) && c.get(i + 1) == Some(&':') && matches!(c.get(i + 2), Some('\\' | '/'));
    let mut out: Vec<char> = vec![];
    let mut i = 0;
    while i < c.len() {
        let long = if at(c, i, "\\\\?\\") { 4 } else { 0 };
        let word = i > 0 && c[i - 1].is_alphanumeric();
        let start = if !word && drive(i + long) { long + 3 } else if at(c, i, "\\\\") { long.max(2) } else { 0 };
        if start == 0 {
            out.push(c[i]);
            i += 1;
            continue;
        }
        out.extend("(file)".chars());
        i += start;
        while i < c.len() && !"\"<>|*?:".contains(c[i]) && !at(c, i, " (os error") {
            i += 1;
        }
    }
    out
}

fn replaced(c: &[char], what: &str, with: &str) -> Vec<char> {
    let low = |x: char| x.to_lowercase().next().unwrap_or(x);
    let w: Vec<char> = what.chars().map(low).collect();
    let mut out = vec![];
    let mut i = 0;
    while i < c.len() {
        if i + w.len() <= c.len() && c[i..i + w.len()].iter().zip(&w).all(|(a, b)| low(*a) == *b) {
            out.extend(with.chars());
            i += w.len();
        } else {
            out.push(c[i]);
            i += 1;
        }
    }
    out
}

/// yt-dlp starts its errors with "[youtube] <video id>: ", which names the book as well as a link does.
fn without_ids(t: &str) -> String {
    let mut parts = t.split("] ");
    let mut out = parts.next().unwrap_or_default().to_string();
    for p in parts {
        out.push_str("] ");
        match p.split_once(": ") {
            Some((id, rest)) if !id.is_empty() && !id.contains(' ') => {
                out.push_str("(id): ");
                out.push_str(rest);
            }
            _ => out.push_str(p),
        }
    }
    out
}

/// This PC's own time, "2026-12-23 09:41:02".
#[cfg(windows)]
fn stamp() -> String {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(t: *mut [u16; 8]);
    }
    // SYSTEMTIME: year, month, day of week, day, hour, minute, second, ms
    let mut t = [0u16; 8];
    unsafe { GetLocalTime(&mut t) };
    format!("{}-{:02}-{:02} {:02}:{:02}:{:02}", t[0], t[1], t[3], t[4], t[5], t[6])
}

#[cfg(not(windows))]
fn stamp() -> String {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs().to_string()).unwrap_or_default()
}

/// A crash inside Fonema leaves a line too.
pub fn catch_panics() {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        line(&format!("crash: {info}"));
        before(info);
    }));
}

/// For the message in Help › Tell us.
#[tauri::command]
pub fn recent_log(n: usize) -> Result<Vec<String>, String> {
    let dir = dir().ok_or("There is no log yet.")?;
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    tail(&dir, n).map_err(|_| "Couldn’t read the log.".to_string())
}

#[tauri::command]
pub fn open_logs_folder() -> Result<(), String> {
    let dir = dir().ok_or("There is no log yet.")?;
    std::fs::create_dir_all(&dir).map_err(|_| "Couldn’t open the logs folder.".to_string())?;
    std::process::Command::new("explorer").arg(&dir).spawn().map(|_| ()).map_err(|_| "Couldn’t open Explorer.".to_string())
}

/// An error on the screen's side (main.tsx).
#[tauri::command]
pub fn log_screen_error(text: String) {
    static SEEN: AtomicU32 = AtomicU32::new(0);
    if SEEN.fetch_add(1, Ordering::Relaxed) < MAX_SCREEN_ERRORS {
        line(&format!("screen: {text}"));
    }
}

/// "Windows 11 (26300)"
#[tauri::command]
pub fn windows_version() -> String {
    use sysinfo::System;
    format!("{} {}", System::name().unwrap_or("Windows".into()), System::os_version().unwrap_or_default()).trim().to_string()
}

/// Opens a web page in the browser. Only https: this must never start a program or open a file.
#[tauri::command]
pub fn open_link(url: String) -> Result<(), String> {
    if !is_web(&url) {
        return Err("That isn’t a web link.".into());
    }
    browse(&url).then_some(()).ok_or_else(|| "Couldn’t open your browser.".to_string())
}

fn is_web(url: &str) -> bool {
    url.len() > 8 && url.starts_with("https://") && url.bytes().all(|b| b.is_ascii_graphic() && !b"\"'<>\\^`{|}".contains(&b))
}

#[cfg(windows)]
fn browse(url: &str) -> bool {
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(hwnd: isize, op: *const u16, file: *const u16, args: *const u16, dir: *const u16, show: i32) -> isize;
    }
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (op, file) = (wide("open"), wide(url));
    // over 32 means it worked; 1 = a normal window
    unsafe { ShellExecuteW(0, op.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), 1) > 32 }
}

#[cfg(not(windows))]
fn browse(_url: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clean(t: &str) -> String {
        scrub(t, &["Dom Casmurro".into(), "dom-casmurro".into(), "It".into()], "Maria")
    }

    #[test]
    fn no_title_link_path_or_user_name_stays() {
        assert_eq!(clean("DOM CASMURRO failed for maria"), "(book) failed for (user)");
        assert_eq!(clean("get https://youtu.be/abc?x=1 failed"), "get (link) failed");
        assert_eq!(clean(r"open C:\Users\Maria\Fonema\dom-casmurro\audio.m4a: Access denied (os error 5)"), "open (file): Access denied (os error 5)");
        assert_eq!(clean(r"\\?\C:\Users\Maria\It’s a book (1).mp3 (os error 2)"), "(file) (os error 2)");
        assert_eq!(clean(r#"File "D:/Books/O'Brien.mp3", line 3"#), r#"File "(file)", line 3"#);
        assert_eq!(clean(r"\\nas\books\Dune.mp3: gone"), "(file): gone");
        assert_eq!(clean("ERROR: [youtube] dQw4w9: Private video"), "ERROR: [youtube] (id): Private video");
    }

    #[test]
    fn plain_text_stays_and_long_errors_are_cut() {
        assert_eq!(clean("setup: engine ready"), "setup: engine ready");
        assert_eq!(clean("It ended:\n  at line 3\r\n\n  code 1"), "It ended: / at line 3 / code 1");
        assert_eq!(clean(&"é".repeat(900)).chars().count(), MAX_LINE);
    }

    #[test]
    fn a_book_keeps_one_short_code() {
        assert_eq!(code("dom-casmurro"), code("dom-casmurro"));
        assert_ne!(code("dom-casmurro"), code("dune"));
        assert_eq!(code("dune").len(), 4);
    }

    #[test]
    fn the_log_stays_small_and_its_end_is_kept() {
        let dir = std::env::temp_dir().join(format!("fonema-log-{}", std::process::id()));
        assert!(tail(&dir, 50).unwrap().is_empty());
        for i in 0..100 {
            append(&dir, &format!("line {i}"), 200).unwrap();
        }
        assert!(std::fs::metadata(dir.join("fonema.log")).unwrap().len() <= 210);
        assert!(std::fs::metadata(dir.join("fonema.old.log")).unwrap().len() <= 210);
        let last = tail(&dir, 5).unwrap();
        assert_eq!(last, ["line 95", "line 96", "line 97", "line 98", "line 99"]);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn lines_carry_this_pcs_time_and_reports_its_windows() {
        let t = stamp();
        #[cfg(windows)]
        assert!(t.len() == 19 && t.starts_with("20") && t.as_bytes()[10] == b' ', "{t}");
        assert!(!t.is_empty() && !windows_version().is_empty());
    }

    #[test]
    fn only_web_links_open() {
        assert!(is_web("https://github.com/Venari-Hunt/fonema/issues/new?title=a%20b&body=c"));
        for bad in ["http://x.y", "file:///C:/x.exe", "C:\\x.exe", "https://", "https://x.y/a b", "https://x.y/\"&calc"] {
            assert!(!is_web(bad), "{bad}");
        }
    }
}
