//! Another edition of a book, read beside it (docs/editions.md): a translation, or the original. Its words are read once from
//! its file and kept as `edition.json` in the book's folder; the reader pairs its sentences with the book's
//! (src/reader/domain/editions.ts) and keeps what it found in `edition.pairs.json`.

use crate::align::{book_text, BookText};
use crate::library::{self, Book};
use crate::{jobs, Shared};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{ipc::Response, AppHandle, State};

const FILE: &str = "edition.json";
const PAIRS: &str = "edition.pairs.json";

fn dir(s: &State<'_, Arc<Shared>>, id: &str) -> PathBuf {
    library::book_dir(&s.books_dir(), id)
}

/// Reads the file and makes it the book's other edition, in place of the one it had.
#[tauri::command]
pub async fn set_edition(app: AppHandle, s: State<'_, Arc<Shared>>, id: String, path: String) -> Result<Book, String> {
    let (dir, shared) = (dir(&s, &id), s.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let title = read(Path::new(&path), &dir)?;
        jobs::update_book(&app, &shared, &id, |b| b.edition = title)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn drop_edition(app: AppHandle, s: State<'_, Arc<Shared>>, id: String) -> Result<Book, String> {
    let dir = dir(&s, &id);
    let _ = std::fs::remove_file(dir.join(PAIRS));
    let _ = std::fs::remove_file(dir.join(FILE));
    jobs::update_book(&app, &s, &id, |b| b.edition = String::new())
}

/// The other edition as saved, or null.
#[tauri::command]
pub async fn get_edition(s: State<'_, Arc<Shared>>, id: String) -> Result<Response, String> {
    Ok(json(dir(&s, &id).join(FILE)))
}

/// How its sentences go with the book's, as last saved, or null.
#[tauri::command]
pub async fn get_edition_pairs(s: State<'_, Arc<Shared>>, id: String) -> Result<Response, String> {
    Ok(json(dir(&s, &id).join(PAIRS)))
}

#[tauri::command]
pub async fn save_edition_pairs(s: State<'_, Arc<Shared>>, id: String, pairs: serde_json::Value) -> Result<(), String> {
    let dir = dir(&s, &id);
    // the edition can be gone by the time they are ready; and the phone leaves the shared folder as it is
    if crate::place::PHONE || !dir.join(FILE).exists() {
        return Ok(());
    }
    library::write_atomic(&dir.join(PAIRS), &pairs.to_string())
}

fn json(file: PathBuf) -> Response {
    // JSON already: it goes over as it is, and the page gets it parsed
    Response::new(std::fs::read_to_string(file).unwrap_or_else(|_| "null".into()))
}

/// Saves the words of the file into the book's folder; returns the edition's title.
fn read(path: &Path, dir: &Path) -> Result<String, String> {
    // these messages end for a book text that is matched to the audio
    let text = book_text(path).map_err(|e| e.replace("; the transcript is kept.", "."))?;
    let name = path.file_stem().map(|n| n.to_string_lossy().trim().to_string()).unwrap_or_default();
    let title = if text.title.trim().is_empty() { name } else { text.title.trim().to_string() };
    let title: String = title.chars().take(200).collect();
    let (words, paras) = without_notes(&text);
    if words.len() < 50 {
        return Err("No text was found in this file.".into());
    }
    let out = serde_json::json!({ "title": title, "author": text.author.trim(), "words": words, "paras": paras });
    let _ = std::fs::remove_file(dir.join(PAIRS));
    library::write_atomic(&dir.join(FILE), &out.to_string())?;
    Ok(if title.is_empty() { "?".into() } else { title })
}

/// The running text: footnotes stand at the end of a chapter or the book, where nothing of the other text goes with them.
fn without_notes(t: &BookText) -> (Vec<&str>, Vec<usize>) {
    let mut out = Vec::with_capacity(t.words.len());
    let mut paras = Vec::with_capacity(t.paras.len());
    let (mut notes, mut starts) = (t.notes.iter().peekable(), t.paras.iter().peekable());
    for (i, w) in t.words.iter().enumerate() {
        while notes.next_if(|n| n.1 <= i).is_some() {}
        let mut opens = false;
        while starts.next_if(|p| **p <= i).is_some() {
            opens = true;
        }
        if notes.peek().is_some_and(|n| n.0 <= i) {
            continue;
        }
        if opens {
            paras.push(out.len());
        }
        out.push(w.as_str());
    }
    (out, paras)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(words: &str, paras: &[usize], notes: &[(usize, usize)]) -> BookText {
        BookText { words: words.split(' ').map(String::from).collect(), paras: paras.to_vec(), notes: notes.to_vec(), ..Default::default() }
    }

    #[test]
    fn notes_stay_out_and_paragraphs_keep_their_words() {
        let t = text("one two note a note three four last note", &[0, 2, 5, 6, 7], &[(2, 5), (7, 9)]);
        let (words, paras) = without_notes(&t);
        assert_eq!(words, ["one", "two", "three", "four"]);
        assert_eq!(paras, [0, 2, 3]);
        assert_eq!(without_notes(&text("a b", &[], &[])), (vec!["a", "b"], vec![]));
    }

    #[test]
    fn a_file_becomes_the_edition_and_its_old_pairs_go() {
        let dir = std::env::temp_dir().join(format!("fonema-edition-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("Dom Casmurro.txt");
        std::fs::write(&src, format!("{}\n\nUm novo parágrafo.", "palavra ".repeat(60))).unwrap();
        std::fs::write(dir.join(PAIRS), "{}").unwrap();
        assert_eq!(read(&src, &dir).unwrap(), "Dom Casmurro");
        let e: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join(FILE)).unwrap()).unwrap();
        assert_eq!((e["words"].as_array().unwrap().len(), &e["paras"]), (63, &serde_json::json!([0, 60])));
        assert!(!dir.join(PAIRS).exists());
        std::fs::write(&src, "too short").unwrap();
        assert_eq!(read(&src, &dir).unwrap_err(), "No text was found in this file.");
        // a file that can't be used leaves the edition there was
        assert!(dir.join(FILE).exists());
        std::fs::remove_dir_all(dir).ok();
    }
}
