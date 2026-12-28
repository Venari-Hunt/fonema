//! What the reader says of a book: finished or not, stars, the heart, lines of the diary (diary.rs). Said on the PC, it goes into
//! book.json. The phone never writes that file (docs/phone.md): there each act goes, with its time, to `said.<device>.json` beside
//! the book, and whoever reads the book does those acts again, oldest first. The PC's next save of book.json holds them, and
//! `took` says up to when; the phone then lets go of those.

use crate::diary::Entry;
use crate::library::{self, Book};
use crate::place::{device, now_ms};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

/// Up to when each device's acts are in book.json (ms).
pub type Took = BTreeMap<String, u64>;

/// When each of these was last said (ms): an older act that comes in later leaves it.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Times {
    pub finished: u64,
    pub grade: u64,
    pub liked: u64,
}

impl Times {
    pub fn is_empty(&self) -> bool {
        *self == Times::default()
    }
}

/// One act: what of the book it changes.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Said {
    /// When (ms); the page doesn't say it.
    pub at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished: Option<bool>,
    /// Half stars; 0 = none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grade: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub liked: Option<bool>,
    /// A line of the diary, new (id 0) or changed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry: Option<Entry>,
    /// The id of a line that goes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drop_entry: Option<u64>,
    /// A finished book to read again, from its start.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_again: Option<bool>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Own {
    said: Vec<Said>,
}

impl Said {
    pub fn is_empty(&self) -> bool {
        Said { at: 0, ..self.clone() } == Said::default()
    }

    /// The act as it is done now to this book: later than any before it, even one from a device whose clock runs ahead, and with
    /// its line's own id and moment, the same wherever it is done again.
    fn now(mut self, b: &Book) -> Said {
        let t = &b.said_on;
        let last = b.diary.iter().map(|e| e.edited).chain(b.took.values().copied()).chain([t.finished, t.grade, t.liked]).max().unwrap_or(0);
        self.at = now_ms().max(last + 1);
        if let Some(e) = &mut self.entry {
            b.name_entry(e, self.at);
        }
        self
    }

    fn put(self, b: &mut Book) {
        let (at, secs) = (self.at, self.at / 1000);
        if let Some(done) = self.finished.filter(|_| at > b.said_on.finished) {
            b.say_finished(done, secs);
            b.said_on.finished = at;
        }
        if let Some(v) = self.grade.filter(|_| at > b.said_on.grade) {
            b.set_grade(v);
            b.said_on.grade = at;
        }
        if let Some(v) = self.liked.filter(|_| at > b.said_on.liked) {
            b.liked = v;
            b.said_on.liked = at;
        }
        if let Some(e) = self.entry.filter(|e| b.diary.iter().all(|x| x.id != e.id || x.edited < at)) {
            let (grade, finished) = (b.grade, b.finished);
            b.put_entry(Entry { edited: at, ..e });
            // the line may be about an earlier day, or come in late: what was said after it holds
            if at < b.said_on.grade {
                b.grade = grade;
            } else if b.grade != grade {
                b.said_on.grade = at;
            }
            if at < b.said_on.finished {
                b.finished = finished;
            } else if b.finished != finished {
                b.said_on.finished = at;
            }
        }
        // words written after it was removed elsewhere stay
        if let Some(id) = self.drop_entry.filter(|id| b.diary.iter().all(|x| x.id != *id || x.edited < at)) {
            b.drop_entry(id);
        }
        if self.read_again == Some(true) && at > b.said_on.finished {
            b.read_again();
            b.said_on.finished = at;
        }
    }
}

/// On the PC: into the book that is about to be saved.
pub fn say(b: &mut Book, said: Said) {
    if !said.is_empty() {
        said.now(b).put(b);
    }
}

/// Does again, on a book as it was read from book.json, what other devices said of it since.
pub fn apply(dir: &Path, b: &mut Book) {
    let mut acts: Vec<(String, Said)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let who = name.strip_prefix("said.")?.strip_suffix(".json")?.split('.').next()?.to_string();
            let own: Own = serde_json::from_str(&std::fs::read_to_string(e.path()).ok()?).ok()?;
            Some(own.said.into_iter().map(move |s| (who.clone(), s)))
        })
        .flatten()
        .filter(|(who, s)| s.at > b.took.get(who).copied().unwrap_or(0))
        .collect();
    acts.sort_by(|x, y| (x.1.at, &x.0).cmp(&(y.1.at, &y.0)));
    // a conflict copy of the file holds the same acts
    acts.dedup_by(|x, y| x.0 == y.0 && x.1.at == y.1.at);
    for (who, s) in acts {
        b.took.insert(who, s.at);
        s.put(b);
    }
}

/// On the phone: does it to the book and writes it in this device's file.
pub fn note(books: &Path, b: &mut Book, said: Said) -> Result<(), String> {
    note_as(books, device(), b, said)
}

fn note_as(books: &Path, who: &str, b: &mut Book, said: Said) -> Result<(), String> {
    if said.is_empty() {
        return Ok(());
    }
    let file = library::book_dir(books, &b.id).join(format!("said.{who}.json"));
    // the reader's own words: a file that can't be read is never written over
    let mut own: Own = library::read_kept(&file)?;
    let held = library::own_book(books, &b.id)?.took.get(who).copied().unwrap_or(0);
    own.said.retain(|s| s.at > held);
    let mut said = said.now(b);
    // what this file holds may not be in `b` yet (keep_end), and two acts of one moment would count as one
    said.at = said.at.max(own.said.last().map_or(0, |s| s.at + 1));
    own.said.push(said.clone());
    library::write_atomic(&file, &serde_json::to_string(&own).map_err(|e| e.to_string())?)?;
    b.took.insert(who.to_string(), said.at);
    said.put(b);
    Ok(())
}

/// On the phone: writes down the line a book's end got by itself. Until then it stands only on the place being at the end, and
/// would be gone once that moves, or have another moment each time the place is saved there. `now`: the book as it is read.
pub fn keep_end(books: &Path, now: &Book) -> Result<(), String> {
    keep_end_as(books, device(), now)
}

fn keep_end_as(books: &Path, who: &str, now: &Book) -> Result<(), String> {
    if !now.diary.iter().any(|e| e.done && e.edited == 0) {
        return Ok(());
    }
    let mut b = library::own_book(books, &now.id)?;
    apply(&library::book_dir(books, &now.id), &mut b);
    match now.diary.iter().find(|e| b.diary.iter().all(|x| x.id != e.id)) {
        Some(e) => note_as(books, who, &mut b, Said { entry: Some(e.clone()), ..Default::default() }),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::place;
    use std::path::PathBuf;

    /// A books folder with one book of ten hours, and what the PC and a phone do in it.
    struct Two(PathBuf);

    impl Two {
        fn new(name: &str) -> Two {
            let books = std::env::temp_dir().join(format!("fonema-said-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&books);
            library::save_book(&books, &Book { id: "x".into(), duration: 36000.0, ..Default::default() }).unwrap();
            Two(books)
        }
        fn read(&self) -> Book {
            library::load_book(&self.0, "x").unwrap()
        }
        fn pc(&self, said: Said) {
            let mut b = self.read();
            say(&mut b, said);
            library::save_book(&self.0, &b).unwrap();
        }
        fn phone(&self, said: Said) {
            self.keep();
            let again = said.read_again == Some(true);
            if again {
                self.place(0.0, now_ms());
            }
            note_as(&self.0, "phone-1", &mut self.read(), said).unwrap();
        }
        fn keep(&self) {
            keep_end_as(&self.0, "phone-1", &self.read()).unwrap();
        }
        /// The phone's player left it here.
        fn place(&self, position: f64, at: u64) {
            std::fs::write(self.0.join("x/place.phone-1.json"), format!(r#"{{"position":{position},"at":{at}}}"#)).unwrap();
        }
        fn acts(&self) -> usize {
            library::read_kept::<Own>(&self.0.join("x/said.phone-1.json")).unwrap().said.len()
        }
        fn lines(&self) -> Vec<(bool, bool, u8, String)> {
            self.read().diary.into_iter().map(|e| (e.done, e.again, e.grade, e.text)).collect()
        }
    }

    impl Drop for Two {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    fn grade(g: u8) -> Said {
        Said { grade: Some(g), ..Default::default() }
    }
    fn review(text: &str, g: u8) -> Said {
        Said { entry: Some(Entry { at: 38, grade: g, text: text.into(), ..Default::default() }), ..Default::default() }
    }

    #[test]
    fn what_the_phone_says_shows_and_the_pc_takes_it_in_once() {
        let two = Two::new("said");
        let before = std::fs::read_to_string(two.0.join("x/book.json")).unwrap();
        two.phone(Said { liked: Some(true), ..grade(7) });
        two.phone(review("Slow.", 9));
        assert_eq!(std::fs::read_to_string(two.0.join("x/book.json")).unwrap(), before);
        let b = two.read();
        assert_eq!((b.grade, b.liked, two.lines()), (9, true, vec![(false, false, 9, "Slow.".to_string())]));
        // the PC takes it in with any save, and removing the line there is not undone by the phone's file
        two.pc(Said { drop_entry: Some(b.diary[0].id), ..Default::default() });
        assert_eq!((two.lines().len(), two.read().grade, two.acts()), (0, 9, 2));
        // the phone lets go of what the PC has
        two.phone(grade(3));
        assert_eq!((two.read().grade, two.acts()), (3, 1));
    }

    #[test]
    fn what_was_said_last_holds_whenever_it_comes_in() {
        let two = Two::new("last");
        two.phone(review("First.", 4));
        let file = two.0.join("x/said.phone-1.json");
        let late = std::fs::read_to_string(&file).unwrap();
        std::fs::remove_file(&file).unwrap();
        // the PC says something before the phone's file gets there
        two.pc(Said { finished: Some(true), ..grade(10) });
        std::fs::write(&file, &late).unwrap();
        let b = two.read();
        assert_eq!((b.grade, b.finished, b.diary.len()), (10, Some(true), 2));
        // a change of the same line: the newest
        let mut e = b.diary.iter().find(|e| e.text == "First.").unwrap().clone();
        e.text = "On the phone.".into();
        two.phone(Said { entry: Some(e.clone()), ..Default::default() });
        e.text = "On the PC.".into();
        two.pc(Said { entry: Some(e), ..Default::default() });
        assert_eq!(two.lines().iter().filter(|l| l.3 == "On the PC.").count(), 1);
        assert_eq!(two.lines().len(), 2);
        // removed on the phone, and changed on the PC before that got there: its newer words stay
        let e = two.read().diary.into_iter().find(|e| e.text == "On the PC.").unwrap();
        two.phone(Said { drop_entry: Some(e.id), ..Default::default() });
        assert_eq!(two.lines().len(), 1);
        let gone = std::fs::read_to_string(&file).unwrap();
        std::fs::remove_file(&file).unwrap();
        two.pc(Said { entry: Some(Entry { text: "Newer.".into(), ..e }), ..Default::default() });
        std::fs::write(&file, gone).unwrap();
        assert_eq!(two.lines().iter().filter(|l| l.3 == "Newer.").count(), 1);
    }

    #[test]
    fn an_end_reached_on_the_phone_is_one_line_and_stays() {
        let two = Two::new("end");
        two.place(35990.0, 1_000_000);
        // saved again at the end, minutes later: the same line
        two.keep();
        two.place(35995.0, 1_600_000);
        two.keep();
        assert_eq!((two.lines().len(), two.acts(), two.read().diary[0].on), (1, 1, 1000));
        // reviewed there, and started again before the PC saw any of it
        let end = Entry { grade: 8, text: "Now I know.".into(), ..two.read().diary[0].clone() };
        two.phone(Said { entry: Some(end), ..Default::default() });
        two.phone(Said { read_again: Some(true), ..Default::default() });
        let b = two.read();
        assert_eq!((b.finished, b.position, b.grade, two.lines()), (None, 0.0, 8, vec![(true, false, 8, "Now I know.".to_string())]));
        // its second end, and the PC has it all
        two.place(35990.0, now_ms() + 5000);
        two.keep();
        two.pc(Said::default());
        std::fs::remove_file(two.0.join("x/said.phone-1.json")).unwrap();
        assert_eq!((two.read().finished, two.lines()), (Some(true), vec![(true, false, 8, "Now I know.".to_string()), (true, true, 8, String::new())]));
    }

    #[test]
    fn the_pc_may_have_seen_the_end_at_another_moment() {
        let two = Two::new("twice");
        two.place(35990.0, 1_000_000);
        two.keep();
        let file = two.0.join("x/said.phone-1.json");
        let late = std::fs::read_to_string(&file).unwrap();
        std::fs::remove_file(&file).unwrap();
        // the place came to the PC before the phone's words did, and from a later save
        two.place(35995.0, 1_600_000);
        two.pc(Said::default());
        std::fs::write(&file, late).unwrap();
        assert_eq!(two.lines().len(), 1);
    }

    #[test]
    fn a_broken_file_says_nothing_and_is_not_written_over() {
        let two = Two::new("broken");
        let file = two.0.join("x/said.phone-1.json");
        std::fs::write(&file, "{\"said\":[{").unwrap();
        assert_eq!(two.read().grade, 0);
        assert!(note_as(&two.0, "phone-1", &mut two.read(), grade(3)).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{\"said\":[{");
    }

    #[test]
    fn a_book_nobody_said_anything_about_is_saved_as_before() {
        let two = Two::new("same");
        two.pc(Said::default());
        let s = std::fs::read_to_string(two.0.join("x/book.json")).unwrap();
        assert!(!s.contains("saidOn") && !s.contains("took") && !place::PHONE);
    }
}
