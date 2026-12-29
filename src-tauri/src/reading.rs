//! A book to read without its audio: an EPUB, a PDF or a TXT. The rest of Fonema places everything by time (marks, links, the
//! place, chapters), so the text gets a clock of its own: every word takes the same `WORD` seconds, and a time stands for one
//! word and nothing else. No screen shows these times. When audio comes later, joining.rs moves every time to the audio's.

use crate::align::{self, BookText};
use crate::library::{self, Book, Chapter};
use crate::joining::Way;
use crate::Shared;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

/// Seconds a word takes: two fifths, as (over, under), so that word `i` always starts at the same number.
const WORD: (usize, f64) = (2, 5.0);

fn secs(i: usize) -> f64 {
    (i * WORD.0) as f64 / WORD.1
}

/// What the Add book window shows of a file before it is added.
#[derive(serde::Serialize)]
pub struct FoundText {
    title: String,
    author: String,
    words: usize,
    chapters: usize,
}

#[tauri::command]
pub async fn probe_text(path: String) -> Result<FoundText, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let text = named(Path::new(&path))?;
        let laid = align::lay_out(&text, secs);
        Ok(FoundText { words: laid.words.len(), chapters: laid.chapters.len(), title: text.title, author: text.author })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Adds the file as a book, ready to read at once.
#[tauri::command]
pub async fn add_text_book(app: AppHandle, s: State<'_, Arc<Shared>>, path: String) -> Result<Book, String> {
    let shared = s.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        // read before anything is made: a file that can't be read leaves nothing behind
        let text = named(&path)?;
        let books = shared.books_dir();
        let b = {
            let _g = shared.book_lock.lock().unwrap();
            add(&books, &path, &text)?
        };
        crate::log::book(&b, "added to read, without audio");
        let _ = app.emit("book", b.clone());
        Ok(b)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The text of a file that has no transcript to fall back on, which is what some of the messages say.
pub fn text_of(path: &Path) -> Result<BookText, String> {
    align::book_text(path).map_err(|e| e.replace("; the transcript is kept.", "."))
}

/// The text, with the file's name for a title when it has none.
fn named(path: &Path) -> Result<BookText, String> {
    let mut text = text_of(path)?;
    let title = text.title.trim();
    let title = if title.is_empty() { path.file_stem().map(|n| n.to_string_lossy().replace('_', " ").trim().to_string()).unwrap_or_default() } else { title.to_string() };
    text.title = title.chars().take(200).collect();
    text.author = text.author.trim().chars().take(200).collect();
    if align::norm(&text.words.concat()).is_empty() {
        return Err("No text was found in this file.".into());
    }
    Ok(text)
}

pub fn add(books: &Path, path: &Path, text: &BookText) -> Result<Book, String> {
    let id = library::new_id(books, &text.title);
    let dir = library::book_dir(books, &id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let made = (|| {
        let text_file = crate::formats::bring(path, &dir)?;
        let (duration, chapters) = save(books, &id, text)?;
        let (created_at, tone) = library::next_place(books);
        let b = Book {
            title: text.title.clone(),
            author: text.author.clone(),
            cover: save_cover(&dir, text),
            text_only: true,
            text_file,
            duration,
            chapters,
            transcribed_to: duration,
            gaps_to: duration,
            progress: 1.0,
            status: "ready".into(),
            find_speakers: false,
            first_opened: true,
            compressed: true,
            created_at,
            tone,
            id: id.clone(),
            ..Default::default()
        };
        // last: until it is there, the folder is no book
        library::save_book(books, &b)?;
        Ok(b)
    })();
    if made.is_err() {
        // the folder was made just now, for this book only
        let _ = std::fs::remove_dir_all(&dir);
    }
    made
}

/// Saves the words on their clock, what is known about them, and the EPUB's pages; returns how long the book is and its chapters.
fn save(books: &Path, id: &str, text: &BookText) -> Result<(f64, Vec<Chapter>), String> {
    let dir = library::book_dir(books, id);
    let laid = align::lay_out(text, secs);
    library::save_words(books, id, &laid.words)?;
    if let Some(look) = &text.look {
        crate::epub::save(&dir, look)?;
    }
    library::write_atomic(&dir.join("words.guessed.json"), &align::known(&laid, text).to_string())?;
    Ok((secs(laid.words.len()), laid.chapters))
}

/// Lays the book out again from its file, after a change in how that is done (`MATCH_V`, `LOOK_V`).
pub fn again(app: &AppHandle, s: &Shared, b: &Book) {
    let books = s.books_dir();
    let laid = {
        let _g = s.book_lock.lock().unwrap();
        lay(&books, &b.id)
    };
    match laid {
        Ok(b) => {
            crate::log::book(&b, "laid out again");
            let _ = app.emit("words-reset", b.id.clone());
            let _ = app.emit("book", b);
        }
        // what was there stays
        Err(e) => crate::log::book(b, &format!("not laid out again: {e}")),
    }
}

/// A word more or fewer than before moves the clock of all that follow it, so the marks and the place go along with their words.
fn lay(books: &Path, id: &str) -> Result<Book, String> {
    let dir = library::book_dir(books, id);
    let mut b = library::load_book(books, id)?;
    let text = text_of(&dir.join(&b.text_file))?;
    let old = library::load_words(books, id)?;
    let new = align::lay_out(&text, secs);
    let same = old.iter().map(|w| &w.0).eq(new.words.iter().map(|w| &w.0));
    // the old words on the new text, as if they had been heard at their times
    let way = if same { None } else { align::align(&old, &text.words, &[], &text.paras, &text.notes).and_then(|m| Way::new(m.words, m.runs, new.words, &new.runs)) };
    let (duration, chapters) = save(books, id, &text)?;
    (b.duration, b.transcribed_to, b.gaps_to, b.chapters) = (duration, duration, duration, chapters);
    if let Some(way) = &way {
        b.marks = way.marks(&b.marks);
        b.position = way.time(b.position);
        if b.read_at > 0.0 {
            b.read_at = way.time(b.read_at);
        }
    }
    library::save_book(books, &b)?;
    if way.is_some() {
        // the newest place of all, so one another device made on the old clock doesn't win
        crate::place::note(&dir, true, Some(b.position), (b.read_at > 0.0).then_some(b.read_at), None, false)?;
    }
    Ok(b)
}

/// Saves the EPUB's cover beside the book as cover.<ext>; returns its file name, or nothing without one.
pub fn save_cover(dir: &Path, text: &BookText) -> String {
    let Some((bytes, ext)) = &text.cover else { return String::new() };
    let name = format!("cover.{ext}");
    std::fs::write(dir.join(&name), bytes).map(|_| name).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(paras: &[&str], marks: &[(usize, &str)]) -> BookText {
        let mut b = BookText { title: "The Whale".into(), marks: marks.iter().map(|(i, t)| (*i, t.to_string())).collect(), ..Default::default() };
        for p in paras {
            b.paras.push(b.words.len());
            b.words.extend(p.split(' ').map(String::from));
        }
        b
    }

    #[test]
    fn a_time_is_a_word_number_and_notes_stay_out() {
        let mut b = text(&["Call me Ishmael.", "1 Not his name.", "Some years ago"], &[]);
        b.notes = vec![(3, 7)];
        let m = align::lay_out(&b, secs);
        assert_eq!(m.words.iter().map(|w| w.0.as_str()).collect::<Vec<_>>(), ["Call", "me", "Ishmael.", "Some", "years", "ago"]);
        assert_eq!((m.paras.clone(), m.runs.clone()), (vec![0, 3], vec![(0, 0, 3), (3, 7, 3)]));
        assert!(m.words.windows(2).all(|p| p[0].2 == p[1].1));
        // the clock never drifts, however long the book
        assert!((0..2_000_000).all(|i| (secs(i) / secs(1)).round() as usize == i));
        // a book without printed pages gets counted ones, also from a TXT
        let k = align::known(&m, &b);
        assert_eq!((&k["pages"], &k["pagesEst"]), (&serde_json::json!([[0, "1"]]), &serde_json::json!(true)));
    }

    #[test]
    fn the_contents_become_chapters() {
        let long = "w ".repeat(60).trim_end().to_string();
        let chapters = |marks: &[(usize, &str)], notes: &[(usize, usize)]| {
            let mut b = text(&[long.as_str(); 5], marks);
            b.notes = notes.to_vec();
            align::lay_out(&b, secs).chapters.into_iter().map(|c| ((c.start / secs(1)).round() as usize, c.title)).collect::<Vec<_>>()
        };
        let named = |c: &[(usize, &str)]| c.iter().map(|(i, t)| (*i, t.to_string())).collect::<Vec<_>>();
        // a cover without words, a part that opens with its first chapter, and the notes at the end
        assert_eq!(chapters(&[(0, "Cover"), (0, "Title page"), (60, "Part One"), (62, "1"), (120, "2"), (240, "Notes")], &[(240, 300)]), named(&[(0, "Title page"), (60, "Part One · 1"), (120, "2")]));
        assert_eq!(chapters(&[(0, "Dedication"), (10, "Chapter 1"), (120, "Chapter 2")], &[]), named(&[(0, "Chapter 1"), (120, "Chapter 2")]));
        assert_eq!(chapters(&[(120, "Chapter 1")], &[]), named(&[(0, "The Whale"), (120, "Chapter 1")]));
        assert_eq!(chapters(&[(60, "The Whale"), (120, "Chapter 1")], &[]), named(&[(0, "The Whale"), (120, "Chapter 1")]));
        assert_eq!(chapters(&[(0, "Start")], &[]), vec![]);
        assert_eq!(chapters(&[], &[]), vec![]);
    }

    #[test]
    fn a_file_becomes_a_book_or_leaves_nothing() {
        let books = std::env::temp_dir().join(format!("fonema-reading-{}", std::process::id()));
        std::fs::create_dir_all(&books).unwrap();
        let file = books.join("moby_dick.TXT");
        std::fs::write(&file, "Call me Ishmael.\n\nSome years ago").unwrap();
        let t = named(&file).unwrap();
        assert_eq!(t.title, "moby dick");
        let b = add(&books, &file, &t).unwrap();
        assert_eq!((b.text_file.as_str(), b.status.as_str(), b.duration, b.text_only), ("book.txt", "ready", secs(6), true));
        assert_eq!(library::load_words(&books, &b.id).unwrap().len(), 6);
        assert!(library::list_books(&books)[0].text_only);
        // gone from where it was picked by the time it is copied
        assert!(add(&books, &books.join("gone.txt"), &t).unwrap_err().starts_with("Couldn’t copy the book text"));
        assert_eq!(library::list_books(&books).len(), 1);
        assert!(!books.join("moby-dick-2").exists());
        std::fs::write(&file, " \n* * *\n").unwrap();
        assert_eq!(named(&file).map(|_| ()).unwrap_err(), "No text was found in this file.");
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn laid_out_again_marks_and_the_place_keep_their_words() {
        let books = std::env::temp_dir().join(format!("fonema-again-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&books);
        std::fs::create_dir_all(&books).unwrap();
        let file = books.join("tale.txt");
        let story: Vec<String> = (0..300).map(|i| format!("w{i}x{}", i * 7)).collect();
        std::fs::write(&file, story.join(" ")).unwrap();
        // an older Fonema took ten numbers in the margin for words of the book
        let mut old = story.clone();
        (0..10).for_each(|i| old.insert(50 + i, format!("{}", 1000 + i)));
        let b = add(&books, &file, &BookText { title: "Tale".into(), words: old.clone(), paras: vec![0], ..Default::default() }).unwrap();
        let mark = |id: &str, kind: &str, i: usize, n: usize| crate::marks::Mark { id: id.into(), kind: kind.into(), t0: secs(i), t1: secs(i + n), text: old[i..i + n.max(1)].join(" "), ..Default::default() };
        let marks = vec![mark("a", "highlight", 20, 5), mark("margin", "bookmark", 52, 0), mark("b", "highlight", 110, 4), mark("c", "bookmark", 200, 0)];
        library::save_book(&books, &Book { marks, read_at: secs(150), ..b.clone() }).unwrap();
        crate::place::note(&library::book_dir(&books, &b.id), true, Some(secs(260)), None, None, false).unwrap();

        let again = lay(&books, &b.id).unwrap();
        assert_eq!(again.duration, secs(300));
        let words = library::load_words(&books, &b.id).unwrap();
        let at = |t: f64| words.iter().find(|w| (w.1 - t).abs() < 0.001).map(|w| w.0.clone()).unwrap_or_default();
        let got = library::load_book(&books, &b.id).unwrap();
        // the one in the margin goes to the word after it
        assert_eq!(got.marks.iter().map(|m| (m.id.as_str(), at(m.t0))).collect::<Vec<_>>(), [("a", story[20].clone()), ("margin", story[50].clone()), ("b", story[100].clone()), ("c", story[190].clone())]);
        assert_eq!((got.marks[0].t1, got.marks[2].t1), (secs(25), secs(104)));
        assert_eq!((at(got.position), at(got.read_at)), (story[250].clone(), story[140].clone()));
        // with nothing changed in the text, nothing moves
        let same = lay(&books, &b.id).unwrap();
        assert_eq!((same.marks, same.position, same.read_at), (got.marks, got.position, got.read_at));
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn a_book_with_audio_says_nothing_of_it() {
        assert!(!serde_json::to_string(&Book::default()).unwrap().contains("textOnly"));
    }

    /// FONEMA_TEXT=<file> FONEMA_BOOKS=<books folder> cargo test real_text -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_text() {
        let path = PathBuf::from(std::env::var("FONEMA_TEXT").unwrap());
        let from = std::time::Instant::now();
        let t = named(&path).unwrap();
        println!("{:?} by {:?}: {} words, {} paragraphs, {} contents, {} notes, read in {:?}", t.title, t.author, t.words.len(), t.paras.len(), t.marks.len(), t.notes.len(), from.elapsed());
        let b = add(Path::new(&std::env::var("FONEMA_BOOKS").unwrap()), &path, &t).unwrap();
        println!("{} in {:?}, cover {:?}", b.id, from.elapsed(), b.cover);
        b.chapters.iter().for_each(|c| println!("  {:>7.0} {}", c.start / secs(1), c.title));
    }
}
