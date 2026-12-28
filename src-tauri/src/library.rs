use crate::mark_files::Gone;
use crate::marks::{self, Mark, OldBookmark};
use serde::{Deserialize, Serialize};
use std::io::Write;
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

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub site: String,
    pub source: String,
    /// A podcast episode's audio type and picture, from its feed (feed.rs); empty for anything else.
    pub ext: String,
    pub art: String,
    /// The files a book is put together from (parts.rs), in book order; none for a book that is one file.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub parts: Vec<crate::parts::Part>,
    pub audio: String,
    pub text_file: String,
    /// A book to read, with no audio (reading.rs): its words are the text file's, on a made-up clock. Said outright, never
    /// guessed from an empty `audio`, which a book has while it downloads too.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub text_only: bool,
    /// Audio on its way into a book that had none: that book's id (joining.rs). Until it is whole it is no book to show.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub joins: String,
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
    /// How far the speech the engine skips was heard again (worker.py). A book transcribed before 2026-12-25 starts at 0
    /// and gets it once, when nothing else is queued; `gap_words` counts what that added.
    pub gaps_to: f64,
    pub gap_words: usize,
    pub voices: Vec<Voice>,
    pub show_names: String,
    pub layout: String,
    pub first_opened: bool,
    pub start_at: f64,
    pub position: f64,
    /// Where Read mode left off (the place line's start, seconds); 0 = none. Listen offers to go on from it when it is ahead.
    pub read_at: f64,
    /// The speed it is read at, 1.25 = a quarter faster; 0 = none yet (`speed` is the transcription's).
    #[serde(skip_serializing_if = "is_zero")]
    pub rate: f64,
    /// Bookmarks and highlights, in book order (marks.rs).
    pub marks: Vec<Mark>,
    /// Marks removed, and when: another device may still hold one (mark_files.rs).
    #[serde(skip_serializing_if = "Gone::is_empty")]
    pub gone: Gone,
    /// Until 2026-12-23: read once, turned into marks, never written again.
    #[serde(skip_serializing)]
    pub bookmarks: Vec<OldBookmark>,
    /// What was changed by hand of "title", "author" and "cover": a book text matched later leaves it (details.rs).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub edited: Vec<String>,
    /// The collection it is kept in, by name; empty = none. A collection is nothing but its books' names for it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub collection: String,
    /// Its tags, as typed, without the "#".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    /// Some(true): read to its end once, or marked so by hand. Some(false): its place is at the end, and the owner said it
    /// isn't finished. None: neither (`settle_finished`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished: Option<bool>,
    /// When it was finished (seconds since 1970); 0 = not known: before 2026-12-28 it wasn't noted.
    #[serde(skip_serializing_if = "is_none")]
    pub finished_at: u64,
    /// The reader's own grade, in half stars (1 to 10; 0 = none), and what they wrote about the book.
    #[serde(skip_serializing_if = "is_no_grade")]
    pub grade: u8,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub review: String,
    /// The title of the other edition read beside it (editions.rs); empty = none.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub edition: String,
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

/// How close to the end is the end: credits and a shop's notice come after the last words.
const LAST: f64 = 120.0;

impl Book {
    fn at_end(&self) -> bool {
        self.duration > 0.0 && self.duration - self.position <= LAST.min(self.duration * 0.05)
    }

    /// A book is finished by itself when its place gets to the end, on any device, and stays so when it is started again.
    /// "Not finished" said there holds until the place leaves the end. `at`: when the place was made.
    pub fn settle_finished(&mut self, at: u64) {
        match (self.finished, self.at_end()) {
            (None, true) => (self.finished, self.finished_at) = (Some(true), at),
            (Some(false), false) => self.finished = None,
            _ => {}
        }
    }

    /// Finished, or not, said by hand.
    pub fn say_finished(&mut self, done: bool) {
        if done && self.finished != Some(true) {
            self.finished_at = now();
        } else if !done {
            self.finished_at = 0;
        }
        self.finished = Some(done);
    }

    /// A grade and a review as they are saved. A book that has either is finished: that is when it is given.
    pub fn say_review(&mut self, grade: u8, review: &str) {
        self.grade = grade.min(10);
        self.review = review.trim().to_string();
        if self.grade > 0 || !self.review.is_empty() {
            self.say_finished(true);
        }
    }
}

/// Tags as they are saved: no "#", no doubles whatever their capitals.
pub fn tidy_tags(tags: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for t in tags {
        let t: String = t.trim().trim_start_matches('#').split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect();
        if !t.is_empty() && !out.iter().any(|o| o.to_lowercase() == t.to_lowercase()) {
            out.push(t);
        }
    }
    out
}

fn is_no_grade(x: &u8) -> bool {
    *x == 0
}

fn is_zero(x: &f64) -> bool {
    *x == 0.0
}

pub fn is_none(x: &u64) -> bool {
    *x == 0
}

impl Default for Book {
    fn default() -> Self {
        Book {
            id: String::new(),
            title: String::new(),
            author: String::new(),
            site: String::new(),
            source: String::new(),
            ext: String::new(),
            art: String::new(),
            parts: vec![],
            audio: String::new(),
            text_file: String::new(),
            text_only: false,
            joins: String::new(),
            duration: 0.0,
            chapters: vec![],
            language: "auto".into(),
            find_speakers: true,
            wait_all: false,
            status: "downloading".into(),
            error: String::new(),
            progress: 0.0,
            transcribed_to: 0.0,
            gaps_to: 0.0,
            gap_words: 0,
            voices: vec![],
            show_names: "change".into(),
            layout: "lines".into(),
            first_opened: false,
            start_at: 0.0,
            position: 0.0,
            read_at: 0.0,
            rate: 0.0,
            marks: vec![],
            gone: Gone::new(),
            bookmarks: vec![],
            opened_at: 0,
            created_at: 0,
            text_share: 0.0,
            text_note: String::new(),
            speed: 0.0,
            edited: vec![],
            collection: String::new(),
            tags: vec![],
            finished: None,
            finished_at: 0,
            grade: 0,
            review: String::new(),
            edition: String::new(),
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
    // on the disk before it takes the old file's place: after a power cut the new name could stand for an empty file
    std::fs::File::create(&tmp).and_then(|mut f| f.write_all(text.as_bytes()).and_then(|_| f.sync_all())).map_err(|e| e.to_string())?;
    while_held(|| std::fs::rename(&tmp, path)).map_err(|e| e.to_string())
}

/// Moves a file within the books folder, over the one that is there.
pub fn move_file(from: &Path, to: &Path) -> Result<(), String> {
    while_held(|| std::fs::rename(from, to)).map_err(|e| e.to_string())
}

/// A sync, backup or antivirus program holds a file for a moment: try again for up to half a second.
fn while_held<T>(mut f: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    for _ in 0..10 {
        match f() {
            // Windows: access denied, sharing violation, lock violation
            Err(e) if cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33)) => std::thread::sleep(std::time::Duration::from_millis(50)),
            r => return r,
        }
    }
    f()
}

/// Reads a file that is about to be changed and written again. Only a missing one counts as empty: one that can't be read, or
/// isn't whole, is an error, because writing it again from nothing would lose what it holds.
pub fn read_kept<T: serde::de::DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    match text_of(path)? {
        Some(t) => serde_json::from_str(&t).map_err(|e| format!("Couldn’t read one of this book’s files: {} {e}", path.file_name().unwrap_or_default().to_string_lossy())),
        None => Ok(T::default()),
    }
}

/// What a file holds, once no other program holds it; none when it isn't there.
pub fn text_of(path: &Path) -> Result<Option<String>, String> {
    match while_held(|| std::fs::read_to_string(path)) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn book_dir(books: &Path, id: &str) -> PathBuf {
    books.join(id)
}

pub fn load_book(books: &Path, id: &str) -> Result<Book, String> {
    let mut b = own_book(books, id)?;
    let dir = book_dir(books, id);
    crate::mark_files::apply(&dir, &mut b);
    crate::place::apply(&dir, &mut b);
    Ok(b)
}

/// The book as book.json alone has it, without what other devices wrote beside it.
pub fn own_book(books: &Path, id: &str) -> Result<Book, String> {
    let s = while_held(|| std::fs::read_to_string(book_dir(books, id).join("book.json"))).map_err(|e| e.to_string())?;
    let mut b: Book = serde_json::from_str(&s).map_err(|e| e.to_string())?;
    // a copied folder says inside that it is the first one: what is done to it would be done to the other
    b.id = id.to_string();
    let old = std::mem::take(&mut b.bookmarks);
    marks::adopt(&mut b.marks, old);
    Ok(b)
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
        .filter(|b| b.status != "removed" && !is_removed(books, &b.id))
        .collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out
}

/// One empty file per removed book whose folder isn't in the Recycle Bin yet. It sits outside the book's folder, so a book
/// restored from the bin comes back as it was; until 2026-12-23 book.json itself said "removed" and a restored book stayed
/// hidden, then went back to the bin at the next start.
const REMOVED: &str = ".removed";

pub fn is_removed(books: &Path, id: &str) -> bool {
    books.join(REMOVED).join(id).exists()
}

pub fn mark_removed(books: &Path, id: &str) -> Result<(), String> {
    let dir = books.join(REMOVED);
    std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(dir.join(id), "")).map_err(|e| e.to_string())
}

pub fn unmark_removed(books: &Path, id: &str) {
    let dir = books.join(REMOVED);
    let _ = std::fs::remove_file(dir.join(id));
    // only goes when empty
    let _ = std::fs::remove_dir(dir);
}

/// Sends a removed book's folder to the Recycle Bin and forgets the mark; an error means a file is still busy.
pub fn recycle_book(books: &Path, id: &str) -> Result<(), String> {
    recycle(&book_dir(books, id))?;
    unmark_removed(books, id);
    Ok(())
}

/// Removed books whose folder is still there (a file was busy when they were removed).
pub fn removed_books(books: &Path) -> Vec<String> {
    let marked = std::fs::read_dir(books.join(REMOVED)).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned());
    let old = std::fs::read_dir(books)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| load_book(books, &e.file_name().to_string_lossy()).ok())
        .filter(|b| b.status == "removed")
        .map(|b| b.id);
    marked.chain(old).collect()
}

/// Sends a folder or file to the Recycle Bin, so it can still be brought back.
pub fn recycle(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let ok = crate::media::cmd("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg("$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; $p = $env:FONEMA_RECYCLE; if ([IO.Directory]::Exists($p)) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }")
        .env("FONEMA_RECYCLE", path)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if ok && !path.exists() {
        Ok(())
    } else {
        Err("A file is busy.".into())
    }
}

/// A book's words, to change them and save them again.
pub fn load_words(books: &Path, id: &str) -> Result<Vec<Word>, String> {
    read_kept(&book_dir(books, id).join("words.json"))
}

pub fn save_words(books: &Path, id: &str, words: &[Word]) -> Result<(), String> {
    let json = serde_json::to_string(words).map_err(|e| e.to_string())?;
    write_atomic(&book_dir(books, id).join("words.json"), &json)
}

/// When a new book was added and its tone, after the books there already. Episodes added in one go come within a second, and the
/// queue goes by this.
pub fn next_place(books: &Path) -> (u64, String) {
    let all = list_books(books);
    (now().max(all.iter().map(|b| b.created_at).max().unwrap_or(0) + 1), tone_for(all.len()))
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
    fn a_copied_folder_is_a_book_of_its_own() {
        let books = std::env::temp_dir().join(format!("fonema-copied-{}", std::process::id()));
        save_book(&books, &Book { id: "dune".into(), status: "ready".into(), ..Default::default() }).unwrap();
        std::fs::create_dir_all(books.join("dune - Copy")).unwrap();
        std::fs::copy(books.join("dune").join("book.json"), books.join("dune - Copy").join("book.json")).unwrap();
        let mut ids: Vec<String> = list_books(&books).into_iter().map(|b| b.id).collect();
        ids.sort();
        assert_eq!(ids, ["dune", "dune - Copy"]);
        mark_removed(&books, "dune - Copy").unwrap();
        assert_eq!(list_books(&books).into_iter().map(|b| b.id).collect::<Vec<_>>(), ["dune"]);
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn only_a_missing_file_counts_as_empty() {
        let dir = std::env::temp_dir().join(format!("fonema-kept-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("dune")).unwrap();
        assert_eq!(load_words(&dir, "dune"), Ok(vec![]));
        let file = dir.join("dune").join("words.json");
        for broken in ["", "\0\0\0\0", "[[\"half\",1"] {
            std::fs::write(&file, broken).unwrap();
            assert!(load_words(&dir, "dune").unwrap_err().starts_with("Couldn’t read one of this book’s files: words.json "), "{broken:?}");
        }
        std::fs::remove_dir_all(dir).ok();
    }

    /// As a sync or antivirus program does: nobody else gets at the file until it is let go.
    #[cfg(windows)]
    #[test]
    fn a_held_file_is_waited_for_and_never_taken_as_empty() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = std::env::temp_dir().join(format!("fonema-held-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("dune")).unwrap();
        let words = vec![("Arrakis".to_string(), 0.0, 0.5, 0)];
        save_words(&dir, "dune", &words).unwrap();
        let hold = || std::fs::OpenOptions::new().read(true).share_mode(0).open(dir.join("dune").join("words.json")).unwrap();
        let held = hold();
        assert!(load_words(&dir, "dune").unwrap_err().contains("os error 32"));
        assert!(save_words(&dir, "dune", &[]).is_err());
        drop(held);
        assert_eq!(load_words(&dir, "dune"), Ok(words.clone()));
        let for_a_moment = |then: &dyn Fn()| {
            let held = hold();
            let letting_go = std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(120));
                drop(held);
            });
            then();
            letting_go.join().unwrap();
        };
        for_a_moment(&|| assert_eq!(load_words(&dir, "dune"), Ok(words.clone())));
        for_a_moment(&|| save_words(&dir, "dune", &[]).unwrap());
        assert_eq!(load_words(&dir, "dune"), Ok(vec![]));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_collection_is_kept_and_an_old_book_has_none() {
        let old: Book = serde_json::from_str(r#"{"id":"dune"}"#).unwrap();
        assert_eq!(old.collection, "");
        assert!(!serde_json::to_string(&old).unwrap().contains("collection"));
        let kept = serde_json::to_string(&Book { collection: "Dune saga".into(), ..old }).unwrap();
        assert_eq!(serde_json::from_str::<Book>(&kept).unwrap().collection, "Dune saga");
    }

    #[test]
    fn a_removed_book_leaves_the_list_and_can_come_back() {
        let books = std::env::temp_dir().join(format!("fonema-removed-{}", std::process::id()));
        save_book(&books, &Book { id: "dune".into(), status: "ready".into(), ..Default::default() }).unwrap();
        mark_removed(&books, "dune").unwrap();
        assert!(list_books(&books).is_empty());
        assert_eq!(removed_books(&books), vec!["dune".to_string()]);
        // what the folder holds when it goes to the bin is what a restore brings back
        assert_eq!(load_book(&books, "dune").unwrap().status, "ready");
        recycle_book(&books, "dune").unwrap();
        assert!(!book_dir(&books, "dune").exists());
        assert!(removed_books(&books).is_empty());
        save_book(&books, &Book { id: "dune".into(), status: "ready".into(), ..Default::default() }).unwrap();
        assert_eq!(list_books(&books).len(), 1);
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn recycles_a_single_file() {
        let f = std::env::temp_dir().join(format!("fonema-recycle-{}.json", std::process::id()));
        std::fs::write(&f, "{}").unwrap();
        recycle(&f).unwrap();
        assert!(!f.exists());
    }

    #[test]
    fn book_round_trips_with_missing_fields() {
        let b: Book = serde_json::from_str(r#"{"id":"x","title":"T"}"#).unwrap();
        assert_eq!(b.status, "downloading");
        assert!(b.find_speakers);
    }

    #[test]
    fn a_review_finishes_the_book_and_goes_without_a_trace() {
        let mut b = Book::default();
        b.say_review(0, "  ");
        assert_eq!((b.finished, b.finished_at), (None, 0));
        b.say_review(14, " Slow start, great end.\n");
        assert_eq!((b.grade, b.review.as_str(), b.finished), (10, "Slow start, great end.", Some(true)));
        assert!(b.finished_at > 0);
        // taken back: what is finished stays so
        b.say_review(0, "");
        assert_eq!(b.finished, Some(true));
        let json = serde_json::to_string(&b).unwrap();
        assert!(!json.contains("grade") && !json.contains("review") && json.contains("finishedAt"));
    }

    #[test]
    fn finished_by_itself_and_by_hand() {
        let mut b = Book { duration: 36000.0, position: 35000.0, ..Default::default() };
        b.settle_finished(5);
        assert_eq!((b.finished, b.finished_at), (None, 0));
        b.position = 35900.0;
        b.settle_finished(6);
        assert_eq!((b.finished, b.finished_at), (Some(true), 6));
        // started again: read once is read
        b.position = 10.0;
        b.settle_finished(7);
        assert_eq!((b.finished, b.finished_at), (Some(true), 6));
        // said again by hand, the day stays
        b.say_finished(true);
        assert_eq!(b.finished_at, 6);
        b.say_finished(false);
        assert_eq!((b.finished, b.finished_at), (Some(false), 0));
        // "Not finished" at the end holds there, and the next time through counts again
        (b.position, b.finished) = (35990.0, Some(false));
        b.settle_finished(0);
        assert_eq!(b.finished, Some(false));
        b.position = 10.0;
        b.settle_finished(0);
        assert_eq!(b.finished, None);
        // a short one is not at its end from the start, and one with no length yet never is
        let mut short = Book { duration: 90.0, position: 0.0, ..Default::default() };
        short.settle_finished(0);
        let mut none = Book::default();
        none.settle_finished(0);
        assert_eq!((short.finished, none.finished), (None, None));
    }

    #[test]
    fn tags_are_tidied() {
        let t = |v: &[&str]| tidy_tags(v.iter().map(|x| x.to_string()).collect());
        assert_eq!(t(&["  #to  sleep ", "Classics", "classics", "#", ""]), ["to sleep", "Classics"]);
    }
}
