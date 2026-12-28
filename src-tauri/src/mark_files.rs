//! Marks made away from the PC (docs/phone.md). The phone never writes book.json: it keeps the marks it made, changed or removed
//! in a file of its own beside the book, `marks.<device>.json`, with the time of each act. Whoever reads the book puts them
//! together and the newest act on a mark wins. The PC's next save of book.json holds them all; the phone then lets go of what it
//! sees there.

use crate::library::{self, Book};
use crate::marks::{self, Mark};
use crate::place::{device, now_ms};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// Marks removed, by id, and when (ms). Without it, a mark another device still holds would come back.
pub type Gone = BTreeMap<String, u64>;

/// How long a removal is remembered once no device's file holds the mark: a phone left in a drawer may still bring an older
/// change of it. While one does hold it there is no limit, or the mark would come back from that file.
const REMEMBER: u64 = 90 * 24 * 3600 * 1000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Kept {
    #[serde(flatten)]
    mark: Mark,
    /// Its times are on the made-up clock of a book without audio (reading.rs). Once the book has audio they name no place in it:
    /// the mark is kept here, and not shown.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    on_text: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
struct Own {
    marks: Vec<Kept>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    gone: Gone,
}

/// When a mark last changed, in ms. One from before 2026-12-27 says only when it was made, in seconds.
fn time(m: &Mark) -> u64 {
    if m.edited > 0 { m.edited } else { m.made * 1000 }
}

/// What every device wrote beside a book, and none for a file that can't be read now. A conflict copy counts too: what is old in
/// it loses by its time.
fn all(dir: &Path) -> Vec<Option<Own>> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| { let n = e.file_name(); let n = n.to_string_lossy(); n.starts_with("marks.") && n.ends_with(".json") })
        .map(|e| serde_json::from_str(&std::fs::read_to_string(e.path()).ok()?).ok())
        .collect()
}

/// Puts the other devices' marks into a book as it was read from book.json.
pub fn apply(dir: &Path, b: &mut Book) {
    let files = all(dir);
    if files.is_empty() && b.gone.is_empty() {
        return;
    }
    let unread = files.iter().any(Option::is_none);
    let mut held = BTreeSet::new();
    for own in files.into_iter().flatten() {
        held.extend(own.marks.iter().map(|k| k.mark.id.clone()));
        for (id, t) in own.gone {
            if t > b.marks.iter().find(|m| m.id == id).map_or(0, time) && t > b.gone.get(&id).copied().unwrap_or(0) {
                b.marks.retain(|m| m.id != id);
                b.gone.insert(id, t);
            }
        }
        for k in own.marks.into_iter().filter(|k| k.on_text == b.text_only) {
            let t = time(&k.mark);
            if b.gone.get(&k.mark.id).is_some_and(|g| *g >= t) {
                continue;
            }
            match b.marks.iter_mut().find(|m| m.id == k.mark.id) {
                Some(m) if time(m) < t => *m = k.mark,
                Some(_) => continue,
                None => b.marks.push(k.mark.clone()),
            }
        }
    }
    let (marks, now) = (&b.marks, now_ms());
    b.gone.retain(|id, t| !marks.iter().any(|m| m.id == *id) && (unread || held.contains(id) || *t + REMEMBER > now));
    marks::sort(&mut b.marks);
}

/// The time of an act on a mark: now, and later than any other on it even when another device's clock runs ahead.
fn next(b: &Book, id: &str) -> u64 {
    let last = b.marks.iter().find(|m| m.id == id).map_or(0, time).max(b.gone.get(id).copied().unwrap_or(0));
    now_ms().max(last + 1)
}

/// Adds or changes one mark of the book.
pub fn put(b: &mut Book, m: Mark) -> Result<(), String> {
    let (id, edited) = (m.id.clone(), next(b, &m.id));
    marks::put(&mut b.marks, Mark { edited, ..m })?;
    b.gone.remove(&id);
    Ok(())
}

pub fn remove(b: &mut Book, id: &str) {
    let t = next(b, id);
    b.marks.retain(|m| m.id != id);
    b.gone.insert(id.to_string(), t);
}

/// Writes this device's file: what it holds of mark `id` in the book as it is now, and what it held before, but for what
/// book.json has by now.
pub fn note(books: &Path, b: &Book, id: &str) -> Result<(), String> {
    note_as(books, device(), b, id)
}

fn note_as(books: &Path, who: &str, b: &Book, id: &str) -> Result<(), String> {
    let dir = library::book_dir(books, &b.id);
    let file = dir.join(format!("marks.{who}.json"));
    // unlike a place, these are the reader's own words: a file that can't be read is never written over
    let mut own: Own = library::read_kept(&file)?;
    own.marks.retain(|k| k.mark.id != id);
    own.gone.remove(id);
    let pc = library::own_book(books, &b.id)?;
    let had = |id: &str| pc.marks.iter().find(|m| m.id == id).map_or(0, time).max(pc.gone.get(id).copied().unwrap_or(0));
    own.marks.retain(|k| had(&k.mark.id) < time(&k.mark));
    own.gone.retain(|id, t| had(id) < *t);
    if let Some(m) = b.marks.iter().find(|m| m.id == id) {
        own.marks.push(Kept { mark: m.clone(), on_text: b.text_only });
    } else if let Some(t) = b.gone.get(id) {
        own.gone.insert(id.to_string(), *t);
    }
    library::write_atomic(&file, &serde_json::to_string(&own).map_err(|e| e.to_string())?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A books folder with one book, and what the PC and a phone do in it.
    struct Two(PathBuf);

    impl Two {
        fn new(name: &str, marks: Vec<Mark>) -> Two {
            let books = std::env::temp_dir().join(format!("fonema-mark-files-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&books);
            library::save_book(&books, &Book { id: "x".into(), title: "T".into(), marks, ..Default::default() }).unwrap();
            Two(books)
        }
        fn read(&self) -> Book {
            library::load_book(&self.0, "x").unwrap()
        }
        /// "a b", by id
        fn ids(&self) -> String {
            self.read().marks.iter().map(|m| m.id.clone()).collect::<Vec<_>>().join(" ")
        }
        fn on_pc(&self, f: impl FnOnce(&mut Book)) {
            let mut b = self.read();
            f(&mut b);
            library::save_book(&self.0, &b).unwrap();
        }
        fn on_phone(&self, id: &str, f: impl FnOnce(&mut Book)) {
            let mut b = self.read();
            f(&mut b);
            note_as(&self.0, "phone-1", &b, id).unwrap();
        }
        fn own(&self) -> Own {
            serde_json::from_str(&std::fs::read_to_string(self.file()).unwrap()).unwrap()
        }
        fn file(&self) -> PathBuf {
            self.0.join("x").join("marks.phone-1.json")
        }
    }

    impl Drop for Two {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    fn mark(id: &str, t0: f64, note: &str) -> Mark {
        Mark { id: id.into(), kind: "highlight".into(), t0, t1: t0 + 1.0, note: note.into(), made: 5, ..Default::default() }
    }

    #[test]
    fn a_mark_made_on_the_phone_shows_and_the_pc_takes_it_in() {
        let two = Two::new("made", vec![mark("a", 9.0, "")]);
        let before = std::fs::read_to_string(two.0.join("x/book.json")).unwrap();
        two.on_phone("b", |b| put(b, mark("b", 2.0, "mine")).unwrap());
        // the phone left book.json alone, and both read the mark, in the book's order
        assert_eq!(std::fs::read_to_string(two.0.join("x/book.json")).unwrap(), before);
        assert_eq!(two.ids(), "b a");
        // any save of the PC holds it
        two.on_pc(|_| {});
        assert!(std::fs::read_to_string(two.0.join("x/book.json")).unwrap().contains("mine"));
        // and the phone lets go of it with its next one
        assert_eq!(two.own().marks.len(), 1);
        two.on_phone("c", |b| put(b, mark("c", 3.0, "")).unwrap());
        assert_eq!(two.own().marks.iter().map(|k| k.mark.id.as_str()).collect::<Vec<_>>(), ["c"]);
        assert_eq!(two.ids(), "b c a");
    }

    #[test]
    fn the_newest_change_wins_on_either_side() {
        let two = Two::new("change", vec![mark("a", 9.0, "first")]);
        let note = |two: &Two| two.read().marks[0].note.clone();
        two.on_phone("a", |b| put(b, mark("a", 9.0, "phone")).unwrap());
        assert_eq!(note(&two), "phone");
        two.on_pc(|b| put(b, mark("a", 9.0, "pc")).unwrap());
        assert_eq!(note(&two), "pc");
        two.on_phone("a", |b| put(b, mark("a", 9.0, "phone again")).unwrap());
        assert_eq!(note(&two), "phone again");
        // when it was made stays
        assert_eq!(two.read().marks[0].made, 5);
    }

    #[test]
    fn a_mark_removed_stays_removed_and_can_come_back() {
        let two = Two::new("gone", vec![mark("a", 1.0, ""), mark("b", 2.0, "")]);
        two.on_phone("a", |b| remove(b, "a"));
        assert_eq!(two.ids(), "b");
        two.on_pc(|_| {});
        assert_eq!(two.ids(), "b");
        // the phone holds a change of b; removed on the PC after that, it does not come back
        two.on_phone("b", |b| put(b, mark("b", 2.0, "phone")).unwrap());
        two.on_pc(|b| remove(b, "b"));
        assert_eq!(two.ids(), "");
        // Undo is a newer act than the removal
        two.on_pc(|b| put(b, mark("b", 2.0, "back")).unwrap());
        assert_eq!((two.ids().as_str(), two.read().gone.contains_key("b")), ("b", false));
        two.on_phone("b", |b| remove(b, "b"));
        two.on_phone("b", |b| put(b, mark("b", 2.0, "")).unwrap());
        assert_eq!((two.ids().as_str(), two.own().gone.len()), ("b", 0));
    }

    #[test]
    fn a_clock_that_runs_ahead_does_not_hold_a_mark() {
        let two = Two::new("clock", vec![]);
        let ahead = now_ms() + 3_600_000;
        std::fs::write(two.file(), format!(r#"{{"marks":[{{"id":"a","kind":"highlight","t0":1,"t1":2,"note":"phone","edited":{ahead}}}]}}"#)).unwrap();
        two.on_pc(|b| put(b, mark("a", 1.0, "pc")).unwrap());
        assert_eq!(two.read().marks[0].note, "pc");
        two.on_pc(|b| remove(b, "a"));
        assert_eq!(two.ids(), "");
    }

    #[test]
    fn a_mark_on_the_texts_clock_waits_unseen_once_there_is_audio() {
        let two = Two::new("text", vec![]);
        two.on_pc(|b| b.text_only = true);
        two.on_phone("a", |b| put(b, mark("a", 40.0, "")).unwrap());
        assert_eq!(two.ids(), "a");
        // the audio came in from a PC that had not seen the mark
        library::save_book(&two.0, &Book { id: "x".into(), ..Default::default() }).unwrap();
        assert_eq!(two.ids(), "");
        two.on_phone("b", |b| put(b, mark("b", 7.0, "")).unwrap());
        assert_eq!((two.ids().as_str(), two.own().marks.len()), ("b", 2));
    }

    #[test]
    fn a_broken_file_shows_nothing_and_is_not_written_over() {
        let two = Two::new("broken", vec![mark("a", 1.0, "")]);
        std::fs::write(two.file(), "{\"marks\":[{").unwrap();
        assert_eq!(two.ids(), "a");
        let mut b = two.read();
        put(&mut b, mark("b", 2.0, "")).unwrap();
        assert!(note_as(&two.0, "phone-1", &b, "b").is_err());
        assert_eq!(std::fs::read_to_string(two.file()).unwrap(), "{\"marks\":[{");
    }

    #[test]
    fn removals_are_forgotten_in_time() {
        let two = Two::new("forgotten", vec![mark("a", 1.0, "")]);
        let left = |two: &Two| two.read().gone.into_keys().collect::<Vec<_>>().join(" ");
        two.on_pc(|b| {
            b.gone.insert("old".into(), now_ms() - REMEMBER - 1);
            b.gone.insert("new".into(), now_ms() - 1000);
            remove(b, "a");
        });
        assert_eq!(left(&two), "a new");
        // a file that is still coming in may hold the mark
        std::fs::write(two.file(), "{\"marks\":[{").unwrap();
        assert_eq!(left(&two), "a new old");
    }

    #[test]
    fn a_removal_is_remembered_while_a_phone_still_holds_the_mark() {
        let two = Two::new("long-ago", vec![mark("b", 2.0, ""), mark("c", 3.0, "")]);
        // made on the phone, then taken in and removed on the PC; the phone wrote nothing in this book since
        two.on_phone("a", |b| put(b, mark("a", 1.0, "")).unwrap());
        two.on_pc(|b| remove(b, "a"));
        let mut own = two.own();
        own.marks[0].mark.edited = now_ms() - REMEMBER - 2000;
        std::fs::write(two.file(), serde_json::to_string(&own).unwrap()).unwrap();
        two.on_pc(|b| {
            b.gone.insert("a".into(), now_ms() - REMEMBER - 1000);
        });
        two.on_pc(|b| remove(b, "b"));
        two.on_pc(|_| {});
        assert_eq!(two.ids(), "c");
        // the phone lets go of it with its next mark, and then it can be forgotten
        two.on_phone("d", |b| put(b, mark("d", 4.0, "")).unwrap());
        two.on_pc(|_| {});
        assert_eq!((two.ids().as_str(), two.read().gone.contains_key("a")), ("c d", false));
    }

    #[test]
    fn a_book_without_removals_is_saved_as_before() {
        let two = Two::new("same", vec![mark("a", 1.0, "")]);
        let s = std::fs::read_to_string(two.0.join("x/book.json")).unwrap();
        assert!(!s.contains("gone") && !s.contains(r#""edited""#));
    }
}
