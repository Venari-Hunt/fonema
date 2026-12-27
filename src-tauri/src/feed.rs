//! Podcast shows: finds a show by its name or its Apple Podcasts link (Apple's free directory, no account), and reads the
//! list of episodes the show publishes (RSS). An episode is an audio file, so `direct.rs` downloads it. Everything in a feed
//! was written by strangers: only plain text and http(s) addresses leave this file.
use crate::direct::{audio_ext, safe_url};
use crate::links::{host, no_answer_words, refused};
use crate::media::{self, curl, tool, Found};
use crate::xhtml::{self, Node};
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::process::Stdio;

/// The Daily, with 3,078 episodes, is 21 MB (2026-12-24).
const MAX_FEED: usize = 100 << 20;
const MAX_PICTURE: usize = 10 << 20;
/// The UI knows it by its start (src/add/domain/shows.ts).
const BROKEN: &str = "The list this show publishes is broken or empty. Try again later, or download the episode yourself and pick it as a file.";
const APPLE: &str = "https://itunes.apple.com";

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Episode {
    pub title: String,
    pub url: String,
    /// the audio's type, from the feed: many addresses don't end in one
    pub ext: String,
    /// as the feed writes it (RFC 822), or empty
    pub date: String,
    /// seconds, 0 = not told
    pub duration: f64,
    /// address of its own picture, else the show's
    pub art: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Show {
    /// the feed's address
    pub url: String,
    pub title: String,
    pub author: String,
    pub art: String,
    /// a story told from the first episode on, or a LibriVox book: first one first
    pub serial: bool,
    /// the link was to this episode: what the find box starts with
    pub find: String,
    pub episodes: Vec<Episode>,
}

/// A show in Apple's directory.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub title: String,
    pub author: String,
    pub count: u64,
    pub art: String,
    pub url: String,
}

struct Got {
    /// the site's answer code, 0 = none came
    code: u32,
    body: Vec<u8>,
    raw: String,
    /// curl ended well and nothing was cut
    whole: bool,
}

/// One page into memory. `keep` looks at what came first and may end it there.
fn grab(url: &str, secs: u32, max: usize, keep: impl Fn(&[u8]) -> bool) -> Result<Got, String> {
    let mut child = curl()
        .args(["-L", "-f", "-sS", "-g", "--compressed", "--proto", "=http,https", "--proto-redir", "=http,https", "--connect-timeout", "10", "--max-time", &secs.to_string()])
        // the code goes to stderr, after curl's own words: the body has stdout for itself
        .args(["-A", concat!("Fonema/", env!("CARGO_PKG_VERSION")), "-w", "%{stderr}\n%{http_code}", "--url", &safe_url(url)])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| media::NO_CURL.to_string())?;
    let mut from = child.stdout.take().unwrap();
    let (mut body, mut buf, mut looked, mut cut) = (vec![], vec![0; 64 * 1024], false, false);
    while let Ok(n) = from.read(&mut buf) {
        if n == 0 {
            break;
        }
        body.extend_from_slice(&buf[..n]);
        if !looked && body.len() >= 4096 {
            looked = true;
            cut = !keep(&body);
        }
        if cut || body.len() > max {
            cut = true;
            let _ = child.kill();
            break;
        }
    }
    drop(from);
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let said = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let (raw, code) = said.rsplit_once('\n').unwrap_or(("", &said));
    Ok(Got { code: code.trim().parse().unwrap_or(0), body, raw: raw.trim().into(), whole: out.status.success() && !cut })
}

fn failed(g: &Got) -> String {
    match g.code {
        0 => no_answer_words(&g.raw),
        c => refused(c).unwrap_or_else(|| format!("{BROKEN}\n{}", g.raw)),
    }
}

/// Whether this is the start of a feed. A web page, or a feed of another kind (YouTube's), is not.
fn is_feed(start: &[u8]) -> bool {
    let s = String::from_utf8_lossy(&start[..start.len().min(4096)]).to_ascii_lowercase();
    s.trim_start_matches('\u{feff}').trim_start().starts_with('<') && s.contains("<rss")
}

/// An address that says it is a feed. Others may be one too, so they are only asked for less long.
fn says_feed(url: &str) -> bool {
    let u = url.split(['?', '#']).next().unwrap_or("").to_lowercase();
    ["rss", "feed", ".xml"].iter().any(|x| u.contains(x))
}

/// The show at this address; None = it isn't a feed, so another source may know it.
pub fn show(url: &str) -> Result<Option<Show>, String> {
    let sure = says_feed(url);
    let g = grab(url, if sure { 90 } else { 20 }, MAX_FEED, is_feed)?;
    if is_feed(&g.body) {
        if !g.whole {
            return Err(if g.body.len() > MAX_FEED { BROKEN.into() } else { no_answer_words(&g.raw) });
        }
        let s = Show { url: url.trim().into(), ..read(&crate::formats::decode(&g.body, crate::formats::named_encoding(&g.body).as_deref())) };
        return if s.episodes.is_empty() { Err(BROKEN.into()) } else { Ok(Some(s)) };
    }
    // a site may refuse curl and still work with yt-dlp, so only an address that says "feed" ends here
    if sure && !g.whole && g.body.is_empty() { Err(failed(&g)) } else { Ok(None) }
}

/// Plain text on one line: markup out, also when a feed escapes it twice.
fn plain(s: &str) -> String {
    let s = if s.contains(['<', '&']) { xhtml::parse(s).text() } else { s.to_string() };
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn web(s: &str) -> String {
    let s = s.trim();
    let l = s.get(..8).unwrap_or(s).to_ascii_lowercase();
    if l.starts_with("http://") || l.starts_with("https://") { s.into() } else { String::new() }
}

/// "1151", "30:15" or "00:30:15"
fn seconds(s: &str) -> f64 {
    let v: Option<Vec<f64>> = s.trim().split(':').map(|p| p.trim().parse::<f64>().ok().filter(|n| n.is_finite() && *n >= 0.0)).collect();
    v.filter(|v| v.len() <= 3).map_or(0.0, |v| v.iter().fold(0.0, |t, n| t * 60.0 + n))
}

/// The file type of an episode; None when it is no audio.
fn ext(mime: &str, url: &str) -> Option<&'static str> {
    if let Some(e) = audio_ext(url) {
        return Some(e);
    }
    let m = mime.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    match m.as_str() {
        "audio/mp4" | "audio/x-m4a" | "audio/m4a" => Some("m4a"),
        "audio/x-m4b" | "audio/m4b" => Some("m4b"),
        "audio/aac" | "audio/aacp" => Some("aac"),
        "audio/ogg" | "application/ogg" => Some("ogg"),
        "audio/opus" => Some("opus"),
        "audio/flac" | "audio/x-flac" => Some("flac"),
        "audio/wav" | "audio/x-wav" => Some("wav"),
        // a video episode: its sound is what the reader plays
        "video/mp4" | "video/x-m4v" => Some("mp4"),
        "" => Some("mp3"),
        x if x.starts_with("audio/") => Some("mp3"),
        _ => None,
    }
}

fn read(xml: &str) -> Show {
    let doc = xhtml::parse(xml);
    let Some(channel) = doc.find("channel") else { return Show::default() };
    // direct children only: an item's own names are never the show's
    let text = |n: &Node, tag: &str| n.kids().iter().filter(|k| k.tag() == tag).map(|k| plain(&k.text())).find(|t| !t.is_empty()).unwrap_or_default();
    let picture = |n: &Node| {
        let all: Vec<&Node> = n.kids().iter().filter(|k| k.tag() == "image").collect();
        let from = |k: &&Node| k.attr("href").map(web).filter(|u| !u.is_empty());
        all.iter().find_map(from).or_else(|| all.iter().find_map(|k| k.find("url")).map(|u| web(&u.text()))).unwrap_or_default()
    };
    let art = picture(channel);
    let title = text(channel, "title");
    let mut told: Vec<(f64, f64)> = vec![];
    let mut episodes = vec![];
    for item in channel.kids().iter().filter(|k| k.tag() == "item") {
        let Some((url, ext)) = item.kids().iter().filter(|k| k.tag() == "enclosure").find_map(|k| {
            let url = web(k.attr("url")?);
            let ext = ext(k.attr("type").unwrap_or(""), &url)?;
            (!url.is_empty()).then_some((url, ext))
        }) else {
            continue;
        };
        let own = picture(item);
        let name = text(item, "title");
        let number = |t: &str| text(item, t).parse::<f64>().ok().filter(|n| n.is_finite()).unwrap_or(0.0);
        told.push((number("season"), number("episode")));
        episodes.push(Episode {
            title: if name.is_empty() { format!("Episode {}", episodes.len() + 1) } else { name },
            url,
            ext: ext.into(),
            date: text(item, "pubdate"),
            duration: seconds(&text(item, "duration")),
            art: if own.is_empty() { art.clone() } else { own },
        });
    }
    let serial = text(channel, "type").eq_ignore_ascii_case("serial");
    if serial && told.iter().all(|t| t.1 > 0.0) {
        let mut both: Vec<_> = told.into_iter().zip(episodes).collect();
        both.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        episodes = both.into_iter().map(|x| x.1).collect();
    }
    Show { url: String::new(), title, author: text(channel, "author"), art, serial, find: String::new(), episodes }
}

/// The show's number and, when the link is to one, the episode's, in an Apple Podcasts link.
fn apple_ids(url: &str) -> Option<(String, Option<String>)> {
    if !matches!(host(url).as_str(), "podcasts.apple.com" | "itunes.apple.com") {
        return None;
    }
    let digits = |s: &str| s.chars().take_while(char::is_ascii_digit).collect::<String>();
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    let id = path.split('/').filter_map(|p| p.strip_prefix("id")).map(digits).find(|d| !d.is_empty())?;
    let one = query.split('&').find_map(|p| p.strip_prefix("i=")).map(digits).filter(|d| !d.is_empty());
    Some((id, one))
}

/// Everything but plain letters and digits as %XX.
fn encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn ask_apple(path: &str) -> Result<Vec<serde_json::Value>, String> {
    let g = grab(&format!("{APPLE}/{path}"), 20, MAX_PICTURE, |_| true)?;
    if !g.whole {
        // Apple's "too many" is a 403
        return Err(if matches!(g.code, 403 | 429) { "Apple’s podcast list says this PC asked too many times. Wait a minute, then try again.".into() } else { failed(&g) });
    }
    let v: serde_json::Value = serde_json::from_slice(&g.body).map_err(|e| format!("Apple’s podcast list sent something Fonema can’t read. Try again in a few minutes.\n{e}"))?;
    Ok(v["results"].as_array().cloned().unwrap_or_default())
}

fn hits(found: &[serde_json::Value]) -> Vec<Hit> {
    let mut out: Vec<Hit> = vec![];
    for r in found {
        let s = |k: &str| r[k].as_str().unwrap_or("").to_string();
        let h = Hit { title: plain(&s("collectionName")), author: plain(&s("artistName")), count: r["trackCount"].as_u64().unwrap_or(0), art: web(&s("artworkUrl100")), url: web(&s("feedUrl")) };
        // shows sold only inside Apple Podcasts have no feed
        if !h.url.is_empty() && !h.title.is_empty() && !out.iter().any(|x| x.url == h.url) {
            out.push(h);
        }
    }
    out
}

/// Shows with this name. One question to Apple, only when the person asks for it (owner, 2026-12-24).
pub fn find_shows(name: &str) -> Result<Vec<Hit>, String> {
    Ok(hits(&ask_apple(&format!("search?media=podcast&entity=podcast&limit=25&term={}", encode(name.trim())))?))
}

/// A link to a show, or to one of its episodes, in Apple Podcasts; None for any other link.
pub fn apple(url: &str) -> Option<Result<Show, String>> {
    let (id, one) = apple_ids(url)?;
    Some((|| {
        let found = ask_apple(&match &one {
            Some(_) => format!("lookup?id={id}&entity=podcastEpisode&limit=200"),
            None => format!("lookup?id={id}"),
        })?;
        let feed = found.iter().find_map(|r| r["feedUrl"].as_str()).map(web).filter(|u| !u.is_empty()).ok_or("This show is only inside Apple Podcasts. Try another show, or pick an audio file.")?;
        let mut s = show(&feed)?.ok_or(BROKEN)?;
        let name = one.and_then(|i| found.iter().find(|r| r["trackId"].as_u64().is_some_and(|t| t.to_string() == i)).and_then(|r| r["trackName"].as_str()).map(plain));
        // an older episode, or one renamed since: the whole list is still right
        s.find = name.filter(|n| s.episodes.iter().any(|e| &e.title == n)).unwrap_or_default();
        Ok(s)
    })())
}

/// The show as an answer to a link: its episodes still have to be picked.
pub fn found(url: &str, s: Show) -> Found {
    Found { title: s.title.clone(), author: s.author.clone(), site: host(url), show: Some(s), ..Default::default() }
}

fn kind(b: &[u8]) -> Option<&'static str> {
    match b {
        [0xFF, 0xD8, 0xFF, ..] => Some("jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        _ => None,
    }
}

/// A picture made to fit `side`, as JPEG. Shows publish them at 3000 px.
fn smaller(picture: &[u8], side: u32) -> Option<Vec<u8>> {
    use std::io::Write;
    let mut child = tool("ffmpeg")
        .args(["-v", "error", "-i", "pipe:0", "-frames:v", "1", "-vf", &format!("scale='min({side},iw)':'min({side},ih)':force_original_aspect_ratio=decrease"), "-q:v", "3", "-f", "mjpeg", "pipe:1"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut to = child.stdin.take()?;
    let bytes = picture.to_vec();
    // written apart: FFmpeg may answer before it has read everything
    let feed = std::thread::spawn(move || to.write_all(&bytes));
    let out = child.wait_with_output().ok()?;
    let _ = feed.join();
    kind(&out.stdout).map(|_| out.stdout)
}

fn picture(url: &str, side: u32) -> Option<Vec<u8>> {
    let url = web(url);
    if url.is_empty() {
        return None;
    }
    let g = grab(&url, 30, MAX_PICTURE, |b| kind(b).is_some()).ok().filter(|g| g.whole)?;
    kind(&g.body)?;
    // without FFmpeg (setup still running) a small one does as it is
    smaller(&g.body, side).or_else(|| (g.body.len() < 300_000).then_some(g.body))
}

/// A show's picture for the screen as a data: address, or empty. The window itself may load nothing from the internet.
pub fn thumb(url: &str) -> String {
    let Some(p) = picture(url, 120) else { return String::new() };
    format!("data:image/{};base64,{}", kind(&p).unwrap_or("jpeg"), base64(&p))
}

/// A picture from the reader's own files as a cover, and its file ending: a big one is made smaller. None for what is no picture.
pub fn as_cover(picture: Vec<u8>) -> Option<(Vec<u8>, &'static str)> {
    let k = kind(&picture)?;
    let small = if picture.len() > 500_000 { smaller(&picture, 1200) } else { None };
    Some(match small {
        Some(p) => (p, "jpg"),
        None => (picture, if k == "jpeg" { "jpg" } else { k }),
    })
}

/// The picture as the book's cover; the file's name, or None (a book without a cover draws its own).
pub fn save_cover(url: &str, dir: &Path) -> Option<String> {
    let p = picture(url, 800)?;
    let name = format!("cover.{}", if kind(&p) == Some("jpeg") { "jpg" } else { kind(&p)? });
    std::fs::write(dir.join(&name), p).ok()?;
    Some(name)
}

fn base64(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(b.len() * 4 / 3 + 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { A[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHOW: &str = r#"<?xml version="1.0" encoding="UTF-8"?><!-- made by hand -->
<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" version="2.0"><channel>
<title>Tom &amp; Ana</title><link>https://example.com</link><itunes:author>The <![CDATA[Two]]></itunes:author>
<image><url>https://example.com/small.jpg</url><title>not this</title></image><itunes:image href="https://example.com/show.jpg?a=1&amp;b=2"/>
<item><title><![CDATA[Dogs &amp; <b>cats</b>]]></title><pubDate>Thu, 24 Dec 2026 10:45:00 +0000</pubDate>
 <description><![CDATA[<item><title>no</title></item>]]></description>
 <enclosure url="https://t.example.com/e/1?x=1&amp;y=2" length="0" type="audio/x-m4a"/><itunes:duration>01:02:03</itunes:duration><itunes:image href="https://example.com/one.jpg"/></item>
<item><title>A leaflet</title><enclosure url="https://example.com/a.pdf" type="application/pdf"/></item>
<item><title>Only words</title></item>
<item><title>Bad address</title><enclosure url="file:///C:/x.mp3" type="audio/mpeg"/></item>
<item><enclosure url="https://example.com/b.mp3" type="audio/mpeg"/><itunes:duration>1151</itunes:duration></item>
</channel></rss>"#;

    #[test]
    fn a_show_in_plain_text_with_only_its_audio() {
        let s = read(SHOW);
        assert_eq!((s.title.as_str(), s.author.as_str(), s.art.as_str()), ("Tom & Ana", "The Two", "https://example.com/show.jpg?a=1&b=2"));
        assert_eq!(s.episodes.len(), 2);
        assert_eq!(
            s.episodes[0],
            Episode { title: "Dogs & cats".into(), url: "https://t.example.com/e/1?x=1&y=2".into(), ext: "m4a".into(), date: "Thu, 24 Dec 2026 10:45:00 +0000".into(), duration: 3723.0, art: "https://example.com/one.jpg".into() }
        );
        assert_eq!((s.episodes[1].title.as_str(), s.episodes[1].duration, s.episodes[1].art.as_str()), ("Episode 2", 1151.0, "https://example.com/show.jpg?a=1&b=2"));
    }

    #[test]
    fn a_serial_goes_from_its_first_episode() {
        let item = |s: u32, e: u32| format!("<item><title>{s}-{e}</title><itunes:season>{s}</itunes:season><itunes:episode>{e}</itunes:episode><enclosure url='http://a.b/{s}{e}.mp3'/></item>");
        let feed = |kind: &str, items: String| format!("<rss><channel><itunes:type>{kind}</itunes:type>{items}</channel></rss>");
        let titles = |x: String| read(&x).episodes.into_iter().map(|e| e.title).collect::<Vec<_>>();
        let items = item(2, 1) + &item(1, 10) + &item(1, 2);
        assert_eq!(titles(feed("serial", items.clone())), ["1-2", "1-10", "2-1"]);
        assert_eq!(titles(feed("episodic", items)), ["2-1", "1-10", "1-2"]);
        // "NaN" reads as a number, and can't be put in order
        assert_eq!(titles(feed("serial", item(1, 1) + &item(1, 2).replace("<itunes:season>1", "<itunes:season>NaN"))), ["1-2", "1-1"]);
        // one without a number: the feed's own order is the better guess
        assert_eq!(titles(feed("serial", item(1, 2) + "<item><title>x</title><enclosure url='http://a.b/x.mp3'/></item>" + &item(1, 1))), ["1-2", "x", "1-1"]);
    }

    #[test]
    fn broken_feeds_give_what_they_have() {
        assert!(read("").episodes.is_empty());
        assert!(read("<rss><channel><title>x</title></channel></rss>").episodes.is_empty());
        let cut = &SHOW[..SHOW.find("<item><title>A leaflet").unwrap() + 12];
        assert_eq!(read(cut).episodes.len(), 1);
    }

    #[test]
    fn a_very_long_show_is_quick() {
        let words = "words ".repeat(1000);
        let items: String = (0..5000).map(|i| format!("<item><title>Episode {i}</title><description><![CDATA[<p>{words}</p>]]></description><enclosure url=\"https://a.b/{i}.mp3\" type=\"audio/mpeg\"/></item>")).collect();
        let xml = format!("<rss><channel><title>Long</title>{items}</channel></rss>");
        let t = std::time::Instant::now();
        let s = read(&xml);
        assert_eq!(s.episodes.len(), 5000);
        assert!(t.elapsed().as_secs() < 10, "{:?} for {} MB", t.elapsed(), xml.len() >> 20);
    }

    #[test]
    fn only_a_podcast_feed_is_one() {
        assert!(is_feed(SHOW.as_bytes()));
        assert!(is_feed("\u{feff}\n<?xml-stylesheet href='x'?><RSS version='2.0'>".as_bytes()));
        assert!(!is_feed(b"<!doctype html><html><head><link type=\"application/rss+xml\"></head>"));
        assert!(!is_feed(b"<feed xmlns=\"http://www.w3.org/2005/Atom\">"));
        assert!(!is_feed(b"ID3 <rss"));
        assert!(says_feed("https://feeds.simplecast.com/54nAGcIl") && says_feed("https://librivox.org/rss/52") && !says_feed("https://vimeo.com/123"));
    }

    #[test]
    fn lengths() {
        assert_eq!((seconds("1151"), seconds("30:15"), seconds(" 00:30:15 ")), (1151.0, 1815.0, 1815.0));
        assert_eq!((seconds(""), seconds("about an hour"), seconds("-5"), seconds("1:2:3:4"), seconds("inf")), (0.0, 0.0, 0.0, 0.0, 0.0));
    }

    #[test]
    fn apple_links() {
        let ids = |u: &str| apple_ids(u);
        assert_eq!(ids("https://podcasts.apple.com/br/podcast/the-daily/id1200361736"), Some(("1200361736".into(), None)));
        assert_eq!(ids("https://podcasts.apple.com/us/podcast/x/id1200361736?uo=4&i=1000809227485"), Some(("1200361736".into(), Some("1000809227485".into()))));
        assert_eq!(ids("https://podcasts.apple.com/us/browse"), None);
        assert_eq!(ids("https://example.com/id12"), None);
        assert!(apple("https://youtu.be/x").is_none());
        assert_eq!(encode("são & co"), "s%C3%A3o%20%26%20co");
    }

    #[test]
    fn shows_without_a_feed_or_twice_are_left_out() {
        let r = |name: &str, feed: Option<&str>| serde_json::json!({"collectionName": name, "artistName": "NPR", "trackCount": 5, "artworkUrl100": "https://a.b/p.jpg", "feedUrl": feed});
        let h = hits(&[r("One", Some("https://a.b/1")), r("Sold", None), r("One again", Some("https://a.b/1")), r("Two", Some("javascript:x"))]);
        assert_eq!(h, [Hit { title: "One".into(), author: "NPR".into(), count: 5, art: "https://a.b/p.jpg".into(), url: "https://a.b/1".into() }]);
    }

    #[test]
    fn base64_as_everyone_writes_it() {
        assert_eq!(["", "f", "fo", "foo", "foob"].map(|s| base64(s.as_bytes())), ["", "Zg==", "Zm8=", "Zm9v", "Zm9vYg=="]);
        assert_eq!(base64(&[0xFB, 0xFF]), "+/8=");
    }

    #[test]
    #[ignore = "needs the internet"]
    fn real_shows() {
        for (url, least) in [("https://feeds.npr.org/510289/podcast.xml", 300), ("https://feeds.simplecast.com/54nAGcIl", 3000), ("https://librivox.org/rss/52", 57), ("https://jovemnerd.com.br/feed-nerdcast/", 500)] {
            let t = std::time::Instant::now();
            let s = show(url).unwrap().unwrap();
            let e = &s.episodes[0];
            eprintln!("{} by {} · {} · serial {} · {:?}\n  {e:?}", s.title, s.author, s.episodes.len(), s.serial, t.elapsed());
            assert!(s.episodes.len() >= least && s.episodes.iter().all(|e| !e.url.is_empty()));
            assert!(thumb(&s.art).starts_with("data:image/"), "{}", s.art);
        }
        assert!(show("https://vimeo.com/76979871").unwrap().is_none());
        assert!(show("https://feeds.simplecast.com/nothere0").is_err());
        // a web page, though its address says feed
        assert!(show("https://librivox.org/rss/999999999").unwrap().is_none());
    }

    #[test]
    #[ignore = "needs the internet"]
    fn real_apple() {
        let h = find_shows("planet money").unwrap();
        eprintln!("{h:#?}");
        assert!(h.iter().any(|h| h.title == "Planet Money"));
        assert!(!find_shows("nerdcast").unwrap().is_empty());
        assert!(find_shows("qzxqzxqzx jjjj wwww").unwrap().is_empty());
        let one = ask_apple("lookup?id=1200361736&entity=podcastEpisode&limit=3").unwrap()[2]["trackId"].as_u64().unwrap();
        let s = apple(&format!("https://podcasts.apple.com/us/podcast/the-daily/id1200361736?i={one}")).unwrap().unwrap();
        eprintln!("{} · {} · find {:?}", s.title, s.episodes.len(), s.find);
        assert!(!s.find.is_empty());
    }
}
