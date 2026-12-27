//! Marks: bookmarks, highlights and drawings of one book, kept in book.json. A mark is anchored by time and carries a copy of its
//! words, never word numbers: a book text match or a sync fix rewrites the words, and the marks must outlive both
//! (src/reader/domain/marks.ts finds the words again).

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Mark {
    pub id: String,
    /// bookmark | highlight | ink
    pub kind: String,
    /// First word's start and last word's end, seconds. A bookmark holds a moment: both are the same.
    pub t0: f64,
    pub t1: f64,
    /// Id of one of the reader's labels; empty, or a label removed since, means no label.
    pub label: String,
    pub note: String,
    pub text: String,
    /// A drawing's strokes, each tied to words counted from the mark's first one (src/reader/domain/ink.ts writes and reads them).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub ink: Vec<String>,
    /// Marks it is linked to, each "<book id>/<mark id>". Saved on one of the two only (src/reader/domain/links.ts shows both ways).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<String>,
    /// When it was made (seconds since 1970); 0 for bookmarks from before 2026-12-23, which never kept it.
    pub made: u64,
    /// When it last changed (ms since 1970); 0 = not since 2026-12-27. The newest change wins between the PC and the phone
    /// (mark_files.rs).
    #[serde(skip_serializing_if = "crate::library::is_none")]
    pub edited: u64,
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

pub fn sort(marks: &mut [Mark]) {
    marks.sort_by(|a, b| a.t0.total_cmp(&b.t0));
}

/// A stroke as the reader writes it: what it stands on, its first and last word, then numbers ("w0-4:0 12 980 ...").
fn stroke(s: &str) -> bool {
    let Some((head, nums)) = s.split_once(':') else { return false };
    let words = head.strip_prefix(['w', 'b', 'l', 'r']).and_then(|x| x.split_once('-'));
    words.is_some_and(|(a, b)| a.parse::<u32>().is_ok() && b.parse::<u32>().is_ok()) && nums.split(' ').all(|n| n.parse::<i32>().is_ok())
}

/// More than any drawing by hand, and little enough that book.json stays quick to save.
const MOST_INK: usize = 400_000;

/// A link as the reader writes it: two ids, and neither can hold a slash.
fn link(s: &str) -> bool {
    s.len() <= 400 && s.split_once('/').is_some_and(|(book, mark)| !book.is_empty() && !mark.is_empty() && !mark.contains('/'))
}

const MOST_LINKS: usize = 500;

/// Adds a mark, or replaces the one with its id. One at a time, so a page with an older list can't undo another change.
pub fn put(marks: &mut Vec<Mark>, mut m: Mark) -> Result<(), String> {
    let sane = m.t0.is_finite() && m.t1.is_finite() && m.t0 >= 0.0 && m.t1 >= m.t0;
    let drawn = match m.kind.as_str() {
        "bookmark" | "highlight" => m.ink.is_empty(),
        "ink" => !m.ink.is_empty() && m.ink.iter().map(String::len).sum::<usize>() <= MOST_INK && m.ink.iter().all(|s| stroke(s)),
        _ => false,
    };
    let linked = m.links.len() <= MOST_LINKS && m.links.iter().all(|s| link(s));
    if m.id.is_empty() || !sane || !drawn || !linked {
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
        assert!(put(&mut ms, Mark { kind: "stamp".into(), ..mark("a", 1.0) }).is_err());
        assert!(put(&mut ms, Mark { t1: 0.5, ..mark("a", 1.0) }).is_err());
        assert!(put(&mut ms, mark("a", f64::NAN)).is_err());
        assert!(ms.is_empty());
    }

    #[test]
    fn a_drawing_needs_strokes_it_can_be_drawn_from() {
        let ink = |s: &[&str]| Mark { kind: "ink".into(), ink: s.iter().map(|x| x.to_string()).collect(), ..mark("a", 1.0) };
        let mut ms = vec![];
        for bad in [&[][..], &["w0-4"], &["x0-4:1 2"], &["w0:1 2"], &["b0-1:1 a"], &["b0-1:"], &["l0--1:1 2"]] {
            assert!(put(&mut ms, ink(bad)).is_err(), "{bad:?}");
        }
        assert!(put(&mut ms, ink(&[&format!("b0-1:{}", "1 ".repeat(MOST_INK))])).is_err());
        assert!(put(&mut ms, Mark { ink: vec!["b0-0:1 2".into()], ..mark("a", 1.0) }).is_err());
        put(&mut ms, ink(&["w0-4:0 -12 980 4 1000 1100", "l0-0:-900 400"])).unwrap();
        assert_eq!(ms[0].ink.len(), 2);
    }

    #[test]
    fn marks_without_ink_are_saved_as_before() {
        assert!(!serde_json::to_string(&mark("a", 1.0)).unwrap().contains("ink"));
        let m = Mark { kind: "ink".into(), ink: vec!["b0-0:1 2".into()], ..mark("a", 1.0) };
        assert_eq!(serde_json::from_str::<Mark>(&serde_json::to_string(&m).unwrap()).unwrap(), m);
    }

    #[test]
    fn a_link_names_a_book_and_a_mark() {
        let tied = |s: &str| Mark { links: vec![s.into()], ..mark("a", 1.0) };
        let mut ms = vec![];
        for bad in ["", "novel", "/x", "novel/", "novel/x/y"] {
            assert!(put(&mut ms, tied(bad)).is_err(), "{bad:?}");
        }
        put(&mut ms, tied("vidas-secas/3f2a")).unwrap();
        let saved = serde_json::to_string(&ms[0]).unwrap();
        assert_eq!(serde_json::from_str::<Mark>(&saved).unwrap().links, ["vidas-secas/3f2a"]);
        assert!(!serde_json::to_string(&mark("b", 1.0)).unwrap().contains("links"));
    }

    #[test]
    fn a_new_book_has_no_marks() {
        assert!(Book::default().marks.is_empty());
    }
}
