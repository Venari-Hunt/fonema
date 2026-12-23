use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Chapter {
    pub title: String,
    pub start: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Voice {
    pub name: String,
    pub color: String,
    pub secs: f64,
    /// First word spoken by this voice, for "Hear".
    pub sample: f64,
    /// Set when the owner merged this voice into another: its words now carry that index.
    pub merged_into: Option<usize>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Bookmark {
    pub t: f64,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub site: String,
    pub source: String,
    pub audio: String,
    pub text_file: String,
    pub duration: f64,
    pub chapters: Vec<Chapter>,
    pub language: String,
    pub find_speakers: bool,
    pub wait_all: bool,
    /// downloading | waiting | transcribing | ready | failed
    pub status: String,
    pub error: String,
    pub progress: f64,
    pub transcribed_to: f64,
    pub voices: Vec<Voice>,
    pub show_names: String,
    pub layout: String,
    pub first_opened: bool,
    pub start_at: f64,
    pub position: f64,
    /// Where Read mode left off (the place line's start, seconds); 0 = none. Listen offers to go on from it when it is ahead.
    pub read_at: f64,
    pub bookmarks: Vec<Bookmark>,
    pub opened_at: u64,
    pub created_at: u64,
    pub tone: String,
    /// Book text match: share of its words heard (0 = not matched), or why it wasn't.
    pub text_share: f64,
    pub text_note: String,
    /// Measured transcription speed: seconds of audio per second of work (0 = not measured yet).
    pub speed: f64,
    /// Cover image file in the book's folder (from the book text's EPUB), or empty.
    pub cover: String,
    /// The audio was made smaller once (compress.rs), or found small already: never re-encoded again.
    pub compressed: bool,
    /// Bytes the smaller audio saved (shown in Settings › Storage).
    pub audio_saved: u64,
}

impl Default for Book {
    fn default() -> Self {
        Book {
            id: String::new(),
            title: String::new(),
            author: String::new(),
            site: String::new(),
            source: String::new(),
            audio: String::new(),
            text_file: String::new(),
            duration: 0.0,
            chapters: vec![],
            language: "auto".into(),
            find_speakers: true,
            wait_all: false,
            status: "downloading".into(),
            error: String::new(),
            progress: 0.0,
            transcribed_to: 0.0,
            voices: vec![],
            show_names: "change".into(),
            layout: "lines".into(),
            first_opened: false,
            start_at: 0.0,
            position: 0.0,
            read_at: 0.0,
            bookmarks: vec![],
            opened_at: 0,
            created_at: 0,
            text_share: 0.0,
            text_note: String::new(),
            speed: 0.0,
            cover: String::new(),
            compressed: false,
            audio_saved: 0,
            tone: "violet".into(),
        }
    }
}

/// One word: text, start, end (seconds in the book), voice index.
pub type Word = (String, f64, f64, usize);

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn book_dir(books: &Path, id: &str) -> PathBuf {
    books.join(id)
}

pub fn load_book(books: &Path, id: &str) -> Result<Book, String> {
    let s = std::fs::read_to_string(book_dir(books, id).join("book.json")).map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| e.to_string())
}

pub fn save_book(books: &Path, b: &Book) -> Result<(), String> {
    let dir = book_dir(books, &b.id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(b).map_err(|e| e.to_string())?;
    write_atomic(&dir.join("book.json"), &json)
}

pub fn list_books(books: &Path) -> Vec<Book> {
    let mut out: Vec<Book> = std::fs::read_dir(books)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| load_book(books, &e.file_name().to_string_lossy()).ok())
        .filter(|b| b.status != "removed")
        .collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out
}

/// Books marked removed whose folder is still there (a file was busy when they were removed).
pub fn removed_books(books: &Path) -> Vec<String> {
    std::fs::read_dir(books)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| load_book(books, &e.file_name().to_string_lossy()).ok())
        .filter(|b| b.status == "removed")
        .map(|b| b.id)
        .collect()
}

/// Sends a book's folder to the Recycle Bin, so a removed book can still be brought back.
pub fn recycle(dir: &Path) -> Result<(), String> {
    if !dir.exists() {
        return Ok(());
    }
    let ok = crate::media::cmd("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg("Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:FONEMA_RECYCLE, 'OnlyErrorDialogs', 'SendToRecycleBin')")
        .env("FONEMA_RECYCLE", dir)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if ok && !dir.exists() {
        Ok(())
    } else {
        Err("A file of this book is busy.".into())
    }
}

pub fn load_words(books: &Path, id: &str) -> Vec<Word> {
    std::fs::read_to_string(book_dir(books, id).join("words.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_words(books: &Path, id: &str, words: &[Word]) -> Result<(), String> {
    let json = serde_json::to_string(words).map_err(|e| e.to_string())?;
    write_atomic(&book_dir(books, id).join("words.json"), &json)
}

/// A folder-safe id from the title, unique in the books folder.
pub fn new_id(books: &Path, title: &str) -> String {
    let mut base: String = title
        .chars()
        .map(|c| if c.is_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    while base.contains("--") {
        base = base.replace("--", "-");
    }
    let base = base.trim_matches('-').chars().take(48).collect::<String>();
    let base = if base.is_empty() { "book".to_string() } else { base };
    let mut id = base.clone();
    let mut n = 2;
    while books.join(&id).exists() {
        id = format!("{base}-{n}");
        n += 1;
    }
    id
}

const TONES: [&str; 6] = ["violet", "teal", "info", "warning", "positive", "accent"];
/// Voice colors in the mock's order: narrator blue, then violet, teal.
pub fn voice_tone(n: usize) -> String {
    const V: [&str; 6] = ["info", "violet", "teal", "warning", "positive", "negative"];
    V[n % V.len()].to_string()
}

pub fn tone_for(n: usize) -> String {
    TONES[n % TONES.len()].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_folder_safe_and_unique() {
        let dir = std::env::temp_dir().join(format!("fonema-test-{}", now()));
        std::fs::create_dir_all(dir.join("the-time-machine")).unwrap();
        assert_eq!(new_id(&dir, "The Time Machine"), "the-time-machine-2");
        assert_eq!(new_id(&dir, "Dom Casmurro: Parte 1"), "dom-casmurro-parte-1");
        assert_eq!(new_id(&dir, "???"), "book");
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn book_round_trips_with_missing_fields() {
        let b: Book = serde_json::from_str(r#"{"id":"x","title":"T"}"#).unwrap();
        assert_eq!(b.status, "downloading");
        assert!(b.find_speakers);
    }
}
