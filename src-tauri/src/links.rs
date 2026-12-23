//! Links to audio. Every kind of link is handled by a source with the same three calls, and only this file knows which
//! sources there are. They take and give plain data, so one of them can become a separate program (a plugin) later:
//! vault "Fonema plugins plan".
use crate::direct::Direct;
use crate::media::Found;
use crate::ytdlp::YtDlp;
use std::path::Path;

/// The UI knows it by its start (src/shared/errors.ts).
pub const OFFLINE: &str = "This PC is offline. Connect to the internet and try again.";

pub trait Source: Sync {
    /// Whether this source takes the link, told from its text alone: no network.
    fn can(&self, url: &str) -> bool;
    /// Title, author, length and chapters, without the audio.
    fn probe(&self, url: &str, opts: &Opts) -> Result<Found, String>;
    /// The audio into `dir/audio.<ext>`; returns the file name. Progress goes from 0 to 1.
    fn download(&self, url: &str, dir: &Path, opts: &Opts, on_progress: &mut dyn FnMut(f64)) -> Result<String, String>;
}

/// What the user set for links.
#[derive(Default)]
pub struct Opts {
    /// the browser whose login may be borrowed; empty = none
    pub cookies: String,
}

/// In order: the first that takes a link gets it.
static SOURCES: [&dyn Source; 2] = [&Direct, &YtDlp];

fn source(url: &str) -> Result<&'static dyn Source, String> {
    SOURCES.into_iter().find(|s| s.can(url)).ok_or_else(|| "Fonema can’t read this link. Download the audio yourself and pick it as a file.".into())
}

pub fn probe(url: &str, opts: &Opts) -> Result<Found, String> {
    source(url)?.probe(url, opts)
}

pub fn download(url: &str, dir: &Path, opts: &Opts, on_progress: &mut dyn FnMut(f64)) -> Result<String, String> {
    source(url)?.download(url, dir, opts, on_progress)
}

/// The site a link is on, as the book shows it.
pub fn host(url: &str) -> String {
    url.split('/').nth(2).unwrap_or("").trim_start_matches("www.").to_string()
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

/// What a site's "no" means, by its HTTP code; None for a code nobody can act on.
pub fn refused(code: u32) -> Option<String> {
    Some(match code {
        404 | 410 => "There is nothing at this link. Check it, or try another one.",
        429 => "The site says this PC asked too many times. Wait a few minutes, then try again.",
        500..=599 => "The site is having trouble right now. Try again in a few minutes.",
        _ => return None,
    }.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_files_go_direct_and_pages_to_ytdlp() {
        let first = |url: &str| SOURCES.iter().position(|s| s.can(url));
        assert_eq!(first("https://archive.org/download/x/holmes_01_64kb.mp3"), Some(0));
        assert_eq!(first("https://feeds.example.com/ep12.M4A?token=1"), Some(0));
        assert_eq!(first("https://youtu.be/abc"), Some(1));
        assert_eq!(first("https://example.com/mp3"), Some(1));
    }

    #[test]
    fn codes_a_person_can_act_on() {
        assert!(refused(404).unwrap().starts_with("There is nothing"));
        assert!(refused(503).unwrap().starts_with("The site is having trouble"));
        assert_eq!(refused(403), None);
    }
}
