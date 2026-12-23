use crate::library::Chapter;
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// A command that never flashes a console window over the app.
pub fn cmd(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000);
    c
}

/// Fonema's own tools folder (app local data): yt-dlp, FFmpeg and uv land here (setup.rs).
static TOOLS: OnceLock<PathBuf> = OnceLock::new();
const YTDLP_URL: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
/// The UI knows it by its start (src/shared/errors.ts).
pub const NO_CURL: &str = "Windows’ curl is missing, so Fonema can’t download what it needs.";
const OFFLINE: &str = "This PC is offline. Connect to the internet and try again.";
const YTDLP_MISSING: &str = "yt-dlp is missing. Get it with one click: Get yt-dlp here or in Settings › Setup.";

pub fn set_tools_dir(dir: PathBuf) {
    let _ = TOOLS.set(dir);
}

fn own(name: &str) -> Option<PathBuf> {
    TOOLS.get().map(|d| d.join(format!("{name}.exe"))).filter(|p| p.exists())
}

/// Fonema's own copy when it has one (the one it can update), else the PC's.
/// FONEMA_NO_PATH hides the PC's copies, as on a new PC (docs/setup.md).
pub fn tool(name: &str) -> Command {
    match own(name) {
        Some(p) => cmd(p),
        None if std::env::var_os("FONEMA_NO_PATH").is_some() => cmd(TOOLS.get().map(|d| d.join(format!("{name}.exe"))).unwrap_or_default()),
        None => cmd(name),
    }
}

/// True when the tool runs here, from Fonema's folder or the PC's PATH.
pub fn has_tool(name: &str, arg: &str) -> bool {
    tool(name).arg(arg).output().map(|o| o.status.success()).unwrap_or(false)
}

/// yt-dlp, told where Fonema's own FFmpeg is (it merges and fixes some downloads with it).
fn ytdlp() -> Command {
    let mut c = tool("yt-dlp");
    if let Some(f) = own("ffmpeg") {
        c.arg("--ffmpeg-location").arg(f);
    }
    c
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    /// empty when the tool is missing
    pub version: String,
    /// Fonema's own copy, not one installed on the PC
    pub own: bool,
}

pub fn ytdlp_status() -> Tool {
    let version = ytdlp()
        .arg("--version")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    Tool { version, own: own("yt-dlp").is_some() }
}

/// Downloads the latest official yt-dlp.exe into the tools folder; also how it updates.
pub fn get_ytdlp() -> Result<Tool, String> {
    // one download at a time: setup at start and a first link can ask together
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let dir = TOOLS.get().ok_or("Fonema has no tools folder")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let part = dir.join("yt-dlp.exe.part");
    download_file(YTDLP_URL, &part)?;
    std::fs::rename(&part, dir.join("yt-dlp.exe"))
        .map_err(|_| "yt-dlp is busy getting a book. Try again when it’s done.".to_string())?;
    let t = ytdlp_status();
    if t.version.is_empty() {
        return Err("yt-dlp downloaded but doesn’t run. Try again.".into());
    }
    Ok(t)
}

/// Windows' own curl.exe (Windows 10 and 11 ship it), so no HTTP library is needed; without the user's .curlrc.
pub fn curl() -> Command {
    let own = std::env::var_os("SystemRoot").map(|r| Path::new(&r).join("System32\\curl.exe")).filter(|p| p.exists());
    let mut c = cmd(own.unwrap_or_else(|| "curl.exe".into()));
    c.arg("-q");
    c
}

/// One file from the internet.
pub fn download_file(url: &str, to: &Path) -> Result<(), String> {
    let out = curl()
        .args(["-L", "-f", "-sS", "--retry", "3", "-o"])
        .arg(to)
        .arg(url)
        .output()
        .map_err(|_| NO_CURL.to_string())?;
    if !out.status.success() {
        let _ = std::fs::remove_file(to);
        let why = String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("").trim().to_string();
        return Err(format!("The download didn’t finish. Check the internet and try again.\n{why}").trim().to_string());
    }
    Ok(())
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub title: String,
    pub author: String,
    pub site: String,
    pub duration: f64,
    pub chapters: Vec<Chapter>,
}

fn chapters_from(v: &serde_json::Value, start_key: &str, title_key: &str) -> Vec<Chapter> {
    v.as_array()
        .map(|a| {
            a.iter()
                .map(|c| Chapter {
                    title: c[title_key].as_str().or_else(|| c["tags"][title_key].as_str()).unwrap_or("").trim().to_string(),
                    start: c[start_key]
                        .as_f64()
                        .or_else(|| c[start_key].as_str().and_then(|s| s.parse().ok()))
                        .unwrap_or(0.0),
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Whether this PC reaches the internet, asked only after something failed. GitHub, because Fonema already goes there.
pub fn online() -> bool {
    use std::net::{TcpStream, ToSocketAddrs};
    ("github.com", 443)
        .to_socket_addrs()
        .map(|a| a.take(2).any(|x| TcpStream::connect_timeout(&x, std::time::Duration::from_secs(3)).is_ok()))
        .unwrap_or(false)
}

/// Nothing came back: the site, or this PC's connection. `raw` goes on the second line, for the detail.
pub fn no_answer_words(raw: &str) -> String {
    if online() { format!("The site didn’t answer. Check the link, then try again.\n{raw}").trim().to_string() } else { OFFLINE.into() }
}

/// yt-dlp never got an answer (its texts, 2026-12-23), as opposed to a site that said no.
fn no_answer(low: &str) -> bool {
    ["failed to resolve", "getaddrinfo", "failed to establish a new connection", "unable to connect", "network is unreachable",
     "timed out", "connection reset", "connection aborted", "remote end closed"].iter().any(|x| low.contains(x))
}

/// The last ERROR line yt-dlp printed, in words a person can act on; a text no rule knows goes on a second line, which
/// the UI keeps as a detail.
pub fn ytdlp_error(stderr: &str, online: fn() -> bool) -> String {
    let line = stderr
        .lines()
        .rev()
        .find(|l| l.starts_with("ERROR"))
        .unwrap_or("The link could not be read")
        .trim_start_matches("ERROR:")
        .trim();
    let low = line.to_lowercase();
    if no_answer(&low) {
        if online() {
            "The site didn’t answer. Check the link, then try again.".into()
        } else {
            OFFLINE.into()
        }
    } else if low.contains("http error 404") || low.contains("http error 410") {
        "There is nothing at this link. Check it, or try another one.".into()
    } else if low.contains("http error 429") {
        "The site says this PC asked too many times. Wait a few minutes, then try again.".into()
    } else if low.contains("http error 5") {
        "The site is having trouble right now. Try again in a few minutes.".into()
    } else if low.contains("private video") {
        "This video is private. Try another link, or download the audio yourself and pick it as a file.".into()
    } else if low.contains("unsupported url") {
        "This site isn’t supported. Download the audio yourself and pick it as a file.".into()
    } else if low.contains("requested format") {
        "YouTube offered no audio Fonema can take. Update yt-dlp in Settings › Setup, or download the audio yourself and pick it as a file.".into()
    } else if low.contains("unavailable") || low.contains("not available") {
        "This video isn’t available. Try another link, or download the audio yourself and pick it as a file.".into()
    } else if low.contains("not a bot") {
        "YouTube wants a signed-in account from this PC. In Settings › Sources, let Fonema use your browser’s YouTube login, or pick the audio as a file.".into()
    } else if low.contains("sign in") || (low.contains("age") && low.contains("confirm")) {
        "This video needs a signed-in account. Download the audio yourself and pick it as a file.".into()
    } else {
        let raw: String = line.chars().take(300).collect();
        format!("Fonema couldn’t get the audio from this link. Try again, update yt-dlp in Settings › Setup, or download the audio yourself and pick it as a file.\n{raw}")
    }
}

fn cookie_args(cookies: &str) -> Vec<String> {
    if cookies.is_empty() {
        vec![]
    } else {
        vec!["--cookies-from-browser".into(), cookies.into()]
    }
}

/// The browser login goes only to links that ask for one: a signed-in YouTube request is
/// offered fewer formats and fails with "Requested format is not available" on videos that
/// download fine signed out (2026-12-21, yt-dlp 2026.10.26).
fn wants_login(stderr: &str) -> bool {
    let low = stderr.to_lowercase();
    low.contains("not a bot") || low.contains("sign in") || (low.contains("age") && low.contains("confirm"))
}

pub fn probe_link(url: &str, cookies: &str) -> Result<Found, String> {
    if is_audio_file_link(url) {
        // a plain audio file: its own tags say it all, yt-dlp would only add a slow round trip
        // file hosts drop a request now and then: one more try before giving up
        let mut f = probe_file(Path::new(url)).or_else(|_| probe_file(Path::new(url))).map_err(|_| if online() { "This link isn’t an audio file Fonema can read. Check it, or download the audio yourself and pick it as a file.".to_string() } else { OFFLINE.to_string() })?;
        let stem = url.rsplit('/').next().unwrap_or("").rsplit_once('.').map(|(s, _)| s).unwrap_or("");
        if f.title.is_empty() {
            f.title = stem.replace("%20", " ").replace('_', " ");
        }
        f.site = url.split('/').nth(2).unwrap_or("").trim_start_matches("www.").to_string();
        return Ok(f);
    }
    let probe = |login: &str| {
        ytdlp()
            .args(["-J", "--no-playlist", "--no-warnings", url])
            .args(cookie_args(login))
            .output()
            .map_err(|_| YTDLP_MISSING.to_string())
    };
    let mut out = match probe("") {
        Ok(o) => o,
        // first link on a PC without yt-dlp: get it, then go on
        Err(_) => {
            get_ytdlp().map_err(|e| format!("yt-dlp is missing and Fonema couldn’t get it. {e}"))?;
            probe("")?
        }
    };
    if !out.status.success() && !cookies.is_empty() && wants_login(&String::from_utf8_lossy(&out.stderr)) {
        out = probe(cookies)?;
    }
    if !out.status.success() {
        return Err(ytdlp_error(&String::from_utf8_lossy(&out.stderr), online));
    }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    let mut f = Found {
        title: s("title"),
        author: [s("channel"), s("uploader")].into_iter().find(|x| !x.is_empty()).unwrap_or_default(),
        site: s("extractor_key").replace("Youtube", "YouTube"),
        duration: v["duration"].as_f64().unwrap_or(0.0),
        chapters: chapters_from(&v["chapters"], "start_time", "title"),
    };
    // plain file links (archive.org, podcasts): yt-dlp knows only the file name, the file's own tags know more
    if f.duration <= 0.0 || f.site == "Generic" {
        if let Ok(tags) = probe_file(Path::new(url)) {
            if !tags.title.is_empty() && tags.title != Path::new(url).file_stem().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default() {
                f.title = tags.title;
            }
            if f.author.is_empty() {
                f.author = tags.author;
            }
            f.duration = tags.duration;
            if f.chapters.len() < 2 {
                f.chapters = tags.chapters;
            }
        }
        if f.site == "Generic" {
            f.site = url.split('/').nth(2).unwrap_or("").trim_start_matches("www.").to_string();
        }
    }
    Ok(f)
}

/// A link straight to an audio file (an archive.org or podcast MP3), not a page.
pub fn is_audio_file_link(url: &str) -> bool {
    audio_ext(url).is_some()
}

/// The audio type a link ends in.
pub fn audio_ext(url: &str) -> Option<&'static str> {
    let path = url.split(['?', '#']).next().unwrap_or("").to_lowercase();
    ["mp3", "m4a", "m4b", "aac", "ogg", "opus", "flac", "wav"].into_iter().find(|e| path.ends_with(&format!(".{e}")))
}

/// Downloads the best audio to `dir/audio.<ext>`; returns the file name.
pub fn download(url: &str, dir: &Path, cookies: &str, on_progress: &mut dyn FnMut(f64)) -> Result<String, String> {
    if is_audio_file_link(url) {
        return crate::direct::download(url, dir, on_progress);
    }
    match fetch(url, dir, "", on_progress) {
        Err(stderr) if !cookies.is_empty() && wants_login(&stderr) => fetch(url, dir, cookies, on_progress),
        r => r,
    }
    .map_err(|stderr| ytdlp_error(&stderr, online))?;
    std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .find(|n| n.starts_with("audio.") && !n.ends_with(".part") && !n.ends_with(".ytdl"))
        .ok_or_else(|| "The download finished but no audio file was saved.".into())
}

/// One yt-dlp run; the error is yt-dlp's own stderr.
fn fetch(url: &str, dir: &Path, cookies: &str, on_progress: &mut dyn FnMut(f64)) -> Result<(), String> {
    let mut child = ytdlp()
        .args([
            "-f",
            "bestaudio[ext=m4a]/bestaudio",
            "--no-playlist",
            "--newline",
            "--no-warnings",
            "--progress-template",
            "download:P %(progress._percent_str)s",
            "-o",
            "audio.%(ext)s",
            url,
        ])
        .args(cookie_args(cookies))
        .current_dir(dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| YTDLP_MISSING.to_string())?;
    let stdout = child.stdout.take().unwrap();
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        if let Some(p) = line.strip_prefix("P ") {
            if let Ok(x) = p.trim().trim_end_matches('%').parse::<f64>() {
                on_progress(x / 100.0);
            }
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).into_owned())
    }
}

/// Duration, chapters and tags of a local file (M4B chapters included).
pub fn probe_file(path: &Path) -> Result<Found, String> {
    let out = tool("ffprobe")
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_chapters"])
        .arg(path)
        .output()
        .map_err(|_| "FFmpeg is missing. Settings › Setup gets it.".to_string())?;
    if !out.status.success() {
        return Err("This file has no audio Fonema can read.".into());
    }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let tags = &v["format"]["tags"];
    let tag = |k: &str| {
        tags.as_object()
            .and_then(|o| o.iter().find(|(key, _)| key.eq_ignore_ascii_case(k)))
            .and_then(|(_, v)| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let chapters = chapters_from(&v["chapters"], "start_time", "title");
    let title = tag("title");
    Ok(Found {
        title: if title.is_empty() { stem } else { title },
        author: [tag("artist"), tag("album_artist"), tag("author")].into_iter().find(|x| !x.is_empty()).unwrap_or_default(),
        site: "Local file".into(),
        duration: v["format"]["duration"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0),
        chapters,
    })
}

/// Cuts [start, start+len) to a 16 kHz mono WAV for the worker.
pub fn cut_wav(audio: &Path, start: f64, len: f64, out: &Path) -> Result<(), String> {
    let st = tool("ffmpeg")
        .args(["-v", "error", "-y", "-ss", &format!("{start:.3}"), "-t", &format!("{len:.3}"), "-i"])
        .arg(audio)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"])
        .arg(out)
        .status()
        .map_err(|_| "FFmpeg is missing. Settings › Setup gets it.".to_string())?;
    if st.success() {
        Ok(())
    } else {
        Err("FFmpeg could not read this audio.".into())
    }
}

pub fn gpu_name() -> String {
    cmd("nvidia-smi")
        .args(["--query-gpu=name", "--format=csv,noheader"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.lines().next().map(|l| l.trim().replace("NVIDIA ", "")))
        .filter(|s| !s.is_empty())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ytdlp_errors_read_like_the_mock() {
        let up: fn() -> bool = || true;
        let e = ytdlp_error("WARNING: x\nERROR: [youtube] abc: Private video. Sign in if you've been granted access", up);
        assert!(e.starts_with("This video is private."));
        assert_eq!(ytdlp_error("ERROR: Unsupported URL: https://x.y", up), "This site isn’t supported. Download the audio yourself and pick it as a file.");
        assert!(ytdlp_error("ERROR: [youtube] abc: Requested format is not available. Use --list-formats", up).starts_with("YouTube offered no audio"));
        assert!(ytdlp_error("ERROR: [generic] x: Unable to download webpage: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)", up).starts_with("There is nothing"));
        let (text, raw) = ("Fonema couldn’t get the audio", "[x] y: Something new");
        let odd = ytdlp_error(&format!("ERROR: {raw}"), up);
        assert!(odd.starts_with(text) && odd.ends_with(&format!("\n{raw}")));
    }

    #[test]
    fn offline_is_told_from_a_dead_site() {
        let dns = "ERROR: [generic] x: Unable to download webpage: HTTPSConnection(host='nope.invalid', port=443): Failed to resolve 'nope.invalid' ([Errno 11001] getaddrinfo failed)";
        assert_eq!(ytdlp_error(dns, || false), OFFLINE);
        assert!(ytdlp_error(dns, || true).starts_with("The site didn’t answer"));
        assert!(ytdlp_error("ERROR: Got error: Read timed out. Giving up after 10 retries", || false) == OFFLINE);
        // the site answered: no network check, whatever the connection is like now
        assert!(ytdlp_error("ERROR: [x] y: HTTP Error 503: Service Unavailable", || panic!("asked")).starts_with("The site is having trouble"));
    }

    #[test]
    #[ignore = "needs the internet and yt-dlp"]
    fn a_dead_site_is_not_offline() {
        assert!(online());
        assert!(probe_link("https://nope.invalid/x", "").unwrap_err().starts_with("The site didn’t answer"));
        assert!(probe_link("https://nope.invalid/x.mp3", "").unwrap_err().starts_with("This link isn’t an audio file"));
    }

    #[test]
    fn login_only_when_asked() {
        assert!(wants_login("ERROR: [youtube] abc: Sign in to confirm you’re not a bot"));
        assert!(wants_login("ERROR: [youtube] abc: Sign in to confirm your age"));
        assert!(!wants_login("ERROR: [youtube] abc: Requested format is not available"));
        assert!(!wants_login("ERROR: [youtube] abc: Video unavailable"));
    }

    #[test]
    fn audio_file_links() {
        assert!(is_audio_file_link("https://archive.org/download/x/holmes_01_64kb.mp3"));
        assert!(is_audio_file_link("https://feeds.example.com/ep12.M4A?token=1"));
        assert!(!is_audio_file_link("https://youtu.be/abc"));
        assert!(!is_audio_file_link("https://example.com/mp3"));
    }

    #[test]
    fn chapters_parse_numbers_and_strings() {
        let v = serde_json::json!([{"title": " One ", "start_time": 0.0}, {"title": "Two", "start_time": "12.5"}, {"tags": {"title": "Three"}, "start_time": "20"}]);
        let c = chapters_from(&v, "start_time", "title");
        assert_eq!(c[0].title, "One");
        assert_eq!(c[2].title, "Three");
        assert_eq!(c[1].start, 12.5);
    }
}
