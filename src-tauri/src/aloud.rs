//! A book without audio read aloud in a natural voice (docs/aloud.md). Fonema comes with no voice: each is a short recording
//! that is downloaded, picked or made on this PC, and stays on it. The reading becomes the book's audio the way audio added
//! later does (joining.rs): made piece by piece in the one queue, then transcribed for the times of its words and matched.

use crate::align::{self, BookText};
use crate::library::{self, Book};
use crate::media::{self, cmd};
use crate::settings::Settings;
use crate::transcribe::Worker;
use crate::{jobs, parts, reading, setup, Shared, S};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, State};

/// Such a book's source is this and the voice's id.
const SOURCE: &str = "voice:";
/// The versions tested on the owner's PC (docs/aloud.md).
const ENGINE: &[&str] = &["faster-qwen3-tts==0.5.4", "qwen-tts-hf==0.1.1.post1", "transformers==5.15.1", "torch==2.11.0+cu128", "torchaudio==2.11.0+cu128", "numpy==2.5.5", "soundfile==0.14.0", "huggingface-hub==1.33.0"];
const TORCH: &str = "https://download.pytorch.org/whl/cu128";
/// The engine without a model, unpacked, in GB.
const ENGINE_GB: f64 = 5.1;

/// The two sizes of the voice model (measured in docs/aloud.md): the light one copies a voice about as well.
pub const FULL: &str = "full";
pub const LIGHT: &str = "light";

/// Graphics memory in MB a card must have, all in all, for the full model to be picked by itself.
const ROOMY: u64 = 7500;

/// The model to use: the one chosen in the window, else what fits the card. A card that doesn't tell its memory gets the full one.
fn model_for(chosen: &str, memory: u64) -> &'static str {
    match chosen {
        FULL => FULL,
        LIGHT => LIGHT,
        _ if memory == 0 || memory >= ROOMY => FULL,
        _ => LIGHT,
    }
}

fn model_dir(home: &Path, model: &str) -> PathBuf {
    home.join(if model == LIGHT { "model-small" } else { "model" })
}

/// Its size on the disk, in GB.
fn model_gb(model: &str) -> f64 {
    if model == LIGHT { 2.5 } else { 4.5 }
}

/// Free graphics memory a model needs, in MB. With less it doesn't fail, it crawls: beside a game the full one made nothing in
/// 4 min (2026-12-31).
fn needs_mb(model: &str) -> u64 {
    if model == LIGHT { 4000 } else { 6000 }
}
/// Voices whose readers gave them away (CC0), as one small download.
const GIVEN: &str = "https://github.com/Venari-Hunt/fonema/releases/download/voices-1/voices.zip";

pub fn is_voice(b: &Book) -> bool {
    b.source.starts_with(SOURCE)
}

// ---------- voices ----------

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Voice {
    pub id: String,
    pub name: String,
    /// en | pt, empty = not known (yet)
    pub lang: String,
    /// What is said in it, which the engine needs; heard by the transcriber the first time the voice is used.
    pub words: String,
    /// One of the voices given away, not the user's own.
    pub given: bool,
    /// What would make it sound better: noise | loud, or nothing.
    pub note: String,
    pub made: u64,
    /// How it reads: steady | lively, empty = as the engine does by itself.
    pub style: String,
    /// The silences between sentences: short | long, empty = as they are.
    pub pauses: String,
    /// The recording's path, for playing it; never kept.
    #[serde(skip_deserializing)]
    pub path: String,
}

pub fn folder() -> PathBuf {
    setup::root().join("voices")
}

fn known_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then_some(()).ok_or_else(|| GONE.to_string())
}

const GONE: &str = "This voice isn’t on this PC anymore. Pick another one.";

fn load(dir: &Path, id: &str) -> Result<Voice, String> {
    known_id(id)?;
    let own = dir.join(id);
    let v: Voice = std::fs::read_to_string(own.join("voice.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).ok_or(GONE)?;
    let wav = own.join("voice.wav");
    if !wav.exists() {
        return Err(GONE.into());
    }
    Ok(Voice { id: id.into(), path: wav.to_string_lossy().into_owned(), ..v })
}

fn save(dir: &Path, v: &Voice) -> Result<(), String> {
    let kept = Voice { path: String::new(), ..v.clone() };
    library::write_atomic(&dir.join(&v.id).join("voice.json"), &serde_json::to_string_pretty(&kept).map_err(|e| e.to_string())?)
}

/// The user's own first, the newest on top, then the ones given away by name.
fn list(dir: &Path) -> Vec<Voice> {
    let mut all: Vec<Voice> = std::fs::read_dir(dir).map(|d| d.flatten().filter_map(|e| load(dir, &e.file_name().to_string_lossy()).ok()).collect()).unwrap_or_default();
    all.sort_by(|a, b| a.given.cmp(&b.given).then_with(|| if a.given { a.name.cmp(&b.name) } else { b.made.cmp(&a.made) }));
    all
}

#[tauri::command]
pub fn voice_list() -> Vec<Voice> {
    list(&folder())
}

/// A name as it is shown: one line, not too long.
fn tidy(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect()
}

/// Seconds of speech taken from a recording when nobody picked a part of it.
const USUAL: usize = 20;

fn add(dir: &Path, from: &Path, name: &str, part: Option<(f64, f64)>) -> Result<Voice, String> {
    let (sound, note) = match part {
        Some((start, secs)) => clip(&samples(from, start, secs)?, secs.ceil() as usize)?,
        // two minutes: speech may come after an intro
        None => clip(&samples(from, 0.0, 120.0)?, USUAL)?,
    };
    let made = library::now();
    let id = (0..).map(|n| format!("own-{made}-{n}")).find(|id| !dir.join(id).exists()).unwrap();
    std::fs::create_dir_all(dir.join(&id)).map_err(|e| format!("Couldn’t save the voice: {e}"))?;
    let v = Voice { id: id.clone(), name: tidy(name), note: note.into(), made, ..Default::default() };
    let kept = std::fs::write(dir.join(&id).join("voice.wav"), wav(&sound)).map_err(|e| format!("Couldn’t save the voice: {e}")).and_then(|_| save(dir, &v));
    if let Err(e) = kept {
        // made just now, for this voice only
        let _ = std::fs::remove_dir_all(dir.join(&id));
        return Err(e);
    }
    load(dir, &id)
}

/// The part of a recording the user picked (start and length in seconds). The file is left as it is.
#[tauri::command]
pub async fn add_voice(path: String, name: String, part: (f64, f64)) -> Result<Voice, String> {
    tauri::async_runtime::spawn_blocking(move || add(&folder(), Path::new(&path), &name, Some(part))).await.map_err(|e| e.to_string())?
}

/// What the microphone just recorded in the window, as the web view made it (WebM).
#[tauri::command]
pub async fn add_recording(sound: Vec<u8>, name: String) -> Result<Voice, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = std::env::temp_dir().join(format!("fonema-voice-{}.webm", std::process::id()));
        std::fs::write(&file, sound).map_err(|e| format!("Couldn’t save the voice: {e}"))?;
        let v = add(&folder(), &file, &name, None);
        let _ = std::fs::remove_file(&file);
        v
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn rename_voice(id: String, name: String) -> Result<Voice, String> {
    let dir = folder();
    let mut v = load(&dir, &id)?;
    let name = tidy(&name);
    if !name.is_empty() {
        v.name = name;
        save(&dir, &v)?;
    }
    Ok(v)
}

#[tauri::command]
pub fn remove_voice(s: S, id: String) -> Result<Vec<Voice>, String> {
    known_id(&id)?;
    if being_read(&s, &id) {
        return Err("A book is being read in this voice. Stop that first.".into());
    }
    let dir = folder();
    if dir.join(&id).exists() {
        // to the Recycle Bin: a recording can't be downloaded again
        library::recycle(&dir.join(&id)).map_err(|e| format!("Couldn’t remove the voice: {e}"))?;
    }
    Ok(list(&dir))
}

/// One at a time: two clicks must not write the same files.
static GETTING: Mutex<()> = Mutex::new(());

/// The voices given away. One removed by hand comes back with the others.
#[tauri::command]
pub async fn get_voices() -> Result<Vec<Voice>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _one = GETTING.lock().unwrap_or_else(|e| e.into_inner());
        let dir = folder();
        std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn’t save the voice: {e}"))?;
        let zip = dir.join("voices.zip");
        media::download_file(GIVEN, &zip)?;
        let r = unpack(&zip, &dir);
        let _ = std::fs::remove_file(&zip);
        r?;
        Ok(list(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// voices.json lists them; each has its <id>.wav beside it.
fn unpack(zip: &Path, dir: &Path) -> Result<(), String> {
    let bad = "The download was damaged. Try again.";
    let mut a = zip::ZipArchive::new(std::fs::File::open(zip).map_err(|e| e.to_string())?).map_err(|_| bad)?;
    let mut bytes = |name: &str| -> Result<Vec<u8>, String> {
        let mut out = vec![];
        std::io::Read::read_to_end(&mut a.by_name(name).map_err(|_| bad)?, &mut out).map_err(|_| bad)?;
        Ok(out)
    };
    let all: Vec<Voice> = serde_json::from_slice(&bytes("voices.json")?).map_err(|_| bad)?;
    for v in all {
        known_id(&v.id)?;
        let sound = bytes(&format!("{}.wav", v.id))?;
        std::fs::create_dir_all(dir.join(&v.id)).map_err(|e| format!("Couldn’t save the voice: {e}"))?;
        std::fs::write(dir.join(&v.id).join("voice.wav"), sound).map_err(|e| format!("Couldn’t save the voice: {e}"))?;
        save(dir, &Voice { given: true, ..v })?;
    }
    Ok(())
}

// ---------- a recording, made ready ----------

/// What the engine takes: mono, this many samples a second.
const RATE: usize = 24000;
/// Loudness is looked at in steps of 20 ms.
const STEP: usize = RATE / 50;

/// A stretch of any audio or video file as samples.
fn samples(from: &Path, start: f64, secs: f64) -> Result<Vec<f32>, String> {
    let out = media::tool("ffmpeg")
        .args(["-v", "error", "-ss", &format!("{start:.3}"), "-t", &format!("{secs:.3}"), "-i"])
        .arg(from)
        .args(["-vn", "-ac", "1", "-ar", &RATE.to_string(), "-f", "f32le", "-"])
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "FFmpeg is missing. Settings › Setup gets it.".to_string())?;
    if !out.status.success() || out.stdout.len() < 4 {
        return Err("This file has no audio Fonema can read.".into());
    }
    Ok(out.stdout.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

/// How loud each step is, in dB.
fn loudness(x: &[f32], step: usize) -> Vec<f32> {
    x.chunks_exact(step).map(|c| 10.0 * (c.iter().map(|v| v * v).sum::<f32>() / step as f32 + 1e-10).log10()).collect()
}

/// The loudness that `share` of the steps stay under.
fn at(all: &[f32], share: f32) -> f32 {
    let mut v = all.to_vec();
    v.sort_by(f32::total_cmp);
    v.get(((v.len() as f32 - 1.0) * share).max(0.0) as usize).copied().unwrap_or(-100.0)
}

/// The part of a recording a voice is copied from: from its first word on, at most `most` seconds, cut in a pause; and what
/// is wrong with it, if anything ("noise", "loud").
fn clip(x: &[f32], most: usize) -> Result<(Vec<f32>, &'static str), String> {
    let db = loudness(x, STEP);
    let level = at(&db, 0.95);
    if level < -50.0 {
        return Err("This recording is almost silent. Check that the right microphone is on, then try again.".into());
    }
    let said = |d: &f32| *d > level - 25.0;
    let from = db.iter().position(said).unwrap_or(0).saturating_sub(5);
    let secs = |s: usize| s * 50;
    let last = db.iter().rposition(said).unwrap_or(0);
    let to = if last <= from + secs(most) {
        (last + 8).min(db.len())
    } else {
        // the quietest fifth of a second, so that no word is cut
        let quiet = |i: usize| db[i..(i + 10).min(db.len())].iter().sum::<f32>();
        (from + secs(most) / 2..from + secs(most) - 10).min_by(|a, b| quiet(*a).total_cmp(&quiet(*b))).unwrap_or(from + secs(most) - 50) + 5
    };
    let part = &db[from..to];
    if part.iter().filter(|d| said(d)).count() < secs(4) {
        return Err("This recording has less than 4 seconds of speech. About 20 seconds are best.".into());
    }
    let cut = &x[from * STEP..to * STEP];
    let peak = cut.iter().fold(0f32, |m, v| m.max(v.abs()));
    let loud = cut.iter().filter(|v| v.abs() > 0.985).count() * 1000 > cut.len();
    // between words a quiet room is far below the voice; one without any pause has none to look at
    let noise = level - at(part, 0.03) < 28.0;
    Ok((cut.iter().map(|v| v * 0.7 / peak).collect(), if loud { "loud" } else if noise { "noise" } else { "" }))
}

/// What the picker shows of a long recording.
#[derive(Serialize, Debug, Default)]
pub struct Look {
    pub secs: f64,
    /// how loud it is from start to end, 0 to 100
    pub peaks: Vec<u8>,
    /// where the clearest speech is, the best first: start and length in seconds
    pub parts: Vec<(f64, f64)>,
}

/// Bars of the drawing.
const BARS: usize = 240;

/// The clearest stretches of at most `most` seconds: whole phrases between two pauses, a voice far above what is behind it, as
/// loud as the rest of the recording, and little silence. Music or a crowd under the voice leaves no quiet between the words.
/// It can't tell one voice from two: the user listens.
fn clearest(db: &[f32], most: f64) -> Vec<(f64, f64)> {
    let level = at(db, 0.95);
    if level < -50.0 {
        return vec![];
    }
    // phrases: speech with no pause over 0.3 s in it
    let mut phrases: Vec<(usize, usize)> = vec![];
    for (i, _) in db.iter().enumerate().filter(|(_, d)| **d > level - 25.0) {
        match phrases.last_mut() {
            Some(p) if i - p.1 <= 15 => p.1 = i + 1,
            _ => phrases.push((i, i + 1)),
        }
    }
    let long = (most * 50.0) as usize;
    let mut found: Vec<(f32, usize, usize)> = phrases
        .iter()
        .enumerate()
        .filter_map(|(k, &(a, _))| {
            let b = phrases[k..].iter().map(|p| p.1).take_while(|b| b - a <= long).last()?;
            let part = &db[a..b];
            let (loud, floor) = (at(part, 0.9), at(part, 0.05));
            let said = part.iter().filter(|d| **d > level - 25.0).count() as f32 / part.len() as f32;
            let full = part.len() as f32 / long as f32;
            (full >= 0.6).then_some(((loud - floor).min(50.0) - 2.0 * (loud - level).abs() - 60.0 * (0.7 - said).max(0.0) + 10.0 * full, a, b))
        })
        .collect();
    found.sort_by(|x, y| y.0.total_cmp(&x.0));
    // from all over the recording: next to each other they would sound alike
    let apart = (db.len() / 12).max(long);
    let mut kept: Vec<(usize, usize)> = vec![];
    for (_, a, b) in found {
        if kept.len() < 5 && kept.iter().all(|k| k.0.abs_diff(a) >= apart) {
            kept.push((a, b));
        }
    }
    kept.iter().map(|&(a, b)| (a.saturating_sub(5) as f64 / 50.0, (b - a + 13) as f64 / 50.0)).collect()
}

/// Goes up with each look and when the picker closes: the one before it stops reading its file.
static LOOKING: AtomicU64 = AtomicU64::new(0);

/// Hears a whole recording, however long, for the picker; `on` is told how far it is (0 to 1).
#[tauri::command]
pub async fn look_at_sound(path: String, most: f64, on: tauri::ipc::Channel<f64>) -> Result<Look, String> {
    let mine = LOOKING.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || look(Path::new(&path), most, &|p| on.send(p).is_ok() && LOOKING.load(Ordering::SeqCst) == mine)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn stop_looking() {
    LOOKING.fetch_add(1, Ordering::SeqCst);
}

fn look(path: &Path, most: f64, on: &dyn Fn(f64) -> bool) -> Result<Look, String> {
    const RATE: usize = 8000;
    let none = "This file has no audio Fonema can read.";
    let long = media::probe_file(path).map_err(|_| none)?.duration;
    let mut child = media::tool("ffmpeg")
        .args(["-v", "error", "-i"])
        .arg(path)
        .args(["-vn", "-ac", "1", "-ar", &RATE.to_string(), "-f", "f32le", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "FFmpeg is missing. Settings › Setup gets it.".to_string())?;
    let mut out = child.stdout.take().unwrap();
    let mut db: Vec<f32> = vec![];
    // ten seconds of sound at a time, so a day of it takes no memory
    let mut bytes = vec![0u8; RATE * 4 * 10];
    loop {
        let mut n = 0;
        while n < bytes.len() {
            match std::io::Read::read(&mut out, &mut bytes[n..]) {
                Ok(0) | Err(_) => break,
                Ok(k) => n += k,
            }
        }
        let x: Vec<f32> = bytes[..n].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
        db.extend(loudness(&x, RATE / 50));
        if n < bytes.len() {
            break;
        }
        if !on((db.len() as f64 / 50.0 / long.max(1.0)).min(1.0)) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("stopped".into());
        }
    }
    let _ = child.wait();
    if db.is_empty() {
        return Err(none.into());
    }
    let level = at(&db, 0.95);
    let peaks = (0..BARS.min(db.len()))
        .map(|i| {
            let n = BARS.min(db.len());
            let part = &db[i * db.len() / n..((i + 1) * db.len() / n).max(i * db.len() / n + 1)];
            // the average: of two minutes of talk the loudest moment is always the same
            (part.iter().map(|v| ((v - level + 45.0) / 48.0 * 100.0).clamp(0.0, 100.0)).sum::<f32>() / part.len() as f32) as u8
        })
        .collect();
    Ok(Look { secs: db.len() as f64 / 50.0, peaks, parts: clearest(&db, most) })
}

/// A part of a file to listen to, as a WAV: the web view can't play every kind of file.
#[tauri::command]
pub async fn hear_part(path: String, start: f64, secs: f64) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || samples(Path::new(&path), start, secs.min(60.0)).map(|x| tauri::ipc::Response::new(wav(&x)))).await.map_err(|e| e.to_string())?
}

fn wav(x: &[f32]) -> Vec<u8> {
    let (rate, bytes) = (RATE as u32, x.len() as u32 * 2);
    let mut out = Vec::with_capacity(44 + bytes as usize);
    out.extend(b"RIFF");
    out.extend((36 + bytes).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend([1, 0, 1, 0]);
    out.extend(rate.to_le_bytes());
    out.extend((rate * 2).to_le_bytes());
    out.extend([2, 0, 16, 0]);
    out.extend(b"data");
    out.extend(bytes.to_le_bytes());
    x.iter().for_each(|v| out.extend(((v.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()));
    out
}

// ---------- what is said ----------

/// One breath of the text, and the silence after it.
#[derive(Serialize, Debug, PartialEq)]
struct Line {
    text: String,
    pause: f64,
}

/// Letters in one line: longer ones wander off, shorter ones lose the tune of the sentence.
const LINE: usize = 280;
/// Letters in one piece, about a minute of sound: how long a pause, a game or an update waits.
const PIECE: usize = 900;

/// The whole text in pieces, always the same for the same file, so making them can go on after a restart. Notes are not read.
fn pieces(book: &BookText) -> Vec<Vec<Line>> {
    let mut out: Vec<Vec<Line>> = vec![];
    let mut size = 0;
    let mut notes = book.notes.iter().peekable();
    let starts: Vec<usize> = if book.paras.first() == Some(&0) { book.paras.clone() } else { std::iter::once(0).chain(book.paras.iter().copied()).collect() };
    for (k, &from) in starts.iter().enumerate() {
        let to = starts.get(k + 1).copied().unwrap_or(book.words.len());
        let words: Vec<&str> = (from..to)
            .filter(|i| {
                while notes.next_if(|n| n.1 <= *i).is_some() {}
                notes.peek().is_none_or(|n| *i < n.0)
            })
            .map(|i| book.words[i].as_str())
            .collect();
        let lines = breaths(&words);
        if lines.is_empty() {
            continue;
        }
        let chapter = book.marks.iter().any(|m| m.0 == from);
        if chapter {
            if let Some(l) = out.last_mut().and_then(|p| p.last_mut()) {
                l.pause = 1.6;
            }
        }
        for (i, text) in lines.iter().enumerate() {
            if out.is_empty() || chapter && i == 0 || size + text.len() > PIECE {
                out.push(vec![]);
                size = 0;
            }
            size += text.len();
            out.last_mut().unwrap().push(Line { text: text.clone(), pause: if i + 1 < lines.len() { 0.3 } else { 0.7 } });
        }
    }
    out
}

/// A paragraph in lines: as many whole sentences as fit, and one that doesn't is cut at a comma, or else between words.
fn breaths(words: &[&str]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut rest = words;
    while !rest.is_empty() {
        let (mut len, mut end, mut comma, mut stop) = (0, 0, 0, 0);
        for (i, w) in rest.iter().enumerate() {
            len += w.chars().count() + 1;
            if len > LINE && i > 0 {
                break;
            }
            end = i + 1;
            if ends(w) {
                stop = end;
            } else if w.ends_with([',', ';', ':', '—', '–']) {
                comma = end;
            }
        }
        let n = if end == rest.len() { end } else { [stop, comma, end].into_iter().find(|n| *n > 0).unwrap_or(end) };
        let text = rest[..n].join(" ");
        // "* * *" and the like say nothing
        if text.chars().any(char::is_alphanumeric) {
            out.push(text);
        }
        rest = &rest[n..];
    }
    out
}

/// Whether a word ends its sentence; "Mr." and initials don't.
fn ends(w: &str) -> bool {
    const SHORT: [&str; 16] = ["mr", "mrs", "ms", "dr", "st", "sr", "sra", "srta", "dra", "prof", "no", "vs", "etc", "jr", "exmo", "d"];
    let bare = w.trim_end_matches(['"', '\'', '”', '’', '»', ')', ']']);
    if !bare.ends_with(['.', '!', '?', '…']) {
        return false;
    }
    let word = bare.trim_end_matches('.').trim_start_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    !bare.ends_with('.') || bare.ends_with("..") || !(SHORT.contains(&word.as_str()) || word.chars().count() == 1 && word.chars().all(char::is_alphabetic) && !["a", "e", "o", "i", "é"].contains(&word.as_str()))
}

/// The language of a text by its commonest small words: en, pt, or nothing when it is neither.
fn language<'a>(words: impl Iterator<Item = &'a str>) -> &'static str {
    const EN: [&str; 12] = ["the", "and", "of", "to", "was", "that", "with", "his", "he", "is", "you", "it"];
    const PT: [&str; 12] = ["que", "não", "de", "uma", "um", "com", "para", "do", "da", "os", "se", "em"];
    let (mut n, mut en, mut pt) = (0, 0, 0);
    for w in words.take(4000) {
        let w = align::norm(w);
        n += 1;
        en += EN.contains(&w.as_str()) as usize;
        pt += PT.iter().any(|p| align::norm(p) == w) as usize;
    }
    // Spanish shares some with Portuguese ("que", "de", "se"), never this many
    match (en * 100 / n.max(1), pt * 100 / n.max(1)) {
        (e, p) if e >= 10 && e > p => "en",
        (e, p) if p >= 14 && p > e => "pt",
        _ => "",
    }
}

// ---------- the engine ----------

/// Fonema's own folder for it, or the one chosen in Settings.
fn home(chosen: &str) -> PathBuf {
    if chosen.is_empty() { setup::root().join("aloud") } else { PathBuf::from(chosen) }
}

fn python(home: &Path) -> PathBuf {
    home.join("venv").join("Scripts").join("python.exe")
}

/// Written last, so a half-done install never counts as ready. A chosen folder was made by hand and has none.
const DONE: &str = ".fonema-ready";

fn has_engine(chosen: &str) -> bool {
    let home = home(chosen);
    if chosen.is_empty() { home.join(DONE).exists() } else { python(&home).exists() }
}

/// The big file is downloaded last (voice.py), under another name until it is whole.
fn has_model(chosen: &str, model: &str) -> bool {
    model_dir(&home(chosen), model).join("model.safetensors").exists()
}

fn ready(settings: &Settings, memory: u64) -> bool {
    has_engine(&settings.aloud_dir) && has_model(&settings.aloud_dir, model_for(&settings.aloud_model, memory))
}

/// The voice engine's folder in or around a picked one: its `model` or `venv` may have been picked instead of itself.
#[tauri::command]
pub fn engine_folder(path: String) -> Option<String> {
    let p = Path::new(&path);
    [Some(p), p.parent()].into_iter().flatten().find(|d| python(d).exists() && (d.join("model").exists() || d.join("model-small").exists())).map(|d| d.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// empty when the PC has no NVIDIA card
    gpu: String,
    /// its memory in MB, 0 when it doesn't say
    memory: u64,
    /// the engine is here, and which models
    engine: bool,
    models: Vec<&'static str>,
    /// what is chosen in the window, empty = `best`
    model: String,
    /// what fits this card
    best: &'static str,
    /// the book's language, en or pt; empty when it is neither
    lang: &'static str,
}

#[tauri::command]
pub async fn aloud_status(s: State<'_, std::sync::Arc<Shared>>, id: String) -> Result<Status, String> {
    // the lock is let go before books_dir takes it again: in one statement they would wait for each other forever
    let set = s.settings.lock().unwrap().clone();
    let books = s.books_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let words = library::load_words(&books, &id).unwrap_or_default();
        let (dir, memory) = (&set.aloud_dir, media::gpu_memory());
        let models = [FULL, LIGHT].into_iter().filter(|m| has_model(dir, m)).collect();
        Status { gpu: media::gpu_name(), memory, engine: has_engine(dir), models, best: model_for("", memory), model: set.aloud_model.clone(), lang: language(words.iter().map(|w| w.0.as_str())) }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Gets what is missing: the engine (never into a folder the user chose, which has its own), and the model.
fn install(script: &Path, chosen: &str, model: &str, on: &(dyn Fn(f64) + Sync)) -> Result<(), String> {
    let home = &home(chosen);
    std::fs::create_dir_all(home).map_err(|e| e.to_string())?;
    let engine = !has_engine(chosen);
    // half of one that was stopped is there already
    let all = if engine { ENGINE_GB } else { 0.0 } + model_gb(model);
    let had = if engine { 0.0 } else { setup::size(home) as f64 / 1e9 - setup::size(&model_dir(home, model)) as f64 / 1e9 };
    let stop = AtomicBool::new(false);
    std::thread::scope(|sc| {
        sc.spawn(|| {
            while !stop.load(Ordering::SeqCst) {
                on(((setup::size(home) as f64 / 1e9 - had) / all).clamp(0.0, 0.99));
                for _ in 0..20 {
                    if stop.load(Ordering::SeqCst) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        });
        let r = (|| {
            let py = python(home);
            if engine {
                setup::python_env(&home.join("venv"))?;
                let mut args = vec!["--extra-index-url", TORCH, "--index-strategy", "unsafe-best-match"];
                args.extend_from_slice(ENGINE);
                setup::install_into(&py, &args)?;
                std::fs::write(home.join(DONE), "").map_err(|e| e.to_string())?;
            }
            let out = cmd(&py).arg(script).arg("get").arg(model_dir(home, model)).arg(model).output().map_err(|e| e.to_string())?;
            if !out.status.success() {
                let why = String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("").to_string();
                let what = if why.contains("429") { "The site with the voice engine is busy. Try again in an hour; what was downloaded is kept." } else { "The voice engine didn’t download. Check the internet and try again." };
                return Err(format!("{what}\n{why}"));
            }
            Ok(())
        })();
        stop.store(true, Ordering::SeqCst);
        r
    })
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Reply {
    ready: bool,
    error: Option<String>,
}

/// The Python process of voice.py, kept loaded between pieces.
pub struct Speaker {
    model: &'static str,
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Speaker {
    fn start(home: &Path, script: &Path, model: &'static str) -> Result<Speaker, String> {
        let mut child = cmd(python(home))
            .arg("-u")
            .arg(script)
            .arg("run")
            .arg(model_dir(home, model))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "The voice engine didn’t start. Try again.".to_string())?;
        let (stdin, stdout) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
        let mut v = Speaker { model, child, stdin, stdout };
        let r = v.read()?;
        match r.error {
            Some(e) => Err(format!("The voice engine didn’t start. Try again.\n{e}")),
            None if r.ready => Ok(v),
            None => Err("The voice engine didn’t start. Try again.".into()),
        }
    }

    fn read(&mut self) -> Result<Reply, String> {
        let mut line = String::new();
        if self.stdout.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("The voice engine stopped (out of graphics memory?).".into());
        }
        serde_json::from_str(&line).map_err(|e| e.to_string())
    }

    fn say(&mut self, v: &Voice, lang: &str, lines: &[Line], out: &Path) -> Result<(), String> {
        let lang = match lang { "en" => "English", "pt" => "Portuguese", _ => "Auto" };
        let longer = match v.pauses.as_str() { "short" => 0.6, "long" => 1.6, _ => 1.0 };
        let lines: Vec<Line> = lines.iter().map(|l| Line { text: l.text.clone(), pause: l.pause * longer }).collect();
        let warmth = match v.style.as_str() { "steady" => 0.6, "lively" => 1.1, _ => 0.9 };
        let req = serde_json::json!({ "lines": lines, "voice": v.path, "words": v.words, "lang": lang, "warmth": warmth, "out": out });
        writeln!(self.stdin, "{req}").and_then(|_| self.stdin.flush()).map_err(|e| e.to_string())?;
        self.read()?.error.map_or(Ok(()), Err)
    }
}

impl Drop for Speaker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Free graphics memory in MB; None when the card doesn't say.
fn free_mb() -> Option<u64> {
    media::gpu("memory.free")?.parse().ok()
}

fn room_for(model: &str) -> bool {
    // the engine that was just closed gives its memory back a moment later
    for _ in 0..20 {
        if free_mb().is_none_or(|mb| mb >= needs_mb(model)) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    false
}

// ---------- a book ----------

/// How many of a recording's words to keep, and until which second: up to the last sentence that is surely finished. The engine
/// says the end of an unfinished one again in every line it reads. The transcriber puts a period after the last word whether
/// the sentence was over or not, so a last one with a period goes, unless less than 6 seconds would be left. None = keep all.
fn whole(words: &[(String, f64, f64, String)]) -> Option<(usize, f64)> {
    if words.last()?.0.contains(['?', '!']) {
        return None;
    }
    let n = (1..words.len()).rev().find(|&n| ends(words[n - 1].0.trim()))?;
    let end = (words[n - 1].2 + words[n].1) / 2.0;
    (end - words[0].1 >= 6.0).then_some((n, end))
}

/// Starts reading book `id`, which has no audio, in a voice.
#[tauri::command]
pub async fn read_aloud(app: AppHandle, s: State<'_, std::sync::Arc<Shared>>, id: String, voice: String) -> Result<Book, String> {
    let v = load(&folder(), &voice)?;
    let shared = s.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let books = shared.books_dir();
        let t = library::load_book(&books, &id)?;
        if !t.text_only {
            return Err("This book has audio already.".to_string());
        }
        let words = library::load_words(&books, &id)?;
        let language = language(words.iter().map(|w| w.0.as_str()));
        crate::add_to(&app, &shared, crate::NewBook { source: format!("{SOURCE}{}", v.id), joins: id, duration: t.duration, language: language.into(), wait_all: true, ..Default::default() })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A voice with the words said in its recording, which are heard the first time; `busy` is called when that takes a while.
fn known(settings: &Settings, script: &Path, id: &str, busy: &dyn Fn(), worker: &mut Option<Worker>, speaker: &mut Option<Speaker>) -> Result<Voice, String> {
    let voices = folder();
    let mut v = load(&voices, id)?;
    if v.words.is_empty() {
        *speaker = None;
        busy();
        if worker.is_none() {
            *worker = Some(jobs::start_worker(settings, &script.with_file_name("worker.py"))?);
        }
        let cut = std::env::temp_dir().join(format!("fonema-{id}.wav"));
        media::cut_wav(Path::new(&v.path), 0.0, 60.0, &cut)?;
        let heard = worker.as_mut().unwrap().run(&cut, None, false);
        let _ = std::fs::remove_file(&cut);
        let heard = heard.inspect_err(|_| *worker = None)?;
        if heard.words.len() < 4 {
            return Err("No speech could be heard in this voice’s recording. Pick another one.".into());
        }
        let mut words = &heard.words[..];
        if let Some((n, end)) = whole(words) {
            let sound = samples(Path::new(&v.path), 0.0, 60.0)?;
            let kept = &sound[..((end * RATE as f64) as usize).min(sound.len())];
            std::fs::write(&v.path, wav(kept)).map_err(|e| format!("Couldn’t save the voice: {e}"))?;
            words = &words[..n];
        }
        v.words = words.iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" ");
        v.lang = language(words.iter().map(|w| w.0.as_str())).into();
        // renamed meanwhile, the new name stays
        let name = load(&voices, &v.id)?.name;
        save(&voices, &Voice { name, ..v.clone() })?;
    }
    Ok(v)
}

/// The voice engine with the model asked for, and the transcriber closed: they don't fit on one card together. None while
/// something else fills the card.
fn loaded<'a>(settings: &Settings, script: &Path, busy: &dyn Fn(), worker: &mut Option<Worker>, speaker: &'a mut Option<Speaker>) -> Result<Option<&'a mut Speaker>, String> {
    let model = model_for(&settings.aloud_model, media::gpu_memory());
    if speaker.as_ref().is_none_or(|x| x.model != model) {
        (*worker, *speaker) = (None, None);
        busy();
        if !room_for(model) {
            return Ok(None);
        }
        *speaker = Some(Speaker::start(&home(&settings.aloud_dir), script, model)?);
    }
    Ok(speaker.as_mut())
}

/// A few lines of a book in a voice, to hear before hours are spent on all of it (`try_voice`).
pub struct Sample {
    book: String,
    voice: String,
    style: String,
    pauses: String,
    reply: std::sync::mpsc::Sender<Result<Vec<u8>, String>>,
}

impl Sample {
    /// Done by the queue's thread, which owns the engines, between two pieces of whatever it is at.
    pub fn make(self, app: &AppHandle, s: &Shared, settings: &Settings, script: &Path, worker: &mut Option<Worker>, speaker: &mut Option<Speaker>) {
        let r = (|| {
            let script = script.with_file_name("voice.py");
            while !get_ready(app, s, "", settings, &script, worker, speaker)? {}
            let v = Voice { style: self.style.clone(), pauses: self.pauses.clone(), ..known(settings, &script, &self.voice, &|| (), worker, speaker)? };
            let books = s.books_dir();
            let b = library::load_book(&books, &self.book)?;
            let text = reading::text_of(&library::book_dir(&books, &b.id).join(&b.text_file))?;
            let lines = some(pieces(&text)).ok_or("No text was found in this file.")?;
            let lang = language(library::load_words(&books, &b.id)?.iter().map(|w| w.0.as_str()));
            let out = std::env::temp_dir().join(format!("fonema-sample-{}.wav", std::process::id()));
            let busy = "The graphics card is busy. Close games and other heavy apps, or pick the light model, then try again.";
            let r = loaded(settings, &script, &|| (), worker, speaker)?.ok_or(busy)?.say(&v, lang, &lines, &out);
            let sound = r.inspect_err(|_| *speaker = None).and_then(|_| std::fs::read(&out).map_err(|e| e.to_string()));
            let _ = std::fs::remove_file(&out);
            sound
        })();
        let _ = self.reply.send(r);
    }
}

/// Gets the engine and the model if they are not here. True when nothing was missing.
fn get_ready(app: &AppHandle, s: &Shared, book: &str, settings: &Settings, script: &Path, worker: &mut Option<Worker>, speaker: &mut Option<Speaker>) -> Result<bool, String> {
    let memory = media::gpu_memory();
    if ready(settings, memory) {
        return Ok(true);
    }
    if !settings.aloud_dir.is_empty() && !has_engine(&settings.aloud_dir) {
        return Err("The voice engine isn’t in the folder chosen in Settings. Choose it again, or use Fonema’s own.".into());
    }
    (*worker, *speaker) = (None, None);
    let on = |p: f64| jobs::set_now(app, s, jobs::Now { book: book.into(), phase: "voice".into(), note: format!("{}", (p * 100.0) as u32) });
    install(script, &settings.aloud_dir, model_for(&settings.aloud_model, memory), &on).map(|_| false)
}

/// Two or three lines from inside the book: its first pages are titles and thanks.
fn some(mut all: Vec<Vec<Line>>) -> Option<Vec<Line>> {
    if all.is_empty() {
        return None;
    }
    let piece = all.swap_remove(all.len() / 3);
    let mut letters = 0;
    Some(piece.into_iter().take_while(|l| { let more = letters < 200; letters += l.text.len(); more }).collect())
}

/// One sample at a time; asking again while one is made waits for its turn.
#[tauri::command]
pub async fn try_voice(s: State<'_, std::sync::Arc<Shared>>, id: String, voice: String, style: String, pauses: String) -> Result<tauri::ipc::Response, String> {
    load(&folder(), &voice)?;
    let (reply, answer) = std::sync::mpsc::channel();
    // one that was asked before and not begun is let go: its window is gone
    *s.sample.lock().unwrap() = Some(Sample { book: id, voice, style, pauses, reply });
    let sound = tauri::async_runtime::spawn_blocking(move || answer.recv()).await.map_err(|e| e.to_string())?;
    sound.map_err(|_| "Another sample was asked for.".to_string())?.map(tauri::ipc::Response::new)
}

/// How a voice reads: its delivery (steady | "" | lively) and its pauses (short | "" | long).
#[tauri::command]
pub fn tune_voice(s: S, id: String, style: String, pauses: String) -> Result<Voice, String> {
    let dir = folder();
    let mut v = load(&dir, &id)?;
    if (&v.style, &v.pauses) != (&style, &pauses) {
        if being_read(&s, &id) {
            return Err("A book is being read in this voice, so how it reads can’t change now.".into());
        }
        (v.style, v.pauses) = (style, pauses);
        save(&dir, &v)?;
    }
    Ok(v)
}

/// Whether a book is being made in this voice now, or waits for it.
fn being_read(s: &Shared, id: &str) -> bool {
    let source = format!("{SOURCE}{id}");
    library::list_books(&s.books_dir()).iter().any(|b| b.source == source && !b.joins.is_empty() && b.status == "downloading")
}

/// One step of a reading: the engine, the voice's own words, one piece, or all of them put together. True once the audio is
/// whole. The two engines never share the graphics card: each closes before the other starts.
pub fn step(app: &AppHandle, s: &Shared, b: &Book, settings: &Settings, script: &Path, worker: &mut Option<Worker>, speaker: &mut Option<Speaker>) -> Result<bool, String> {
    let script = script.with_file_name("voice.py");
    let say = |phase: &str, note: String| jobs::set_now(app, s, jobs::Now { book: b.id.clone(), phase: phase.into(), note });
    if !get_ready(app, s, &b.id, settings, &script, worker, speaker)? {
        return Ok(false);
    }
    let v = known(settings, &script, b.source.trim_start_matches(SOURCE), &|| say("loading", String::new()), worker, speaker)?;
    let dir = library::book_dir(&s.books_dir(), &b.id);
    let all = pieces(&reading::text_of(&dir.join(&b.text_file))?);
    if all.is_empty() {
        return Err("No text was found in this file.".into());
    }
    let Some(i) = parts::missing(&dir, all.len()) else {
        *speaker = None;
        let (audio, _) = parts::join(&dir, all.len())?;
        let long = media::probe_file(&dir.join(&audio))?.duration;
        jobs::update_book(app, s, &b.id, |x| {
            (x.audio, x.duration, x.progress, x.status) = (audio, long, 1.0, "transcribing".into());
        })?;
        parts::clean(&dir);
        return Ok(true);
    };
    let Some(voice) = loaded(settings, &script, &|| say("loading", String::new()), worker, speaker)? else {
        // a book takes hours: another heavy app must not end it. The queue comes back here until there is room
        say("card", String::new());
        std::thread::sleep(Duration::from_secs(5));
        return Ok(false);
    };
    say("reading", String::new());
    let made = std::env::temp_dir().join(format!("fonema-{}-aloud.wav", b.id));
    let r = voice.say(&v, &b.language, &all[i], &made).inspect_err(|_| *speaker = None).and_then(|_| parts::put(&dir, i, &made));
    let _ = std::fs::remove_file(&made);
    r?;
    let size = |p: &[Vec<Line>]| p.iter().flatten().map(|l| l.text.len()).sum::<usize>() as f64;
    let done = size(&all[..=i]) / size(&all);
    jobs::update_book(app, s, &b.id, |x| x.progress = done)?;
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(paras: &[&str]) -> BookText {
        let mut b = BookText::default();
        for p in paras {
            b.paras.push(b.words.len());
            b.words.extend(p.split(' ').map(String::from));
        }
        b
    }

    fn said(b: &BookText) -> Vec<String> {
        pieces(b).into_iter().flatten().map(|l| l.text).collect()
    }

    #[test]
    fn every_word_is_said_once_and_in_order() {
        let long = "One two, three four; five six seven eight nine ten. ".repeat(40);
        let none = "word ".repeat(200);
        let b = book(&[long.trim(), "* * *", none.trim(), "The end."]);
        let lines = said(&b);
        let want: Vec<&str> = b.words.iter().map(String::as_str).filter(|w| *w != "*").collect();
        assert_eq!(lines.join(" "), want.join(" "));
        assert!(lines.iter().all(|l| l.chars().count() <= LINE), "{lines:?}");
        assert!(pieces(&b).iter().all(|p| p.iter().map(|l| l.text.len()).sum::<usize>() <= PIECE));
        // whole sentences, as long as they fit
        assert!(lines[0].ends_with("ten."));
    }

    #[test]
    fn a_chapter_starts_a_piece_after_a_longer_pause() {
        let mut b = book(&["Chapter 1", "It began.", "Chapter 2", "It went on."]);
        b.marks = vec![(0, "1".into()), (4, "2".into())];
        let p = pieces(&b);
        assert_eq!(p.iter().map(Vec::len).collect::<Vec<_>>(), [2, 2]);
        assert_eq!(p[0].iter().map(|l| l.pause).collect::<Vec<_>>(), [0.7, 1.6]);
    }

    #[test]
    fn notes_are_not_read() {
        let mut b = book(&["Call me Ishmael.", "1 Not his name.", "Some years ago"]);
        b.notes = vec![(3, 7)];
        assert_eq!(said(&b), ["Call me Ishmael.", "Some years ago"]);
        assert!(pieces(&BookText::default()).is_empty());
    }

    #[test]
    fn titles_and_initials_end_no_sentence() {
        for w in ["Mr.", "Dr.", "(Sr.", "J.", "word", "a,"] {
            assert!(!ends(w), "{w}");
        }
        for w in ["end.", "end.”", "What?", "so…", "wait...", "it!)", "é."] {
            assert!(ends(w), "{w}");
        }
    }

    #[test]
    fn tells_the_language() {
        let of = |t: &str| language(t.split(' '));
        assert_eq!(of("To Sherlock Holmes she is always the woman and he was sure of it that day with the rest"), "en");
        assert_eq!(of("Uma noite destas, vindo da cidade para o Engenho Novo, encontrei no trem um rapaz que eu não conheço de vista"), "pt");
        assert_eq!(of("Der alte Mann sah auf das Meer hinaus und schwieg"), "");
        assert_eq!(of(""), "");
    }

    /// Words of `on` seconds with pauses of `off` between them, for `secs`, over a hiss.
    fn speech(secs: f32, on: f32, off: f32, hiss: f32) -> Vec<f32> {
        (0..(secs * RATE as f32) as usize)
            .map(|i| {
                let t = i as f32 / RATE as f32;
                let tone = if t % (on + off) < on { (t * 1400.0).sin() * 0.4 } else { 0.0 };
                tone + hiss * if i % 2 == 0 { 1.0 } else { -1.0 }
            })
            .collect()
    }

    #[test]
    fn a_recording_is_cut_in_a_pause_and_made_even() {
        let mut x = vec![0.0; RATE * 3];
        x.extend(speech(40.0, 0.8, 0.4, 0.0002));
        let (cut, note) = clip(&x, 15).unwrap();
        let secs = cut.len() as f32 / RATE as f32;
        assert!((7.5..=15.2).contains(&secs), "{secs}");
        assert!((15.0..=30.2).contains(&(clip(&x, 30).unwrap().0.len() as f32 / RATE as f32)));
        assert_eq!(note, "");
        assert!((cut.iter().fold(0f32, |m, v| m.max(v.abs())) - 0.7).abs() < 0.01);
        // it starts with the first word and ends in silence
        assert!(cut[..RATE / 5].iter().any(|v| v.abs() > 0.1) && cut[cut.len() - STEP..].iter().all(|v| v.abs() < 0.05));
        // one that is short enough is taken whole
        let (all, _) = clip(&speech(10.0, 0.8, 0.4, 0.0002), 15).unwrap();
        assert!((all.len() as f32 / RATE as f32 - 10.0).abs() < 0.5);
    }

    #[test]
    fn a_voice_ends_with_a_finished_sentence() {
        let heard = |t: &str, each: f64| t.split(' ').enumerate().map(|(i, w)| (w.to_string(), i as f64 * each, (i as f64 + 0.8) * each, String::new())).collect::<Vec<_>>();
        let (n, end) = whole(&heard("The fog rolled in. Shall we go down and see? The old lighthouse.", 1.0)).unwrap();
        assert_eq!(n, 10);
        assert!((end - 9.9).abs() < 1e-6);
        // the texts to read end with a question, which shows how the voice goes up
        assert_eq!(whole(&heard("The fog rolled in over the old harbor. Shall we go down and see?", 1.0)), None);
        // too little would be left, or there is one sentence only
        assert_eq!(whole(&heard("The fog rolled in. Shall we go down and see the old", 1.0)), None);
        assert_eq!(whole(&heard("The old lighthouse keeper poured a cup of tea.", 1.0)), None);
        assert_eq!(whole(&[]), None);
    }

    #[test]
    fn a_recording_that_is_no_use_says_why() {
        assert!(clip(&vec![0.0001; RATE * 10], 15).unwrap_err().contains("almost silent"));
        assert!(clip(&[], 15).unwrap_err().contains("almost silent"));
        assert!(clip(&speech(3.0, 0.8, 0.4, 0.0), 15).unwrap_err().contains("less than 4 seconds"));
        assert_eq!(clip(&speech(12.0, 0.8, 0.4, 0.03), 15).unwrap().1, "noise");
        let shout: Vec<f32> = speech(12.0, 0.8, 0.4, 0.0).iter().map(|v| (v * 5.0).clamp(-1.0, 1.0)).collect();
        assert_eq!(clip(&shout, 15).unwrap().1, "loud");
    }

    #[test]
    fn the_clearest_part_of_a_long_recording_is_found() {
        // two minutes over a loud hiss, one clean, one nearly silent, then two over the hiss again
        let mut x = speech(120.0, 0.8, 0.4, 0.05);
        x.extend(speech(60.0, 0.8, 0.4, 0.0002));
        x.extend(vec![0.0; RATE * 60]);
        x.extend(speech(120.0, 0.8, 0.4, 0.05));
        let parts = clearest(&loudness(&x, STEP), 15.0);
        assert!((119.0..166.0).contains(&parts[0].0), "{parts:?}");
        assert!(parts.iter().all(|p| (9.0..=15.3).contains(&p.1)), "{parts:?}");
        assert!(clearest(&loudness(&vec![0.0; RATE * 60], STEP), 15.0).is_empty());
        // shorter than asked for: it is all there is
        assert!(clearest(&loudness(&speech(5.0, 0.8, 0.4, 0.0002), STEP), 15.0).is_empty());
    }

    /// FONEMA_SOUND=<a long recording> cargo test real_look -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_look() {
        let from = std::time::Instant::now();
        let l = look(Path::new(&std::env::var("FONEMA_SOUND").unwrap()), 15.0, &|_| true).unwrap();
        println!("{:.0} s heard in {:?}: {:?} {:?}", l.secs, from.elapsed(), l.parts, l.peaks);
    }

    #[test]
    fn the_model_fits_the_card_unless_one_was_chosen() {
        assert_eq!([8188, 12000, 6144, 0].map(|mb| model_for("", mb)), [FULL, FULL, LIGHT, FULL]);
        assert_eq!((model_for("light", 24000), model_for("full", 6144)), (LIGHT, FULL));
    }

    #[test]
    fn the_engine_is_found_from_the_folders_in_it() {
        let dir = std::env::temp_dir().join(format!("fonema-engine-{}", std::process::id()));
        let path = |p: &Path| p.to_string_lossy().into_owned();
        std::fs::create_dir_all(dir.join("model")).unwrap();
        assert_eq!(engine_folder(path(&dir)), None);
        std::fs::create_dir_all(python(&dir).parent().unwrap()).unwrap();
        std::fs::write(python(&dir), "").unwrap();
        assert_eq!([dir.clone(), dir.join("model"), dir.join("venv")].map(|d| engine_folder(path(&d))), [Some(path(&dir)), Some(path(&dir)), Some(path(&dir))]);
        assert!(has_engine(&path(&dir)) && !has_model(&path(&dir), FULL));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_sample_is_a_few_lines_from_inside_the_book() {
        let line = |t: &str| Line { text: t.into(), pause: 0.3 };
        let long = "x".repeat(150);
        let got = some(vec![vec![line("Title")], vec![line(&long), line(&long), line(&long)], vec![line("End")]]).unwrap();
        assert_eq!(got.iter().map(|l| l.text.len()).collect::<Vec<_>>(), [150, 150]);
        assert!(some(vec![]).is_none());
    }

    #[test]
    fn voices_are_kept_and_listed() {
        let dir = std::env::temp_dir().join(format!("fonema-voices-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let put = |v: Voice| {
            std::fs::create_dir_all(dir.join(&v.id)).unwrap();
            std::fs::write(dir.join(&v.id).join("voice.wav"), wav(&[0.0; 10])).unwrap();
            save(&dir, &v).unwrap();
        };
        put(Voice { id: "en_US-kathleen".into(), name: "Kathleen".into(), given: true, ..Default::default() });
        put(Voice { id: "own-1-0".into(), name: "Old".into(), made: 1, ..Default::default() });
        put(Voice { id: "own-2-0".into(), name: "New".into(), made: 2, ..Default::default() });
        std::fs::create_dir_all(dir.join("half")).unwrap();
        assert_eq!(list(&dir).iter().map(|v| v.name.as_str()).collect::<Vec<_>>(), ["New", "Old", "Kathleen"]);
        assert!(!std::fs::read_to_string(dir.join("own-1-0").join("voice.json")).unwrap().contains("fonema-voices"));
        for bad in ["..", "", "a/b", "a\\b", "gone"] {
            assert!(load(&dir, bad).is_err(), "{bad}");
        }
        std::fs::remove_dir_all(dir).ok();
    }

    /// The voice engine as a new PC gets it, then one line read with it. About 8 GB; run by hand with the setup check (docs/setup.md):
    /// FONEMA_FRESH_DIR=<empty folder> FONEMA_VOICE=<a voice's folder> cargo test fresh_aloud -- --ignored --nocapture
    #[test]
    #[ignore]
    fn fresh_aloud() {
        let root = PathBuf::from(std::env::var_os("FONEMA_FRESH_DIR").unwrap());
        std::env::set_var("FONEMA_NO_PATH", "1");
        setup::init(root.clone());
        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("worker").join("voice.py");
        let from = std::time::Instant::now();
        let model = if std::env::var_os("FONEMA_LIGHT").is_some() { LIGHT } else { FULL };
        install(&script, "", model, &|p| eprint!("{:.0}% ", p * 100.0)).unwrap();
        eprintln!("installed in {:?}, {:.1} GB", from.elapsed(), setup::size(&home("")) as f64 / 1e9);
        assert!(has_engine("") && has_model("", model));
        let own = PathBuf::from(std::env::var_os("FONEMA_VOICE").unwrap());
        let v = load(own.parent().unwrap(), &own.file_name().unwrap().to_string_lossy()).unwrap();
        let out = root.join("line.wav");
        Speaker::start(&home(""), &script, model).unwrap().say(&v, "en", &[Line { text: "The old keeper watched the fog roll over the harbor.".into(), pause: 0.2 }], &out).unwrap();
        assert!(std::fs::metadata(&out).unwrap().len() > 48000);
    }

    /// The voices the app downloads are there and can be used: cargo test -- --ignored voices_release
    #[test]
    #[ignore = "needs the internet"]
    fn voices_release() {
        let dir = std::env::temp_dir().join(format!("fonema-given-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let zip = dir.join("voices.zip");
        media::download_file(GIVEN, &zip).unwrap();
        unpack(&zip, &dir).unwrap();
        let all = list(&dir);
        assert!(all.len() >= 6 && all.iter().all(|v| v.given && !v.words.is_empty() && !v.lang.is_empty()), "{all:?}");
        std::fs::remove_dir_all(dir).ok();
    }
}
