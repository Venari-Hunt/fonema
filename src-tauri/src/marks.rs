//! Marks: bookmarks and highlights of one book, kept in book.json. A mark is anchored by time and carries a copy of its
//! words, never word numbers: a book text match or a sync fix rewrites the words, and the marks must outlive both
//! (src/reader/domain/marks.ts finds the words again).

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Mark {
    pub id: String,
    /// bookmark | highlight
    pub kind: String,
    /// First word's start and last word's end, seconds. A bookmark holds a moment: both are the same.
    pub t0: f64,
    pub t1: f64,
    /// Id of one of the reader's labels; empty, or a label removed since, means no label.
    pub label: String,
    pub note: String,
    pub text: String,
    /// When it was made (seconds since 1970); 0 for bookmarks from before 2026-12-23, which never kept it.
    pub made: u64,
}

/// What bookmarks were until 2026-12-23: only read, to turn them into marks.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct OldBookmark {
    pub t: f64,
    pub text: String,
}

/// Old bookmarks as marks. The ids come from place and time, not from a clock or chance: a book is read many times before
/// anything saves it, and a mark must have the same id each time.
pub fn adopt(marks: &mut Vec<Mark>, old: Vec<OldBookmark>) {
    for (i, b) in old.into_iter().enumerate() {
        let id = format!("b{i}-{}", (b.t * 1000.0).round() as i64);
        if !marks.iter().any(|m| m.id == id) {
            marks.push(Mark { id, kind: "bookmark".into(), t0: b.t, t1: b.t, text: b.text, ..Default::default() });
        }
    }
    sort(marks);
}

fn sort(marks: &mut [Mark]) {
    marks.sort_by(|a, b| a.t0.total_cmp(&b.t0));
}

/// Adds a mark, or replaces the one with its id. One at a time, so a page with an older list can't undo another change.
pub fn put(marks: &mut Vec<Mark>, mut m: Mark) -> Result<(), String> {
    let sane = m.t0.is_finite() && m.t1.is_finite() && m.t0 >= 0.0 && m.t1 >= m.t0;
    if m.id.is_empty() || !sane || !["bookmark", "highlight"].contains(&m.kind.as_str()) {
        return Err("This mark couldn't be saved.".into());
    }
    match marks.iter_mut().find(|x| x.id == m.id) {
        Some(old) => {
            m.made = old.made;
            *old = m;
        }
        None => {
            if m.made == 0 {
                m.made = crate::library::now();
            }
            marks.push(m);
        }
    }
    sort(marks);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{self, Book};

    fn mark(id: &str, t0: f64) -> Mark {
        Mark { id: id.into(), kind: "highlight".into(), t0, t1: t0 + 1.0, ..Default::default() }
    }

    #[test]
    fn old_bookmarks_become_marks_and_stay_so() {
        let books = std::env::temp_dir().join(format!("fonema-marks-{}", std::process::id()));
        std::fs::create_dir_all(books.join("x")).unwrap();
        let file = books.join("x").join("book.json");
        std::fs::write(&file, r#"{"id":"x","title":"T","bookmarks":[{"t":12.5,"text":"it was the best"},{"t":3,"text":"of times"}]}"#).unwrap();
        let first = library::load_book(&books, "x").unwrap();
        assert_eq!(first.marks.iter().map(|m| (m.t0, m.text.as_str(), m.kind.as_str())).collect::<Vec<_>>(), [(3.0, "of times", "bookmark"), (12.5, "it was the best", "bookmark")]);
        assert_eq!(library::load_book(&books, "x").unwrap().marks, first.marks);
        // saved once, the old list is gone and nothing is adopted twice, also after a mark is removed
        let mut b = first;
        b.marks.remove(0);
        library::save_book(&books, &b).unwrap();
        assert!(!std::fs::read_to_string(&file).unwrap().contains("bookmarks"));
        assert_eq!(library::load_book(&books, "x").unwrap().marks, b.marks);
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn put_adds_replaces_and_keeps_the_order() {
        let mut ms = vec![];
        put(&mut ms, mark("b", 9.0)).unwrap();
        put(&mut ms, Mark { made: 7, ..mark("a", 2.0) }).unwrap();
        assert_eq!(ms.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert!(ms[1].made > 0);
        put(&mut ms, Mark { note: "why?".into(), made: 99, ..mark("a", 2.0) }).unwrap();
        assert_eq!((ms.len(), ms[0].note.as_str(), ms[0].made), (2, "why?", 7));
    }

    #[test]
    fn put_refuses_what_could_not_be_drawn() {
        let mut ms = vec![];
        assert!(put(&mut ms, mark("", 1.0)).is_err());
        assert!(put(&mut ms, Mark { kind: "ink".into(), ..mark("a", 1.0) }).is_err());
        assert!(put(&mut ms, Mark { t1: 0.5, ..mark("a", 1.0) }).is_err());
        assert!(put(&mut ms, mark("a", f64::NAN)).is_err());
        assert!(ms.is_empty());
    }

    #[test]
    fn a_new_book_has_no_marks() {
        assert!(Book::default().marks.is_empty());
    }
}
