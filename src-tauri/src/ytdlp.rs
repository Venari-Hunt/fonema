//! Pages of YouTube and other sites, through yt-dlp: the part of link handling that is to become a plugin.
use crate::links::{host, online, refused, Opts, Source, OFFLINE};
use crate::media::{self, chapters_from, download_file, probe_file, tool, Found};
use crate::{log, setup};
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const YTDLP_URL: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
const YTDLP_MISSING: &str = "yt-dlp is missing. Get it with one click: Get yt-dlp here or in Settings › Setup.";

pub struct YtDlp;

impl Source for YtDlp {
    /// Last in line: whatever nobody else took. yt-dlp itself says when it doesn't know a site.
    fn can(&self, _url: &str) -> bool {
        true
    }

    fn probe(&self, url: &str, opts: &Opts) -> Result<Found, String> {
        let json = attempt(&opts.cookies, refresh, |login| {
            let out = ytdlp()
                .args(["-J", "--no-playlist", "--no-warnings", url])
                .args(cookie_args(login))
                .output()
                .map_err(|_| YTDLP_MISSING.to_string())?;
            if out.status.success() { Ok(out.stdout) } else { Err(String::from_utf8_lossy(&out.stderr).into_owned()) }
        })?;
        let v: serde_json::Value = serde_json::from_slice(&json).map_err(|e| e.to_string())?;
        let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
        let mut f = Found {
            title: s("title"),
            author: [s("channel"), s("uploader")].into_iter().find(|x| !x.is_empty()).unwrap_or_default(),
            site: s("extractor_key").replace("Youtube", "YouTube"),
            duration: v["duration"].as_f64().unwrap_or(0.0),
            chapters: chapters_from(&v["chapters"], "start_time", "title"),
            show: None,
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
        attempt(&opts.cookies, refresh, |login| fetch(url, dir, login, on_progress))?;
        std::fs::read_dir(dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .find(|n| n.starts_with("audio.") && !n.ends_with(".part") && !n.ends_with(".ytdl"))
            .ok_or_else(|| "The download finished but no audio file was saved.".into())
    }
}

/// One call to yt-dlp (its error is yt-dlp's own stderr), again with the browser's login when the site asks for one, and
/// again after `refresh` when it failed the way an old copy does.
fn attempt<T>(cookies: &str, refresh: fn(Instant) -> bool, mut run: impl FnMut(&str) -> Result<T, String>) -> Result<T, String> {
    let began = Instant::now();
    let mut once = || match run("") {
        Err(e) if !cookies.is_empty() && wants_login(&e) => run(cookies),
        r => r,
    };
    match once() {
        // first link on a PC without yt-dlp: get it, then go on
        Err(e) if e == YTDLP_MISSING => {
            get_ytdlp().map_err(|e| format!("yt-dlp is missing and Fonema couldn’t get it. {e}"))?;
            once()
        }
        Err(e) if stale(&e) && refresh(began) => once(),
        r => r,
    }
    .map_err(|e| {
        if e == YTDLP_MISSING {
            return e;
        }
        log::line(&format!("yt-dlp {}: {}", ytdlp_status().version, error_line(&e)));
        ytdlp_error(&e, online)
    })
}

/// Errors that a newer yt-dlp, or the JavaScript runtime it needs, usually cures. YouTube changed its player in November
/// 2026 and every copy older than 2026.11.23 then said "Requested format is not available" (a reader's report, 2026-12-24).
fn stale(stderr: &str) -> bool {
    let low = stderr.to_lowercase();
    ["requested format", "no video formats found", "only images are available", "page needs to be reloaded", "challenge solving failed",
     "unable to extract", "failed to extract", "please report this issue", "http error 403"].iter().any(|x| low.contains(x))
}

/// Gets the newest yt-dlp, at most every 6 hours; true when there is a newer copy than the one that failed at `began`.
fn refresh(began: Instant) -> bool {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(t) = *last {
        if t > began || t.elapsed() < Duration::from_secs(6 * 3600) {
            return t > began;
        }
    }
    match get_ytdlp() {
        Ok(t) => {
            log::line(&format!("yt-dlp: a link failed, now {}", t.version));
            *last = Some(Instant::now());
            true
        }
        Err(e) => {
            log::line(&format!("yt-dlp: a link failed and the update too: {e}"));
            false
        }
    }
}

/// yt-dlp, told where Fonema's own FFmpeg is (it merges and fixes some downloads with it) and its own Deno (YouTube hides
/// the audio's address behind JavaScript). Fonema has its own Deno only beside its own yt-dlp: old ones don't know the option.
fn ytdlp() -> Command {
    let mut c = tool("yt-dlp");
    if let Some(f) = media::own("ffmpeg") {
        c.arg("--ffmpeg-location").arg(f);
    }
    if let Some(d) = media::own("deno") {
        let mut at = std::ffi::OsString::from("deno:");
        at.push(d);
        c.arg("--js-runtimes").arg(at);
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

/// Downloads the latest official yt-dlp.exe into the tools folder, and Deno when the PC has none; also how it updates.
pub fn get_ytdlp() -> Result<Tool, String> {
    // one download at a time: setup at start and a first link can ask together
    static ONE: Mutex<()> = Mutex::new(());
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
    if !setup::has_deno() {
        setup::get_deno()?;
    }
    Ok(t)
}

/// yt-dlp never got an answer (its texts, 2026-12-23), as opposed to a site that said no.
fn no_answer(low: &str) -> bool {
    ["failed to resolve", "getaddrinfo", "failed to establish a new connection", "unable to connect", "network is unreachable",
     "timed out", "connection reset", "connection aborted", "remote end closed"].iter().any(|x| low.contains(x))
}

/// The last ERROR line yt-dlp printed.
fn error_line(stderr: &str) -> &str {
    stderr
        .lines()
        .rev()
        .find(|l| l.starts_with("ERROR"))
        .unwrap_or("The link could not be read")
        .trim_start_matches("ERROR:")
        .trim()
}

/// yt-dlp's error in words a person can act on; a text no rule knows goes on a second line, which the UI keeps as a detail.
fn ytdlp_error(stderr: &str, online: fn() -> bool) -> String {
    let line = error_line(stderr);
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
        "YouTube gave no audio for this video, even with a fresh yt-dlp. Try again later, or download the audio yourself and pick it as a file.".into()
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
        assert!(ytdlp_error("ERROR: [youtube] abc: Requested format is not available. Use --list-formats", up).starts_with("YouTube gave no audio"));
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

    const NO_FORMAT: &str = "ERROR: [youtube] abc: Requested format is not available. Use --list-formats";

    #[test]
    fn an_old_copy_is_renewed_once_and_the_link_tried_again() {
        let mut calls = 0;
        let r = attempt("", |_| true, |_| { calls += 1; if calls == 1 { Err(NO_FORMAT.into()) } else { Ok(calls) } });
        assert_eq!(r, Ok(2));
        let mut calls = 0;
        let r: Result<(), _> = attempt("", |_| true, |_| { calls += 1; Err(NO_FORMAT.into()) });
        assert!(r.unwrap_err().starts_with("YouTube gave no audio"));
        assert_eq!(calls, 2);
    }

    #[test]
    fn a_link_that_is_simply_wrong_renews_nothing() {
        let r: Result<(), _> = attempt("", |_| panic!("renewed"), |_| Err("ERROR: Unsupported URL: https://x.y".into()));
        assert!(r.unwrap_err().starts_with("This site isn’t supported"));
    }

    #[test]
    fn the_login_is_tried_before_a_new_copy_and_after_it() {
        let mut seen = vec![];
        let r = attempt("firefox", |_| true, |login| {
            seen.push(login.to_string());
            match seen.len() { 1 | 3 => Err("ERROR: [youtube] abc: Sign in to confirm you’re not a bot".into()), 2 => Err(NO_FORMAT.into()), _ => Ok(()) }
        });
        assert_eq!(r, Ok(()));
        assert_eq!(seen, ["", "firefox", "", "firefox"]);
    }

    /// The report of 2026-12-24: a yt-dlp from before 2026.11.23 (its path in FONEMA_OLD_YTDLP), held to the player YouTube
    /// gives a signed-in request, on a PC without Deno. It must end with a new copy, Deno, and the book's title.
    #[test]
    #[ignore = "needs the internet and an old yt-dlp"]
    fn an_old_ytdlp_repairs_itself() {
        let dir = std::env::temp_dir().join(format!("fonema-old-ytdlp-{}", std::process::id()));
        let tools = dir.join("tools");
        std::fs::create_dir_all(&tools).unwrap();
        std::fs::copy(std::env::var_os("FONEMA_OLD_YTDLP").expect("FONEMA_OLD_YTDLP"), tools.join("yt-dlp.exe")).unwrap();
        std::fs::write(tools.join("yt-dlp.conf"), "--extractor-args youtube:player_client=tv_downgraded\n").unwrap();
        std::env::set_var("FONEMA_NO_PATH", "1");
        setup::init(dir.clone());
        let old = ytdlp_status().version;
        let found = crate::links::probe("https://www.youtube.com/watch?v=_lOyCUiGL4U", &Opts::default());
        let new = ytdlp_status().version;
        eprintln!("{old} -> {new}: {found:?}");
        let deno = tools.join("deno.exe").exists();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(found.unwrap().duration > 0.0 && new > old && deno);
    }

    #[test]
    fn login_only_when_asked() {
        assert!(wants_login("ERROR: [youtube] abc: Sign in to confirm you’re not a bot"));
        assert!(wants_login("ERROR: [youtube] abc: Sign in to confirm your age"));
        assert!(!wants_login("ERROR: [youtube] abc: Requested format is not available"));
        assert!(!wants_login("ERROR: [youtube] abc: Video unavailable"));
    }
}
