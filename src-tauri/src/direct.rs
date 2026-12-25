//! Audio-file links (archive.org, LibriVox, a podcast's MP3), downloaded without yt-dlp: Windows' curl reads the network
//! and Fonema writes the file, so closing Fonema stops the download, and the next start goes on from where it was.
use crate::links::{host, no_answer_words, online, refused, Opts, Source, OFFLINE};
use crate::media::{self, curl, probe_file, Found};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

/// Tries in a row without a single new byte before giving up. What came stays for Try again.
const TRIES: usize = 5;
/// curl's "no answer or a cut connection": 6 no such host, 7 refused, 18 ended early, 28 too slow, 35 no TLS, 52 empty, 55-56 send and receive, 92 HTTP/2.
const CUT: [i32; 10] = [5, 6, 7, 18, 28, 35, 52, 55, 56, 92];

/// What the server said about the file, from curl's header dump (the last answer, after any redirects).
#[derive(Default, Debug, PartialEq)]
struct Head {
    code: u32,
    /// the whole file's bytes, also when only a part was asked for; 0 = not told
    total: u64,
    /// what tells this version of the file from another: a strong ETag, else Last-Modified
    tag: String,
}

fn head(dump: &str) -> Head {
    let mut h = Head::default();
    let (mut len, mut etag, mut modified) = (0, String::new(), String::new());
    for line in dump.lines() {
        if line.starts_with("HTTP/") {
            h = Head { code: line.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0), ..Head::default() };
            (len, etag, modified) = (0, String::new(), String::new());
        }
        let Some((k, v)) = line.split_once(':') else { continue };
        let v = v.trim();
        match k.to_ascii_lowercase().as_str() {
            "content-length" => len = v.parse().unwrap_or(0),
            "content-range" => h.total = v.rsplit('/').next().and_then(|n| n.parse().ok()).unwrap_or(0),
            // a weak one says "about the same", which is not enough to glue two halves together
            "etag" if !v.starts_with("W/") => etag = v.into(),
            "last-modified" => modified = v.into(),
            _ => {}
        }
    }
    if h.code == 200 {
        h.total = len;
    }
    h.tag = if etag.is_empty() { modified } else { etag };
    h
}

/// Spaces and letters outside ASCII, as links pasted from a browser's page may have them.
pub fn safe_url(url: &str) -> String {
    url.trim().bytes().map(|b| if b.is_ascii_graphic() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

enum Stop {
    /// the connection, or a server in trouble: worth another try
    Cut(String),
    /// what is on disk can't be continued: start over
    Over,
    Fail(String),
}

/// One curl run, from the end of `part` on.
fn run(url: &str, part: &Path, tag: &Path, dump: &Path, on_progress: &mut dyn FnMut(f64)) -> Result<(), Stop> {
    let disk = |e: std::io::Error| Stop::Fail(format!("Couldn’t save the audio: {e}"));
    let mut have = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    let known = fs::read_to_string(tag).unwrap_or_default();
    if have > 0 && known.is_empty() {
        // nothing says the rest would be from the same file
        have = 0;
    }
    let _ = fs::remove_file(dump);
    let mut c = curl();
    c.args(["-L", "-f", "-sS", "-g", "--proto", "=http,https", "--proto-redir", "=http,https", "--connect-timeout", "20", "--speed-limit", "100", "--speed-time", "60"])
        .args(["-A", concat!("Fonema/", env!("CARGO_PKG_VERSION")), "-D"])
        .arg(dump);
    if have > 0 {
        c.args(["-C", &have.to_string(), "-H", &format!("If-Range: {known}")]);
    }
    let mut child = c.args(["--url", url]).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| Stop::Fail(media::NO_CURL.into()))?;
    let mut from = child.stdout.take().unwrap();
    let mut file: Option<File> = None;
    let mut total = 0;
    let mut buf = vec![0; 64 * 1024];
    let wrote = loop {
        let n = match from.read(&mut buf) {
            Ok(0) => break Ok(()),
            Ok(n) => n,
            Err(e) => break Err(e),
        };
        let f = match file.as_mut() {
            Some(f) => f,
            None => {
                // the headers are complete once the first byte is here
                let h = head(&fs::read_to_string(dump).unwrap_or_default());
                total = h.total;
                let made = if have > 0 { OpenOptions::new().append(true).open(part) } else { fs::write(tag, &h.tag).and_then(|_| File::create(part)) };
                match made {
                    Ok(f) => file.insert(f),
                    Err(e) => break Err(e),
                }
            }
        };
        if let Err(e) = f.write_all(&buf[..n]) {
            break Err(e);
        }
        have += n as u64;
        if total > 0 {
            on_progress((have as f64 / total as f64).min(1.0));
        }
    };
    if let Err(e) = wrote {
        let _ = child.kill();
        let _ = child.wait();
        return Err(disk(e));
    }
    drop(file);
    let out = child.wait_with_output().map_err(disk)?;
    let raw = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let code = head(&fs::read_to_string(dump).unwrap_or_default()).code;
    match out.status.code().unwrap_or(-1) {
        0 if total > 0 && have != total => Err(Stop::Cut(raw)),
        0 if have == 0 => Err(Stop::Fail("There is nothing at this link. Check it, or try another one.".into())),
        0 => Ok(()),
        // the server sends only the whole file, or this isn't the file the first half came from
        33 => Err(Stop::Over),
        22 if code == 416 => Err(Stop::Over),
        22 if code == 429 || code >= 500 => Err(Stop::Cut(raw)),
        x if CUT.contains(&x) => Err(Stop::Cut(raw)),
        _ => Err(Stop::Fail(refused(code).unwrap_or_else(|| format!("The site didn’t give Fonema this file. Try again, or download the audio yourself and pick it as a file.\n{raw}")))),
    }
}

/// The audio type a link ends in.
pub fn audio_ext(url: &str) -> Option<&'static str> {
    let path = url.split(['?', '#']).next().unwrap_or("").to_lowercase();
    ["mp3", "m4a", "m4b", "aac", "ogg", "opus", "flac", "wav"].into_iter().find(|e| path.ends_with(&format!(".{e}")))
}

/// A link straight to an audio file (an archive.org or podcast MP3), not a page.
pub struct Direct;

impl Source for Direct {
    fn can(&self, url: &str) -> bool {
        audio_ext(url).is_some()
    }

    fn probe(&self, url: &str, _opts: &Opts) -> Result<Found, String> {
        // a plain audio file: its own tags say it all, yt-dlp would only add a slow round trip
        // file hosts drop a request now and then: one more try before giving up
        let mut f = probe_file(Path::new(url)).or_else(|_| probe_file(Path::new(url))).map_err(|_| if online() { "This link isn’t an audio file Fonema can read. Check it, or download the audio yourself and pick it as a file.".to_string() } else { OFFLINE.to_string() })?;
        let stem = url.rsplit('/').next().unwrap_or("").rsplit_once('.').map(|(s, _)| s).unwrap_or("");
        if f.title.is_empty() {
            f.title = stem.replace("%20", " ").replace('_', " ");
        }
        f.site = host(url);
        Ok(f)
    }

    /// Goes on from what an earlier try left.
    fn download(&self, url: &str, dir: &Path, opts: &Opts, on_progress: &mut dyn FnMut(f64)) -> Result<String, String> {
        let ext = if opts.ext.is_empty() { audio_ext(url).ok_or("This link isn’t an audio file.")? } else { &opts.ext };
        get(url, ext, dir, Duration::from_secs(2), on_progress)
    }
}

fn get(url: &str, ext: &str, dir: &Path, pause: Duration, on_progress: &mut dyn FnMut(f64)) -> Result<String, String> {
    let name = format!("audio.{ext}");
    // all end in .part: nothing else in Fonema takes them for the book's audio
    let [part, tag, dump] = ["", ".tag", ".head"].map(|x| dir.join(format!("{name}{x}.part")));
    let size = || fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    let url = safe_url(url);
    let (mut left, mut over) = (TRIES, false);
    let done = loop {
        let before = size();
        match run(&url, &part, &tag, &dump, on_progress) {
            Ok(()) => break Ok(()),
            Err(Stop::Fail(e)) => break Err(e),
            Err(Stop::Over) if over => break Err("The site didn’t send the whole file. Try again.".into()),
            Err(Stop::Over) => {
                over = true;
                let _ = fs::remove_file(&part);
            }
            Err(Stop::Cut(raw)) => {
                left = if size() > before { TRIES } else { left - 1 };
                if left == 0 {
                    break Err(no_answer_words(&raw));
                }
                std::thread::sleep(pause * (TRIES - left + 1) as u32);
            }
        }
    };
    let _ = fs::remove_file(&dump);
    done?;
    fs::rename(&part, dir.join(&name)).map_err(|e| format!("Couldn’t save the audio: {e}"))?;
    let _ = fs::remove_file(&tag);
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};

    /// A server on this PC: `answer(request number, request text)` gives the raw answer; the connection then closes.
    fn serve(answer: impl Fn(usize, &str) -> Vec<u8> + Send + 'static) -> (String, Arc<Mutex<Vec<String>>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/b%20[1]/book.MP3?x=1", l.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(vec![]));
        let log = seen.clone();
        std::thread::spawn(move || {
            for (i, c) in l.incoming().enumerate() {
                let mut c = c.unwrap();
                let mut req = String::new();
                for line in BufReader::new(c.try_clone().unwrap()).lines() {
                    let line = line.unwrap_or_default();
                    if line.is_empty() {
                        break;
                    }
                    req += &(line + "\n");
                }
                log.lock().unwrap().push(req.clone());
                let _ = c.write_all(&answer(i, &req));
            }
        });
        (url, seen)
    }
    fn body() -> Vec<u8> {
        (0..300_000u32).map(|i| (i % 251) as u8).collect()
    }
    fn ok(tag: &str, says: usize, sends: &[u8]) -> Vec<u8> {
        [format!("HTTP/1.1 200 OK\r\nETag: \"{tag}\"\r\nContent-Length: {says}\r\nConnection: close\r\n\r\n").as_bytes(), sends].concat()
    }
    fn rest(from: usize, all: &[u8]) -> Vec<u8> {
        let n = all.len();
        [format!("HTTP/1.1 206 Partial Content\r\nETag: \"a\"\r\nContent-Range: bytes {from}-{}/{n}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", n - 1, n - from).as_bytes(), &all[from..]].concat()
    }
    fn plain(status: &str) -> Vec<u8> {
        format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").into_bytes()
    }
    /// where a request asks to go on from
    fn asked(req: &str) -> Option<usize> {
        req.lines().find_map(|l| l.strip_prefix("Range: bytes=")).and_then(|r| r.trim_end_matches('-').parse().ok())
    }
    /// A folder of its own, gone when the test ends.
    struct Folder(PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    impl std::ops::Deref for Folder {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.0
        }
    }
    fn folder(name: &str) -> Folder {
        let d = std::env::temp_dir().join(format!("fonema-direct-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        Folder(d)
    }
    fn go(url: &str, dir: &Path) -> (Result<String, String>, Vec<f64>) {
        let mut seen = vec![];
        let r = get(url, "mp3", dir, Duration::from_millis(1), &mut |p| seen.push(p));
        (r, seen)
    }
    fn files(dir: &Path) -> Vec<String> {
        let mut v: Vec<_> = fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    #[test]
    fn a_cut_download_goes_on_from_where_it_was() {
        let (url, seen) = serve(|i, req| match i {
            0 => ok("a", 300_000, &body()[..120_000]),
            _ => rest(asked(req).unwrap(), &body()),
        });
        let dir = folder("cut");
        let (r, progress) = go(&url, &dir);
        assert_eq!(r.unwrap(), "audio.mp3");
        assert_eq!(fs::read(dir.join("audio.mp3")).unwrap(), body());
        assert_eq!(files(&dir), ["audio.mp3"]);
        assert!(progress.windows(2).all(|w| w[0] <= w[1]) && *progress.last().unwrap() == 1.0);
        let seen = seen.lock().unwrap();
        assert_eq!(asked(&seen[1]), Some(120_000));
        assert!(seen[1].contains("If-Range: \"a\""));
        assert!(seen[0].starts_with("GET /b%20[1]/book.MP3?x=1 ") && seen[0].contains("User-Agent: Fonema/"));
    }

    #[test]
    fn a_file_changed_meanwhile_or_a_server_without_ranges_starts_over() {
        let new: Vec<u8> = body().into_iter().rev().collect();
        let sent = new.clone();
        let (url, seen) = serve(move |i, _| if i == 0 { ok("a", 300_000, &body()[..120_000]) } else { ok("b", 300_000, &sent) });
        let dir = folder("changed");
        assert_eq!(go(&url, &dir).0.unwrap(), "audio.mp3");
        assert_eq!(fs::read(dir.join("audio.mp3")).unwrap(), new);
        assert_eq!(seen.lock().unwrap().len(), 3);
    }

    #[test]
    fn a_part_nobody_can_vouch_for_is_not_continued() {
        let (url, seen) = serve(|_, _| ok("a", 300_000, &body()));
        let dir = folder("unknown");
        fs::write(dir.join("audio.mp3.part"), b"left by something else").unwrap();
        assert!(go(&url, &dir).0.is_ok());
        assert_eq!(fs::read(dir.join("audio.mp3")).unwrap(), body());
        assert_eq!(asked(&seen.lock().unwrap()[0]), None);
    }

    #[test]
    fn a_missing_file_fails_at_once_and_a_busy_server_is_asked_again() {
        let (url, seen) = serve(|_, _| plain("404 Not Found"));
        assert!(go(&url, &folder("404")).0.unwrap_err().starts_with("There is nothing at this link"));
        assert_eq!(seen.lock().unwrap().len(), 1);
        let (url, _) = serve(|i, _| if i < 2 { plain("503 Service Unavailable") } else { ok("a", 300_000, &body()) });
        assert!(go(&url, &folder("503")).0.is_ok());
    }

    #[test]
    fn it_gives_up_when_nothing_more_comes_and_keeps_what_did() {
        let (url, seen) = serve(|i, _| if i == 0 { ok("a", 300_000, &body()[..120_000]) } else { plain("503 Service Unavailable") });
        let dir = folder("dead");
        assert!(go(&url, &dir).0.is_err());
        assert_eq!(seen.lock().unwrap().len(), 1 + TRIES);
        assert_eq!(files(&dir), ["audio.mp3.part", "audio.mp3.tag.part"]);
        assert_eq!(fs::metadata(dir.join("audio.mp3.part")).unwrap().len(), 120_000);
    }

    #[test]
    fn the_last_answer_counts_after_a_redirect() {
        let h = head("HTTP/1.1 302 Found\r\nContent-Length: 5\r\nETag: \"old\"\r\n\r\nHTTP/2 200\r\ncontent-length: 900\r\netag: W/\"x\"\r\nlast-modified: Wed, 23 Dec 2026 10:00:00 GMT\r\n\r\n");
        assert_eq!(h, Head { code: 200, total: 900, tag: "Wed, 23 Dec 2026 10:00:00 GMT".into() });
        assert_eq!(head("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 5-9/10\r\nContent-Length: 5\r\n").total, 10);
    }

    #[test]
    fn links_with_spaces_and_accents_are_encoded() {
        assert_eq!(safe_url(" https://a.b/São Paulo%20[1].mp3?x=1 "), "https://a.b/S%C3%A3o%20Paulo%20[1].mp3?x=1");
    }

    #[test]
    #[ignore = "needs the internet"]
    fn a_real_librivox_file() {
        let dir = folder("real");
        let r = get("https://archive.org/download/adventures_holmes/adventureholmes_01_doyle_64kb.mp3", "mp3", &dir, Duration::from_secs(2), &mut |_| {});
        eprintln!("{r:?} {:?} {}", files(&dir), fs::metadata(dir.join("audio.mp3")).map(|m| m.len()).unwrap_or(0));
        assert!(r.is_ok());
    }
}
