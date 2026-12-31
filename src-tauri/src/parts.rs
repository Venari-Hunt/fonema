//! A book in one audio file per chapter (a LibriVox feed, or files of the owner's): its parts come one by one, and end as one file with a
//! chapter each, so the rest of Fonema sees a book like any other. Each part becomes the same kind of audio (AAC, bare
//! frames) as it arrives; such files join end to end without another encoding, and counting their frames says to the sample
//! where each part starts.
use crate::links::{self, Opts, OFFLINE};
use crate::media::{probe, probe_file, tool};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Part {
    pub title: String,
    /// its address, or its path on this PC
    pub url: String,
    /// the audio's type, from the feed
    pub ext: String,
    /// seconds the feed says, 0 = not told
    pub duration: f64,
}

/// One rate for all: a frame is always 1,024 samples of it.
const RATE: u32 = 44100;
const FRAME: f64 = 1024.0 / RATE as f64;
const NO_FFMPEG: &str = "FFmpeg is missing. Settings › Setup gets it.";

fn folder(dir: &Path) -> PathBuf {
    dir.join("parts")
}

fn file(dir: &Path, i: usize) -> PathBuf {
    folder(dir).join(format!("{:04}.aac", i + 1))
}

/// The first part that isn't here yet; what an earlier start got is kept.
pub fn missing(dir: &Path, n: usize) -> Option<usize> {
    (0..n).find(|&i| !file(dir, i).exists())
}

/// How much of the book is here when part `i` is at `p` (0 to 1).
pub fn progress(parts: &[Part], i: usize, p: f64) -> f64 {
    let told = parts.iter().all(|x| x.duration > 0.0);
    let long = |x: &Part| if told { x.duration } else { 1.0 };
    let all: f64 = parts.iter().map(long).sum();
    (parts[..i].iter().map(long).sum::<f64>() + long(&parts[i]) * p) / all
}

/// Downloads part `i`, going on from what an earlier try left, and makes it ready to join.
pub fn get(dir: &Path, parts: &[Part], i: usize, on_progress: &mut dyn FnMut(f64)) -> Result<(), String> {
    let which = |e: String| if e.starts_with(OFFLINE) || e == NO_FFMPEG { e } else { format!("Part {} of {}: {e}", i + 1, parts.len()) };
    let own = folder(dir).join(format!("{:04}", i + 1));
    if !parts[i].url.starts_with("http://") && !parts[i].url.starts_with("https://") {
        fs::create_dir_all(folder(dir)).map_err(|e| format!("Couldn’t save the audio: {e}"))?;
        on_progress(progress(parts, i, 0.0));
        let from = Path::new(&parts[i].url);
        // looked at first: "try again to get it anew" is for downloads
        let made = probe(from).and_then(|_| own_sound(Path::new(&parts[0].url))).and_then(|s| even(from, &file(dir, i), s));
        return made.map_err(which);
    }
    fs::create_dir_all(&own).map_err(|e| format!("Couldn’t save the audio: {e}"))?;
    let opts = Opts { ext: parts[i].ext.clone(), ..Default::default() };
    let name = links::download(&parts[i].url, &own, &opts, &mut |p| on_progress(progress(parts, i, p))).map_err(which)?;
    let made = even(&own.join(name), &file(dir, i), MONO);
    // a broken download is of no use to the next try either
    let _ = fs::remove_dir_all(&own);
    made.map_err(which)
}

/// Channels and kbps. Mono: LibriVox asks its readers for it, and what is transcribed is mono too.
type Sound = (u8, u16);
const MONO: Sound = (1, 64);

/// Files of the owner's keep what they sound like; the first one says it for all, as the parts must be alike to join.
fn own_sound(first: &Path) -> Result<Sound, String> {
    Ok(if probe(first)?.channels() > 1 { (2, 128) } else { (1, 96) })
}

/// Any audio as bare AAC frames, all alike.
fn even(from: &Path, to: &Path, (channels, kbps): Sound) -> Result<(), String> {
    let made = ["-ac", &channels.to_string(), "-ar", &RATE.to_string(), "-c:a", "aac", "-aac_coder", "fast", "-b:a", &format!("{kbps}k")].map(String::from);
    frames_of(from, to, &made)
}

/// `how`: what FFmpeg makes of the sound.
fn frames_of(from: &Path, to: &Path, how: &[String]) -> Result<(), String> {
    let half = to.with_extension("aac.part");
    let out = tool("ffmpeg")
        .args(["-v", "error", "-y", "-i"])
        .arg(from)
        // "fast" takes half the time of the default coder: 300 times playing speed (2026-12-25)
        .args(["-map", "0:a:0"])
        .args(how)
        .args(["-f", "adts"])
        .arg(&half)
        .stdin(Stdio::null())
        .output()
        .map_err(|_| NO_FFMPEG.to_string())?;
    let whole = out.status.success() && fs::read(&half).ok().and_then(|b| frames(&b)).is_some_and(|n| n > 0);
    if !whole {
        let _ = fs::remove_file(&half);
        return Err(format!("the audio can’t be read. Try again to get it anew.\n{}", String::from_utf8_lossy(&out.stderr).trim()).trim().to_string());
    }
    fs::rename(&half, to).map_err(|e| format!("Couldn’t save the audio: {e}"))
}

/// Keeps a sound made here as part `i` (aloud.rs).
pub fn put(dir: &Path, i: usize, made: &Path) -> Result<(), String> {
    fs::create_dir_all(folder(dir)).map_err(|e| format!("Couldn’t save the audio: {e}"))?;
    even(made, &file(dir, i), MONO)
}

/// Two files as one in `dir`, `then` after `first`: its name, and the second `then` starts at. Sound that is AAC already is
/// copied as it is, so a book that grows part by part is not made anew each time.
pub fn after(dir: &Path, first: &Path, then: &Path) -> Result<(String, f64), String> {
    clean(dir);
    fs::create_dir_all(folder(dir)).map_err(|e| format!("Couldn’t save the audio: {e}"))?;
    let sound = own_sound(first)?;
    for (i, from) in [first, then].into_iter().enumerate() {
        let (p, to) = (probe(from)?, file(dir, i));
        let same = p.is_aac(RATE) && p.channels() == sound.0 as u64;
        if !same || frames_of(from, &to, &["-c:a".into(), "copy".into()]).is_err() {
            even(from, &to, sound)?;
        }
    }
    let (name, starts) = join(dir, 2)?;
    clean(dir);
    Ok((name, starts[1]))
}

/// How many frames an ADTS file has; None when it isn't frames from its first byte to its last.
fn frames(b: &[u8]) -> Option<u64> {
    let (mut at, mut n) = (0, 0);
    while at < b.len() {
        let h = b.get(at..at + 7)?;
        let len = (h[3] as usize & 3) << 11 | (h[4] as usize) << 3 | (h[5] as usize) >> 5;
        if h[0] != 0xFF || h[1] & 0xF0 != 0xF0 || len < 7 {
            return None;
        }
        at += len;
        n += 1;
    }
    (at == b.len()).then_some(n)
}

/// All parts as `dir/audio.m4a`: the file's name, and the second each part starts at. The parts stay until `clean`.
pub fn join(dir: &Path, n: usize) -> Result<(String, Vec<f64>), String> {
    let disk = |e: io::Error| format!("Couldn’t save the audio: {e}");
    let (mut starts, mut count) = (vec![], 0);
    for i in 0..n {
        starts.push(count as f64 * FRAME);
        let part = file(dir, i);
        match fs::read(&part).ok().and_then(|b| frames(&b)) {
            Some(f) => count += f,
            None => {
                let _ = fs::remove_file(&part);
                return Err(format!("Part {} of {n} is damaged. Try again to get it anew.", i + 1));
            }
        }
    }
    let made = folder(dir).join("whole.m4a");
    let mut child = tool("ffmpeg")
        .args(["-v", "error", "-y", "-f", "aac", "-i", "pipe:0", "-c", "copy", "-f", "mp4"])
        .arg(&made)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| NO_FFMPEG.to_string())?;
    let mut to = child.stdin.take().unwrap();
    let fed = (0..n).try_for_each(|i| io::copy(&mut File::open(file(dir, i))?, &mut to).map(|_| ()));
    drop(to);
    let ok = child.wait().map_err(disk)?.success();
    let long = if ok && fed.is_ok() { probe_file(&made)?.duration } else { 0.0 };
    // the chapters are counted, so the file must be as long as the count
    if (long - count as f64 * FRAME).abs() > 0.5 {
        let _ = fs::remove_file(&made);
        return Err("Fonema couldn’t put the parts together. Check that the disk has free space, then try again.".into());
    }
    let name = "audio.m4a";
    fs::rename(&made, dir.join(name)).map_err(disk)?;
    Ok((name.into(), starts))
}

pub fn clean(dir: &Path) {
    let _ = fs::remove_dir_all(folder(dir));
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Folder {
            let d = std::env::temp_dir().join(format!("fonema-parts-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&d);
            fs::create_dir_all(folder(&d)).unwrap();
            Folder(d)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn frame(len: usize) -> Vec<u8> {
        let mut f = vec![0; len];
        f[..7].copy_from_slice(&[0xFF, 0xF1, 0x50, 0x40 | (len >> 11) as u8, (len >> 3) as u8, ((len & 7) << 5) as u8 | 0x1F, 0xFC]);
        f
    }

    #[test]
    fn counts_frames_and_refuses_a_cut_file() {
        let two = [frame(200), frame(3000)].concat();
        assert_eq!(frames(&two), Some(2));
        assert_eq!(frames(&two[..two.len() - 1]), None);
        assert_eq!(frames(&two[1..]), None);
        assert_eq!(frames(&[0xFF, 0xF1, 0, 0, 0, 0, 0]), None);
        assert_eq!(frames(b""), Some(0));
    }

    #[test]
    fn goes_on_with_the_first_part_missing() {
        let d = Folder::new("missing");
        assert_eq!(missing(&d.0, 3), Some(0));
        fs::write(file(&d.0, 0), "x").unwrap();
        fs::write(file(&d.0, 2), "x").unwrap();
        assert_eq!(missing(&d.0, 3), Some(1));
        fs::write(file(&d.0, 1), "x").unwrap();
        assert_eq!(missing(&d.0, 3), None);
        clean(&d.0);
        assert!(!folder(&d.0).exists());
    }

    #[test]
    fn a_long_part_counts_for_more() {
        let p = |duration| Part { duration, ..Default::default() };
        assert_eq!(progress(&[p(10.0), p(30.0)], 1, 0.5), 0.625);
        assert_eq!(progress(&[p(10.0), p(0.0)], 1, 0.5), 0.75);
    }

    #[test]
    fn a_damaged_part_is_dropped_so_try_again_gets_it() {
        let d = Folder::new("damaged");
        fs::write(file(&d.0, 0), frame(200)).unwrap();
        fs::write(file(&d.0, 1), "not audio").unwrap();
        assert!(join(&d.0, 2).unwrap_err().starts_with("Part 2 of 2 is damaged"));
        assert_eq!(missing(&d.0, 2), Some(1));
    }

    /// Tones of other kinds, rates and channels: what joins is one file, and each part starts where its tone does.
    #[test]
    #[ignore = "needs FFmpeg"]
    fn joins_unlike_files() {
        let d = Folder::new("join");
        let kinds = [("mp3", "22050", "1", 3.0), ("ogg", "48000", "2", 5.0), ("m4a", "44100", "1", 2.0)];
        for (i, (ext, rate, channels, secs)) in kinds.iter().enumerate() {
            let from = d.0.join(format!("in{i}.{ext}"));
            // half a second of silence, then a tone: where a part starts can be heard
            let tone = format!("sine=frequency=440:sample_rate={rate}:duration={},adelay=500:all=1", secs - 0.5);
            assert!(tool("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", &tone, "-ac", channels]).arg(&from).status().unwrap().success());
            even(&from, &file(&d.0, i), MONO).unwrap();
        }
        let (name, starts) = join(&d.0, 3).unwrap();
        let out = tool("ffmpeg").args(["-i"]).arg(d.0.join(&name)).args(["-af", "silencedetect=noise=-40dB:d=0.3", "-f", "null", "-"]).output().unwrap();
        let said = String::from_utf8_lossy(&out.stderr).into_owned();
        let ends: Vec<f64> = said.lines().filter_map(|l| l.split("silence_end: ").nth(1)?.split(' ').next()?.parse().ok()).collect();
        eprintln!("starts {starts:?}, tones {ends:?}");
        assert_eq!(ends.len(), 3);
        for (s, e) in starts.iter().zip(&ends) {
            assert!((e - s - 0.5).abs() < 0.08, "{starts:?} {ends:?}");
        }
        fs::write(d.0.join("bad.mp3"), "not audio at all").unwrap();
        assert!(even(&d.0.join("bad.mp3"), &file(&d.0, 9), MONO).unwrap_err().starts_with("the audio can’t be read"));
        assert!(!file(&d.0, 9).exists());
    }

    /// A part goes after a book's sound, also when that was put together before; sound that is AAC already is not made anew.
    #[test]
    #[ignore = "needs FFmpeg"]
    fn goes_on_after_a_book() {
        let d = Folder::new("after");
        let tone = |name: &str, secs: f64, more: &[&str]| {
            let to = d.0.join(name);
            let tone = format!("sine=frequency=440:duration={},adelay=500:all=1", secs - 0.5);
            assert!(tool("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", &tone]).args(more).arg(&to).status().unwrap().success());
            to
        };
        let (one, two, three) = (tone("one.opus", 4.0, &["-ar", "48000"]), tone("two.m4a", 3.0, &["-ar", "44100"]), tone("three.mp3", 2.0, &["-ac", "2"]));
        let (a, b) = (d.0.join("a"), d.0.join("b"));
        let (name, at) = after(&a, &one, &two).unwrap();
        let (whole, last) = after(&b, &a.join(name), &three).unwrap();
        let out = tool("ffmpeg").args(["-i"]).arg(b.join(&whole)).args(["-af", "silencedetect=noise=-40dB:d=0.3", "-f", "null", "-"]).output().unwrap();
        let said = String::from_utf8_lossy(&out.stderr).into_owned();
        let ends: Vec<f64> = said.lines().filter_map(|l| l.split("silence_end: ").nth(1)?.split(' ').next()?.parse().ok()).collect();
        eprintln!("starts 0 {at} {last}, tones {ends:?}");
        assert_eq!(ends.len(), 3);
        for (s, e) in [0.0, at, last].iter().zip(&ends) {
            assert!((e - s - 0.5).abs() < 0.08, "{at} {last} {ends:?}");
        }
        assert!(!folder(&a).exists() && one.exists() && two.exists());
    }

    /// Files on this PC are parts like any other, are left as they are, and two channels stay two.
    #[test]
    #[ignore = "needs FFmpeg"]
    fn joins_own_files() {
        let d = Folder::new("own");
        let parts: Vec<Part> = [("one.mp3", 2.0), ("two.ogg", 3.0)]
            .map(|(name, secs)| {
                let from = d.0.join(name);
                let tone = format!("sine=frequency=440:duration={secs}");
                assert!(tool("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", &tone, "-ac", "2"]).arg(&from).status().unwrap().success());
                Part { title: name.into(), url: from.to_string_lossy().into_owned(), duration: secs, ..Default::default() }
            })
            .into();
        while let Some(i) = missing(&d.0, 2) {
            get(&d.0, &parts, i, &mut |_| {}).unwrap();
        }
        let (name, starts) = join(&d.0, 2).unwrap();
        assert!(starts[0] == 0.0 && (starts[1] - 2.0).abs() < 0.1, "{starts:?}");
        assert_eq!(probe(&d.0.join(name)).unwrap().channels(), 2);
        assert!(d.0.join("one.mp3").exists() && d.0.join("two.ogg").exists());
        let gone = [parts[0].clone(), Part { url: d.0.join("gone.mp3").to_string_lossy().into_owned(), ..Default::default() }];
        assert!(get(&d.0, &gone, 1, &mut |_| {}).unwrap_err().ends_with("no audio Fonema can read."));
    }

    /// A whole book from LibriVox, parts through the join. FONEMA_FEED picks another one.
    #[test]
    #[ignore = "needs the internet and FFmpeg"]
    fn a_real_book() {
        let feed = std::env::var("FONEMA_FEED").unwrap_or("https://librivox.org/rss/14001".into());
        let s = crate::feed::show(&feed).unwrap().unwrap();
        let parts: Vec<Part> = s.episodes.iter().map(|e| Part { title: e.title.clone(), url: e.url.clone(), ext: e.ext.clone(), duration: e.duration }).collect();
        let d = Folder::new("real");
        let mut last = 0.0;
        let t = std::time::Instant::now();
        while let Some(i) = missing(&d.0, parts.len()) {
            get(&d.0, &parts, i, &mut |p| {
                assert!(p >= last - 1e-9 && p <= 1.0 + 1e-9);
                last = p;
            })
            .unwrap();
        }
        let got = t.elapsed();
        let (name, starts) = join(&d.0, parts.len()).unwrap();
        let told: f64 = parts.iter().map(|p| p.duration).sum();
        let long = probe_file(&d.0.join(&name)).unwrap().duration;
        eprintln!("{}: {} parts, {long:.1} s (feed says {told}), downloads {got:?}, all {:?}\n{starts:?}", s.title, parts.len(), t.elapsed());
        assert!((long - told).abs() < 2.0 * parts.len() as f64);
        if let Ok(keep) = std::env::var("FONEMA_KEEP") {
            fs::copy(d.0.join(&name), keep).unwrap();
        }
    }
}
