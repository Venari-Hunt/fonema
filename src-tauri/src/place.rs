//! The place in a book, shared by the PC and the phone through a folder kept in step (docs/phone.md). Each device writes only
//! files of its own beside the book and reads everyone's; the newest wins. Two devices writing one file would leave the
//! folder with conflict copies, so the phone never writes book.json at all.
//!
//! `place.<device>.json` is this file's; the phone's player writes `place.<device>.player.json` (PlaybackService.kt), since it
//! goes on while the page sleeps.

use crate::library::{self, Book};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// The phone plays and reads: whatever else a book holds is the PC's to change.
pub const PHONE: bool = cfg!(mobile);

static DEVICE: OnceLock<String> = OnceLock::new();

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Place {
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<f64>,
    /// when `position` was written, in ms
    at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    read_at: Option<f64>,
    /// when `read_at` was written, in ms
    read_made: u64,
    /// the reading speed, 1.25 = a quarter faster
    #[serde(skip_serializing_if = "Option::is_none")]
    rate: Option<f64>,
    /// when `rate` was written, in ms
    rate_made: u64,
    /// in seconds, as in book.json
    opened_at: u64,
    /// The times are on the made-up clock of a book without audio (reading.rs): once it has audio they name no place in it.
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<bool>,
}

/// A newer place than this device's own.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Elsewhere {
    position: f64,
    at: u64,
    /// "pc" or "phone"
    device: String,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Reads this device's name, or gives it one: "pc" or "phone" and a few letters that say nothing about whose it is.
pub fn init(config_dir: &Path) {
    let file = config_dir.join("device");
    let kept = std::fs::read_to_string(&file).ok().map(|t| t.trim().to_string()).filter(|t| is_name(t));
    let name = kept.unwrap_or_else(|| {
        let made = format!("{}-{:06x}", if PHONE { "phone" } else { "pc" }, (now_ms() ^ ((std::process::id() as u64) << 7)) & 0xff_ffff);
        let _ = std::fs::create_dir_all(config_dir).and_then(|_| std::fs::write(&file, &made));
        made
    });
    let _ = DEVICE.set(name);
}

/// It becomes part of a file's name.
fn is_name(t: &str) -> bool {
    !t.is_empty() && t.len() <= 20 && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub fn device() -> &'static str {
    DEVICE.get().map(String::as_str).unwrap_or("pc-0")
}

/// Every place written beside a book, with the device it is from. A conflict copy counts too: it is one more place.
fn all(dir: &Path) -> Vec<(String, Place)> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let who = name.strip_prefix("place.")?.strip_suffix(".json")?.split('.').next()?.to_string();
            Some((who, serde_json::from_str(&std::fs::read_to_string(e.path()).ok()?).ok()?))
        })
        .collect()
}

/// Those on the clock the book has now. One that doesn't say is from before 2026-12-27, when a book kept its clock.
fn on_clock(mut places: Vec<(String, Place)>, text: bool) -> Vec<(String, Place)> {
    places.retain(|(_, p)| p.text.is_none_or(|t| t == text));
    places
}

fn heard(places: &[(String, Place)]) -> Option<&(String, Place)> {
    places.iter().filter(|(_, p)| p.position.is_some()).max_by_key(|(_, p)| p.at)
}

/// Puts the newest place into a book as it was read from book.json.
pub fn apply(dir: &Path, b: &mut Book) {
    let places = on_clock(all(dir), b.text_only);
    let last = heard(&places);
    if let Some(x) = last.and_then(|(_, p)| p.position) {
        b.position = x;
    }
    if let Some(x) = places.iter().filter(|(_, p)| p.read_at.is_some()).max_by_key(|(_, p)| p.read_made).and_then(|(_, p)| p.read_at) {
        b.read_at = x;
    }
    if let Some(x) = places.iter().filter(|(_, p)| p.rate.is_some_and(is_rate)).max_by_key(|(_, p)| p.rate_made).and_then(|(_, p)| p.rate) {
        b.rate = x;
    }
    b.opened_at = places.iter().map(|(_, p)| p.opened_at).max().unwrap_or(0).max(b.opened_at);
    b.settle_finished(last.map_or(0, |(_, p)| p.at / 1000));
}

/// A speed the player can play at.
fn is_rate(x: f64) -> bool {
    (0.25..=4.0).contains(&x)
}

/// Writes down this device's place, and the speed it reads at. `text`: the book has no audio. What is written now is the newest even when another device's clock runs ahead.
pub fn note(dir: &Path, text: bool, position: Option<f64>, read_at: Option<f64>, rate: Option<f64>, opened: bool) -> Result<(), String> {
    note_as(dir, device(), text, position, read_at, rate, opened)
}

fn note_as(dir: &Path, who: &str, text: bool, position: Option<f64>, read_at: Option<f64>, rate: Option<f64>, opened: bool) -> Result<(), String> {
    let rate = rate.filter(|x| is_rate(*x));
    if position.is_none() && read_at.is_none() && rate.is_none() && !opened {
        return Ok(());
    }
    let file = dir.join(format!("place.{who}.json"));
    let places = all(dir);
    // a broken one is written anew: it holds nothing but the last place
    let mut mine: Place = library::text_of(&file)?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    if text {
        mine.text = Some(true);
    } else if mine.text.take().is_some() {
        (mine.position, mine.read_at) = (None, None);
    }
    if position.is_some() {
        mine.position = position;
        mine.at = after(&places);
    }
    if read_at.is_some() {
        mine.read_at = read_at;
        mine.read_made = now_ms().max(places.iter().map(|(_, p)| p.read_made).max().unwrap_or(0) + 1);
    }
    if rate.is_some() {
        mine.rate = rate;
        mine.rate_made = now_ms().max(places.iter().map(|(_, p)| p.rate_made).max().unwrap_or(0) + 1);
    }
    if opened {
        mine.opened_at = library::now();
    }
    library::write_atomic(&file, &serde_json::to_string(&mine).map_err(|e| e.to_string())?)
}

fn after(places: &[(String, Place)]) -> u64 {
    now_ms().max(places.iter().map(|(_, p)| p.at).max().unwrap_or(0) + 1)
}

/// The newest place in a book when another device wrote it.
pub fn elsewhere(dir: &Path, text: bool) -> Option<Elsewhere> {
    elsewhere_from(dir, device(), text)
}

fn elsewhere_from(dir: &Path, me: &str, text: bool) -> Option<Elsewhere> {
    let places = on_clock(all(dir), text);
    let (who, p) = heard(&places)?;
    (who != me).then(|| Elsewhere { position: p.position.unwrap_or(0.0), at: p.at, device: who.split('-').next().unwrap_or("pc").to_string() })
}

/// Where the phone's player writes the place, and the time its first one has to be later than.
pub fn player_file(dir: &Path) -> (PathBuf, u64) {
    (dir.join(format!("place.{}.player.json", device())), after(&all(dir)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fonema-place-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_newest_place_wins_and_each_device_keeps_its_own_file() {
        let dir = folder("newest");
        let mut b = Book { position: 10.0, read_at: 5.0, ..Default::default() };
        apply(&dir, &mut b);
        assert_eq!((b.position, b.read_at), (10.0, 5.0));
        note_as(&dir, "pc-1", false, Some(100.0), None, None, true).unwrap();
        note_as(&dir, "phone-2", false, Some(200.0), None, None, false).unwrap();
        apply(&dir, &mut b);
        // no one wrote where they read to, so book.json's stands
        assert_eq!((b.position, b.read_at), (200.0, 5.0));
        assert!(b.opened_at > 0);
        note_as(&dir, "pc-1", false, None, Some(300.0), None, false).unwrap();
        apply(&dir, &mut b);
        assert_eq!((b.position, b.read_at), (200.0, 300.0));
        assert!(dir.join("place.pc-1.json").exists() && dir.join("place.phone-2.json").exists());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_newest_speed_wins_and_leaves_the_place_alone() {
        let dir = folder("rate");
        let mut b = Book::default();
        note_as(&dir, "pc-1", false, Some(100.0), None, Some(1.25), false).unwrap();
        note_as(&dir, "phone-2", false, None, None, Some(1.5), false).unwrap();
        apply(&dir, &mut b);
        assert_eq!((b.position, b.rate), (100.0, 1.5));
        // a place alone keeps the speed; a speed that cannot be played is none
        note_as(&dir, "pc-1", false, Some(120.0), None, None, false).unwrap();
        note_as(&dir, "pc-1", false, None, None, Some(0.0), false).unwrap();
        apply(&dir, &mut b);
        assert_eq!((b.position, b.rate), (120.0, 1.5));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_clock_that_runs_ahead_does_not_hold_the_place() {
        let dir = folder("clock");
        let ahead = now_ms() + 3_600_000;
        std::fs::write(dir.join("place.phone-2.player.json"), format!(r#"{{"position":50,"at":{ahead}}}"#)).unwrap();
        note_as(&dir, "pc-1", false, Some(60.0), None, None, false).unwrap();
        let mut b = Book::default();
        apply(&dir, &mut b);
        assert_eq!(b.position, 60.0);
        assert!(after(&all(&dir)) > ahead + 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn elsewhere_is_only_another_device() {
        let dir = folder("elsewhere");
        assert_eq!(elsewhere_from(&dir, "pc-1", false), None);
        note_as(&dir, "pc-1", false, Some(1.0), None, None, false).unwrap();
        assert_eq!(elsewhere_from(&dir, "pc-1", false), None);
        std::fs::write(dir.join("place.phone-2.player.json"), format!(r#"{{"position":50.5,"at":{}}}"#, now_ms() + 5)).unwrap();
        let e = elsewhere_from(&dir, "pc-1", false).unwrap();
        assert_eq!((e.position, e.device.as_str()), (50.5, "phone"));
        // the player's file is the phone's own
        assert_eq!(elsewhere_from(&dir, "phone-2", false), None);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_place_in_the_text_is_none_in_the_audio() {
        let dir = folder("text");
        let mut b = Book { position: 7.0, text_only: true, ..Default::default() };
        note_as(&dir, "phone-2", true, Some(40.0), None, None, false).unwrap();
        note_as(&dir, "pc-1", true, Some(60.0), None, Some(1.5), true).unwrap();
        apply(&dir, &mut b);
        assert_eq!(b.position, 60.0);
        // the audio came: the phone's place, written later on the old clock, doesn't count, nor does this device's own
        let mut b = Book { position: 300.0, ..Default::default() };
        note_as(&dir, "phone-2", true, Some(80.0), None, None, false).unwrap();
        apply(&dir, &mut b);
        assert_eq!((b.position, elsewhere_from(&dir, "pc-1", false)), (300.0, None));
        note_as(&dir, "pc-1", false, None, Some(310.0), None, false).unwrap();
        apply(&dir, &mut b);
        // the speed is no time and stays
        assert_eq!((b.position, b.read_at, b.rate), (300.0, 310.0, 1.5));
        note_as(&dir, "phone-2", false, Some(320.0), None, None, false).unwrap();
        apply(&dir, &mut b);
        assert_eq!(b.position, 320.0);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_broken_file_is_no_place() {
        let dir = folder("broken");
        std::fs::write(dir.join("place.phone-2.json"), "{\"posit").unwrap();
        let mut b = Book { position: 7.0, ..Default::default() };
        apply(&dir, &mut b);
        assert_eq!(b.position, 7.0);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn device_names_are_safe_in_a_file_name() {
        assert!(is_name("phone-0a1b2c"));
        assert!(!is_name("") && !is_name("a/b") && !is_name("a.b"));
    }
}
