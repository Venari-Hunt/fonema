//! Smaller audio (owner, 2026-12-22: Dune's audio alone was 1.2 GB, "this could easily start piling up"). Each
//! transcribed book's audio is re-encoded once to Opus (Settings › Storage, on by default), on its own thread at low CPU
//! priority, never while a game runs. Transcription cuts its own 16 kHz mono pieces, so it never hears the difference.

use crate::jobs::{update_book, UPDATING};
use crate::library::{self, Book};
use crate::media::tool;
use crate::Shared;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const OUT: &str = "audio.opus";

/// What Settings shows: the book being made smaller and how far it got.
#[derive(serde::Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub book: String,
    pub title: String,
    pub progress: f64,
}

pub static NOW: Mutex<Option<Status>> = Mutex::new(None);

/// The audio already is Opus, or close to the target bitrate: re-encoding would lose quality for little space.
pub fn small_enough(codec: &str, bit_rate: u64, kbps: u32) -> bool {
    codec == "opus" || (bit_rate > 0 && bit_rate <= kbps as u64 * 1000 * 13 / 10)
}

fn probe(path: &Path) -> Option<(String, u64, f64)> {
    let out = tool("ffprobe")
        .args(["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name:format=bit_rate,duration", "-of", "json"])
        .arg(path)
        .output()
        .ok()?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let codec = v["streams"][0]["codec_name"].as_str().unwrap_or_default().to_string();
    let num = |x: &serde_json::Value| x.as_str().and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
    Some((codec, num(&v["format"]["bit_rate"]) as u64, num(&v["format"]["duration"])))
}

/// Old audio files a swap could not delete (the reader still had them open), and the parts of a book that was put together
/// right before Fonema closed: gone at the next start.
pub fn clean_leftovers(books: &Path) {
    for b in library::list_books(books) {
        let dir = library::book_dir(books, &b.id);
        if !b.parts.is_empty() && !b.audio.is_empty() {
            crate::parts::clean(&dir);
        }
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            let stray = n.starts_with("audio.") && n != b.audio && !n.ends_with(".part") && !n.ends_with(".ytdl") && !b.audio.is_empty() && b.compressed;
            if stray || n == format!("{OUT}.part") {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

pub fn run(app: AppHandle, s: Arc<Shared>) {
    // let the app open and the first transcription start before anything else uses the CPU
    std::thread::sleep(Duration::from_secs(30));
    loop {
        let settings = s.settings.lock().unwrap().clone();
        let books = s.books_dir();
        let busy = UPDATING.load(Ordering::SeqCst) || (settings.pause_for_games && crate::busy::game_running().is_some());
        let next = if settings.compress_audio && !busy {
            let mut all = library::list_books(&books);
            all.sort_by_key(|b| b.created_at);
            all.into_iter().find(|b| b.status == "ready" && !b.compressed && !b.audio.is_empty() && b.joins.is_empty() && *crate::more::NOW.lock().unwrap() != b.id)
        } else {
            None
        };
        let Some(b) = next else {
            std::thread::sleep(Duration::from_secs(30));
            continue;
        };
        match compress(&app, &s, &b, settings.compress_kbps) {
            Ok(()) => {}
            // setup brings FFmpeg back (Settings › Setup); try again later
            Err(e) if e.starts_with("FFmpeg is missing") => std::thread::sleep(Duration::from_secs(300)),
            Err(e) => {
                crate::log::book(&b, &format!("couldn't make the audio smaller: {e}"));
                // a file FFmpeg can't make smaller is left as it is, and never tried again
                let _ = update_book(&app, &s, &b.id, |x| x.compressed = true);
            }
        }
        *NOW.lock().unwrap() = None;
        let _ = app.emit("compress", ());
    }
}

/// Stops when the app is about to update, the setting is turned off or the book gets more audio (more.rs); the half-made file is removed.
fn should_stop(s: &Shared, id: &str) -> bool {
    UPDATING.load(Ordering::SeqCst) || !s.settings.lock().unwrap().compress_audio || *crate::more::NOW.lock().unwrap() == id
}

fn compress(app: &AppHandle, s: &Shared, b: &Book, kbps: u32) -> Result<(), String> {
    let dir = library::book_dir(&s.books_dir(), &b.id);
    let src = dir.join(&b.audio);
    let (codec, bit_rate, duration) = probe(&src).ok_or("FFprobe could not read the audio")?;
    if small_enough(&codec, bit_rate, kbps) {
        update_book(app, s, &b.id, |x| x.compressed = true)?;
        return Ok(());
    }
    let part = dir.join(format!("{OUT}.part"));
    *NOW.lock().unwrap() = Some(Status { book: b.id.clone(), title: b.title.clone(), progress: 0.0 });
    let _ = app.emit("compress", ());
    let mut c = tool("ffmpeg");
    // below-normal priority: reading and transcribing stay smooth while this runs
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000 | 0x0000_4000);
    }
    let mut child = c
        .args(["-v", "error", "-nostats", "-progress", "pipe:1", "-y", "-i"])
        .arg(&src)
        .args(["-vn", "-map_metadata", "-1", "-c:a", "libopus", "-b:a", &format!("{kbps}k"), "-vbr", "on"])
        // Smallest is mono: at 24 kbps one channel keeps the voice clear (owner heard no difference, 2026-12-22)
        .args(if kbps <= 24 { &["-ac", "1"][..] } else { &[][..] })
        .args(["-f", "ogg"])
        .arg(&part)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "FFmpeg is missing. Settings › Setup gets it.".to_string())?;
    let out = child.stdout.take().ok_or("no FFmpeg output")?;
    let mut stopped = false;
    for line in BufReader::new(out).lines().map_while(Result::ok) {
        if should_stop(s, &b.id) {
            let _ = child.kill();
            stopped = true;
            break;
        }
        if let Some(us) = line.strip_prefix("out_time_us=").and_then(|v| v.parse::<f64>().ok()) {
            if duration > 0.0 {
                if let Some(n) = NOW.lock().unwrap().as_mut() {
                    n.progress = (us / 1e6 / duration).clamp(0.0, 1.0);
                }
            }
        }
    }
    let ok = child.wait().map(|st| st.success()).unwrap_or(false);
    // more audio may have come at its last moment
    stopped |= *crate::more::NOW.lock().unwrap() == b.id;
    if stopped || !ok {
        let _ = std::fs::remove_file(&part);
        return if stopped { Ok(()) } else { Err("FFmpeg could not make it smaller".into()) };
    }
    // the words are timed on this audio: a new file of another length would put the glow off
    let made = probe(&part).map(|p| p.2).unwrap_or(0.0);
    if (made - duration).abs() > 0.5 {
        let _ = std::fs::remove_file(&part);
        return Err(format!("length changed ({duration:.1} s → {made:.1} s)"));
    }
    let old_size = std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
    let new_size = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    std::fs::rename(&part, dir.join(OUT)).map_err(|e| e.to_string())?;
    let old = b.audio.clone();
    update_book(app, s, &b.id, |x| {
        x.audio = OUT.into();
        x.compressed = true;
        x.audio_saved = old_size.saturating_sub(new_size);
    })?;
    // an open reader moves to the new file within a second; a piece being cut from the old one finishes first
    std::thread::sleep(Duration::from_secs(20));
    if old != OUT {
        let _ = std::fs::remove_file(dir.join(&old));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::small_enough;

    #[test]
    fn keeps_audio_that_is_small_already() {
        assert!(small_enough("opus", 160_000, 48));
        assert!(small_enough("mp3", 56_000, 48));
        assert!(!small_enough("aac", 128_000, 48));
        assert!(!small_enough("mp3", 0, 48));
    }
}
