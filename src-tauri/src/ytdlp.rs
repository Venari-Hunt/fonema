//! Pages of YouTube and other sites, through yt-dlp: the part of link handling that is to become a plugin.
use crate::links::{host, online, refused, Opts, Source, OFFLINE};
use crate::media::{self, chapters_from, download_file, probe_file, tool, Found};
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};

const YTDLP_URL: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
const YTDLP_MISSING: &str = "yt-dlp is missing. Get it with one click: Get yt-dlp here or in Settings › Setup.";

pub struct YtDlp;

impl Source for YtDlp {
    /// Last in line: whatever nobody else took. yt-dlp itself says when it doesn't know a site.
    fn can(&self, _url: &str) -> bool {
        true
    }

    fn probe(&self, url: &str, opts: &Opts) -> Result<Found, String> {
        let cookies = &opts.cookies;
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
                f.site = host(url);
            }
        }
        Ok(f)
    }

    fn download(&self, url: &str, dir: &Path, opts: &Opts, on_progress: &mut dyn FnMut(f64)) -> Result<String, String> {
        let cookies = &opts.cookies;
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
}

/// yt-dlp, told where Fonema's own FFmpeg is (it merges and fixes some downloads with it).
fn ytdlp() -> Command {
    let mut c = tool("yt-dlp");
    if let Some(f) = media::own("ffmpeg") {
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
    Tool { version, own: media::own("yt-dlp").is_some() }
}

/// Downloads the latest official yt-dlp.exe into the tools folder; also how it updates.
pub fn get_ytdlp() -> Result<Tool, String> {
    // one download at a time: setup at start and a first link can ask together
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let dir = media::tools_dir().ok_or("Fonema has no tools folder")?;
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

/// yt-dlp never got an answer (its texts, 2026-12-23), as opposed to a site that said no.
fn no_answer(low: &str) -> bool {
    ["failed to resolve", "getaddrinfo", "failed to establish a new connection", "unable to connect", "network is unreachable",
     "timed out", "connection reset", "connection aborted", "remote end closed"].iter().any(|x| low.contains(x))
}

/// The last ERROR line yt-dlp printed, in words a person can act on; a text no rule knows goes on a second line, which
/// the UI keeps as a detail.
fn ytdlp_error(stderr: &str, online: fn() -> bool) -> String {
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
    } else if let Some(words) = low.split("http error ").nth(1).and_then(|r| r.get(..3)).and_then(|c| c.parse().ok()).and_then(refused) {
        words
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
        assert!(crate::links::probe("https://nope.invalid/x", &Opts::default()).unwrap_err().starts_with("The site didn’t answer"));
        assert!(crate::links::probe("https://nope.invalid/x.mp3", &Opts::default()).unwrap_err().starts_with("This link isn’t an audio file"));
    }

    #[test]
    fn login_only_when_asked() {
        assert!(wants_login("ERROR: [youtube] abc: Sign in to confirm you’re not a bot"));
        assert!(wants_login("ERROR: [youtube] abc: Sign in to confirm your age"));
        assert!(!wants_login("ERROR: [youtube] abc: Requested format is not available"));
        assert!(!wants_login("ERROR: [youtube] abc: Video unavailable"));
    }
}
