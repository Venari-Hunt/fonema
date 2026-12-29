//! Audio added later to a book that had none (reading.rs). It is transcribed and matched as a book of its own, hidden beside
//! the one it is for (`Book::joins`), so the text can be read and marked meanwhile and a failure changes nothing. When it is
//! whole its files move over in one go, and every mark and the place go from the made-up clock to the audio's by word number:
//! both know which word of the same book file each of their words is (`runs` in words.guessed.json).

use crate::library::{self, Book, Word};
use crate::marks::Mark;
use crate::{data, jobs, place, Shared, S};
use std::path::Path;
use tauri::{AppHandle, Emitter};

/// Less of the text than this in the audio is a part or an abridged reading: the rest of the book would leave the page.
const LEAST: f64 = 0.6;
/// The text's own words and what was known of them, kept aside while files move: a join cut short is done again from here.
const OLD_WORDS: &str = "text.words.json";
const OLD_KNOWN: &str = "text.guessed.json";

pub type Runs = Vec<(usize, usize, usize)>;

/// From a word of the text to the same word in the audio.
pub struct Way {
    old: Vec<Word>,
    new: Vec<Word>,
    old_runs: Runs,
    /// (word of the book, word in the audio, how many in a row), by word of the book
    heard: Runs,
}

impl Way {
    pub fn new(old: Vec<Word>, old_runs: Runs, new: Vec<Word>, new_runs: &Runs) -> Option<Way> {
        let mut heard: Runs = new_runs.iter().filter(|r| r.0 + r.2 <= new.len()).map(|&(a, b, n)| (b, a, n)).collect();
        heard.sort_unstable();
        (!old.is_empty() && !heard.is_empty()).then_some(Way { old, new, old_runs, heard })
    }

    /// The word of the book that word `i` of the text is; for one the book no longer has (reading.rs, `lay`), the next it has.
    fn book(&self, i: usize) -> usize {
        self.old_runs.iter().find(|r| i < r.0 + r.2).map_or_else(|| self.old_runs.last().map_or(i, |r| r.1 + r.2), |r| r.1 + i.saturating_sub(r.0))
    }

    /// The first word heard of the book's words from `y` on, and which of them it is.
    fn from(&self, y: usize) -> Option<(usize, usize)> {
        let &(b, a, _) = self.heard.get(self.heard.partition_point(|r| r.0 + r.2 <= y))?;
        let y = y.max(b);
        Some((y, a + y - b))
    }

    /// The last word heard of the book's words up to `y`, and which of them it is.
    fn upto(&self, y: usize) -> Option<(usize, usize)> {
        let &(b, a, n) = self.heard.get(self.heard.partition_point(|r| r.0 <= y).checked_sub(1)?)?;
        let y = y.min(b + n - 1);
        Some((y, a + y - b))
    }

    /// Where a word of the text is in the audio; one that is not read goes to the next that is.
    fn at(&self, i: usize) -> usize {
        let y = self.book(i);
        self.from(y).or_else(|| self.upto(y)).map_or(0, |f| f.1)
    }

    /// The text's word a stretch starts with at time `t`, and the one it ends with.
    fn first(&self, t: f64) -> usize {
        self.old.partition_point(|w| w.2 <= t + 0.01).min(self.old.len() - 1)
    }
    fn last(&self, t: f64) -> usize {
        self.old.partition_point(|w| w.1 < t - 0.01).saturating_sub(1)
    }

    pub fn time(&self, t: f64) -> f64 {
        self.new[self.at(self.first(t))].1
    }

    /// A mark keeps all it holds and stands on the same words. When none of them is read, it stands where they would be.
    fn mark(&self, m: &Mark) -> Mark {
        let i0 = self.first(m.t0);
        if m.kind == "bookmark" {
            let t = self.new[self.at(i0)].1;
            return Mark { t0: t, t1: t, ..m.clone() };
        }
        let i1 = self.last(m.t1).max(i0);
        let (y0, y1) = (self.book(i0), self.book(i1));
        let ends = (self.from(y0).filter(|f| f.0 <= y1), self.upto(y1).filter(|f| f.0 >= y0));
        let (a, b) = match ends {
            (Some(a), Some(b)) => (a.1.min(b.1), a.1.max(b.1)),
            _ => (self.at(i0), self.at(i0)),
        };
        let ink = m.ink.iter().map(|s| self.stroke(s, i0, a).unwrap_or_else(|| s.clone())).collect();
        Mark { t0: self.new[a].1, t1: self.new[b].2.max(self.new[a].1), ink, ..m.clone() }
    }

    /// All of a book's marks, in its order.
    pub fn marks(&self, marks: &[Mark]) -> Vec<Mark> {
        let mut out: Vec<Mark> = marks.iter().map(|m| self.mark(m)).collect();
        crate::marks::sort(&mut out);
        out
    }

    /// A stroke counts words from its mark's first one (src/reader/domain/ink.ts): `i0` in the text, `a` in the audio, where
    /// words said beside the book's can stand in between.
    fn stroke(&self, s: &str, i0: usize, a: usize) -> Option<String> {
        let (head, nums) = s.split_once(':')?;
        let on = head.chars().next()?;
        let (x, y) = head[on.len_utf8()..].split_once('-')?;
        let (x, y): (usize, usize) = (x.parse().ok()?, y.parse().ok()?);
        let to = |k: usize| self.at((i0 + k).min(self.old.len() - 1)).checked_sub(a);
        let (from, end) = (to(x)?, to(y)?);
        if end < from {
            return None;
        }
        if on != 'w' {
            return Some(format!("{on}{from}-{end}:{nums}"));
        }
        // along words, every third number is the word a point belongs to
        let mut out: Vec<i64> = nums.split(' ').map(|n| n.parse().ok()).collect::<Option<_>>()?;
        for n in out.iter_mut().step_by(3) {
            let k = to(x + usize::try_from(*n).ok()?)?;
            *n = k.clamp(from, end) as i64 - from as i64;
        }
        Some(format!("w{from}-{end}:{}", out.iter().map(i64::to_string).collect::<Vec<_>>().join(" ")))
    }

    /// How much of the text the audio has, 0 to 1.
    fn share(&self) -> f64 {
        let n = (0..self.old.len()).filter(|&i| { let y = self.book(i); self.from(y).is_some_and(|f| f.0 == y) }).count();
        n as f64 / self.old.len() as f64
    }
}

enum Joined {
    /// The book as it is now.
    Yes(Box<Book>),
    /// The book it was for is gone, or got audio some other way.
    Alone,
    /// It was done before, up to throwing away what is left of this one.
    Before,
}

fn runs_of(file: &Path) -> Result<Runs, String> {
    let known: serde_json::Value = library::read_kept(file)?;
    serde_json::from_value(known["runs"].clone()).map_err(|e| e.to_string())
}

/// Puts the finished audio book `id` into the book it was added for. Until the last step, saving book.json, that one is still
/// the text it was; done again after a stop in between, it takes the marks made meanwhile too.
fn join(books: &Path, id: &str) -> Result<Joined, String> {
    let a = library::load_book(books, id)?;
    let (from, to) = (library::book_dir(books, id), library::book_dir(books, &a.joins));
    let moving = from.join(OLD_WORDS).exists();
    let t = match library::load_book(books, &a.joins) {
        Ok(t) if t.text_only && !library::is_removed(books, &t.id) => t,
        Ok(_) if moving && !from.join("words.json").exists() => return Ok(Joined::Before),
        _ => return Ok(Joined::Alone),
    };
    if a.text_share == 0.0 {
        let unlike = a.text_note.is_empty() || a.text_note.starts_with("The book text didn’t match");
        return Err(if unlike { "This audio doesn’t match the book’s text, so it wasn’t added to it.".into() } else { a.text_note });
    }
    let text = |kept: &str, file: &str| if from.join(kept).exists() { from.join(kept) } else { to.join(file) };
    let heard = |file: &str| if from.join(file).exists() { from.join(file) } else { to.join(file) };
    let old: Vec<Word> = library::read_kept(&text(OLD_WORDS, "words.json"))?;
    let old_runs = runs_of(&text(OLD_KNOWN, "words.guessed.json"))?;
    let new: Vec<Word> = library::read_kept(&heard("words.json"))?;
    let new_runs = runs_of(&heard("words.guessed.json"))?;
    let way = Way::new(old, old_runs, new, &new_runs).ok_or("This audio doesn’t match the book’s text, so it wasn’t added to it.")?;
    let share = way.share();
    if share < LEAST {
        return Err(format!("This audio has only {}% of the book’s text, so it wasn’t added to it.", (share * 100.0).floor()));
    }

    let marks = way.marks(&t.marks);
    let position = way.time(t.position);
    let own_cover = !t.cover.is_empty() || a.cover.is_empty() || t.edited.iter().any(|e| e == "cover");
    let next = Book {
        id: t.id,
        title: t.title,
        author: t.author,
        cover: if own_cover { t.cover } else { a.cover.clone() },
        edited: t.edited,
        collection: t.collection,
        tags: t.tags,
        finished: t.finished,
        grade: t.grade,
        liked: t.liked,
        diary: t.diary,
        said_on: t.said_on,
        took: t.took,
        edition: t.edition,
        text_file: t.text_file,
        opened_at: t.opened_at,
        created_at: t.created_at,
        tone: t.tone,
        layout: t.layout,
        first_opened: true,
        text_only: false,
        joins: String::new(),
        marks,
        gone: t.gone,
        position,
        read_at: 0.0,
        ..a.clone()
    };

    // known first: with it there and the words not yet, the join is not taken as begun
    for (file, kept) in [("words.guessed.json", OLD_KNOWN), ("words.json", OLD_WORDS)] {
        if !from.join(kept).exists() {
            library::write_atomic(&from.join(kept), &std::fs::read_to_string(to.join(file)).map_err(|e| e.to_string())?)?;
        }
    }
    let cover = if own_cover { "" } else { a.cover.as_str() };
    // the big file first: when it is held, nothing of the text has changed
    for file in [a.audio.as_str(), cover, "voices.prints.json", "voices.hints.json", "words.heard.json", "words.guessed.json", "words.json"] {
        if !file.is_empty() && from.join(file).exists() {
            library::move_file(&from.join(file), &to.join(file))?;
        }
    }
    library::save_book(books, &next)?;
    // the newest place of all, so an older one from another device doesn't win
    place::note(&to, false, Some(position), None, None, false)?;
    Ok(Joined::Yes(Box::new(next)))
}

/// The audio book `id` is transcribed and matched: into its book with it, or a note why not.
pub fn finish(app: &AppHandle, s: &Shared, id: &str) {
    let books = s.books_dir();
    let mut tries = 0;
    let done = loop {
        let r = { let _g = s.book_lock.lock().unwrap(); join(&books, id) };
        let begun = library::book_dir(&books, id).join(OLD_WORDS).exists();
        match r {
            // begun and stopped by a held file: a sync or antivirus program lets go of it sooner or later, else the next start goes on
            Err(e) if begun && tries < 30 => {
                tries += 1;
                crate::log::line(&format!("audio not put into its book yet: {e}"));
                std::thread::sleep(std::time::Duration::from_secs(1));
            }
            r => break r,
        }
    };
    let gone = || {
        let _ = library::mark_removed(&books, id);
        let _ = app.emit("book-removed", id.to_string());
        data::recycle_later(books.clone(), vec![id.to_string()]);
    };
    match done {
        Ok(Joined::Yes(b)) => {
            crate::log::book(&b, "has its audio now");
            let _ = app.emit("book", b.clone());
            let _ = app.emit("words-reset", b.id.clone());
            gone();
        }
        Ok(Joined::Before) => gone(),
        Ok(Joined::Alone) => {
            let _ = jobs::update_book(app, s, id, |b| b.joins.clear());
        }
        Err(e) => {
            let _ = jobs::update_book(app, s, id, |b| {
                crate::log::book(b, &format!("not put into its book: {e}"));
                b.text_note = e;
            });
        }
    }
}

/// Joins that Fonema closed on, at start.
pub fn resume(app: &AppHandle, s: &Shared) {
    for b in library::list_books(&s.books_dir()) {
        if !b.joins.is_empty() && b.status == "ready" && b.text_share > 0.0 && b.text_note.is_empty() {
            finish(app, s, &b.id);
        }
    }
}

/// Audio that didn't fit its book stays, as a book of its own.
#[tauri::command]
pub fn keep_apart(app: AppHandle, s: S, id: String) -> Result<Book, String> {
    jobs::update_book(&app, &s, &id, |b| b.joins.clear())
}

/// What is still on its way into book `id`.
pub fn coming(books: &Path, id: &str) -> Vec<String> {
    library::list_books(books).into_iter().filter(|b| b.joins == id).map(|b| b.id).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{align, reading};
    use std::path::PathBuf;

    /// 300 words no two of which are alike.
    fn story() -> Vec<String> {
        (0..300).map(|i| format!("w{i}x{}", i * 7)).collect()
    }

    fn mark(kind: &str, t0: f64, t1: f64, text: &str) -> Mark {
        Mark { id: format!("{kind}{t0}"), kind: kind.into(), t0, t1, text: text.into(), note: "mine".into(), made: 5, ..Default::default() }
    }

    /// A text book in a folder of its own, and the audio of its words `read`, each a second long from second 10, with four
    /// words said beside the book after its 100th.
    fn library_of(name: &str, read: std::ops::Range<usize>) -> (PathBuf, String) {
        let books = std::env::temp_dir().join(format!("fonema-join-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&books);
        std::fs::create_dir_all(&books).unwrap();
        let file = books.join("tale.txt");
        std::fs::write(&file, story().join(" ")).unwrap();
        let text = reading::text_of(&file).unwrap();
        let t = reading::add(&books, &file, &align::BookText { title: "Tale".into(), ..text }).unwrap();

        let mut heard: Vec<Word> = vec![];
        for i in read {
            if i == 100 {
                for w in ["this", "is", "librivox", "speaking"] {
                    heard.push((w.into(), 10.0 + heard.len() as f64, 10.9 + heard.len() as f64, 0));
                }
            }
            heard.push((story()[i].clone(), 10.0 + heard.len() as f64, 10.9 + heard.len() as f64, 0));
        }
        let book = align::book_text(&library::book_dir(&books, &t.id).join(&t.text_file)).unwrap();
        let a = Book { id: "tale-2".into(), title: "Tale".into(), joins: t.id.clone(), status: "ready".into(), audio: "audio.mp3".into(), text_file: t.text_file.clone(), duration: 400.0, source: "x.mp3".into(), ..Default::default() };
        let dir = library::book_dir(&books, &a.id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("audio.mp3"), "sound").unwrap();
        let share = match align::align(&heard, &book.words, &[], &book.paras, &[]) {
            Some(m) => {
                library::save_words(&books, &a.id, &m.words).unwrap();
                std::fs::write(dir.join("words.guessed.json"), align::known(&m, &book).to_string()).unwrap();
                m.share
            }
            None => 0.0,
        };
        library::save_book(&books, &Book { text_share: share, ..a }).unwrap();
        (books, t.id)
    }

    const CLOCK: f64 = 0.4;

    #[test]
    fn marks_and_the_place_go_to_the_same_words() {
        let (books, id) = library_of("marks", 0..300);
        let mut t = library::load_book(&books, &id).unwrap();
        let words = story();
        t.marks = vec![
            mark("highlight", 20.0 * CLOCK, 25.0 * CLOCK, &words[20..25].join(" ")),
            mark("bookmark", 150.0 * CLOCK, 150.0 * CLOCK, &words[150]),
            Mark { ink: vec!["w0-4:0 10 980 4 -20 1000".into(), "l0-0:-900 400".into()], links: vec!["other/m1".into()], label: "red".into(), ..mark("ink", 98.0 * CLOCK, 103.0 * CLOCK, &words[98..103].join(" ")) },
        ];
        t.collection = "Tales".into();
        t.tags = vec!["sea".into()];
        t.liked = true;
        t.put_entry(crate::diary::Entry { on: 9, done: true, grade: 9, text: "Again!".into(), ..Default::default() });
        library::save_book(&books, &t).unwrap();
        place::note(&library::book_dir(&books, &id), true, Some(200.0 * CLOCK), None, None, true).unwrap();

        let Joined::Yes(b) = join(&books, "tale-2").unwrap() else { panic!() };
        // word i is heard at second 10 + i, four later from the 100th on
        assert_eq!(b.marks.iter().map(|m| (m.kind.as_str(), m.t0, m.t1)).collect::<Vec<_>>(), [("highlight", 30.0, 34.9), ("ink", 108.0, 116.9), ("bookmark", 164.0, 164.0)]);
        let ink = &b.marks[1];
        // its last three words stand four further on now
        assert_eq!(ink.ink, ["w0-8:0 10 980 8 -20 1000", "l0-0:-900 400"]);
        assert_eq!((ink.links[0].as_str(), ink.label.as_str(), ink.note.as_str(), ink.made), ("other/m1", "red", "mine", 5));

        let kept = library::load_book(&books, &id).unwrap();
        assert_eq!((kept.position, kept.text_only, kept.audio.as_str(), kept.collection.as_str(), kept.joins.as_str()), (214.0, false, "audio.mp3", "Tales", ""));
        assert_eq!((kept.marks.clone(), kept.created_at), (b.marks, t.created_at));
        assert_eq!((kept.tags, kept.finished, kept.grade, kept.liked, kept.diary), (t.tags, Some(true), 9, true, t.diary));
        assert_eq!(library::load_words(&books, &id).unwrap()[104].0, words[100]);
        assert!(library::book_dir(&books, &id).join("audio.mp3").exists() && !library::book_dir(&books, "tale-2").join("audio.mp3").exists());
        // what is left of the other one is thrown away, not taken for a book
        assert!(matches!(join(&books, "tale-2").unwrap(), Joined::Before));
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn every_word_of_the_text_finds_itself() {
        let (books, id) = library_of("words", 0..300);
        let text = library::load_words(&books, &id).unwrap();
        let known = |b: &str| runs_of(&library::book_dir(&books, b).join("words.guessed.json")).unwrap();
        let way = Way::new(text.clone(), known(&id), library::load_words(&books, "tale-2").unwrap(), &known("tale-2")).unwrap();
        for w in &text {
            assert_eq!(way.new[way.at(way.first(w.1))].0, w.0);
            let m = way.mark(&mark("highlight", w.1, w.2, &w.0));
            assert_eq!(way.new.iter().find(|n| n.1 == m.t0 && n.2 == m.t1).unwrap().0, w.0);
        }
        assert_eq!(way.share(), 1.0);
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn a_mark_the_audio_does_not_have_is_kept() {
        let (books, id) = library_of("skipped", 40..300);
        let mut t = library::load_book(&books, &id).unwrap();
        t.marks = vec![mark("highlight", 2.0 * CLOCK, 5.0 * CLOCK, "front page"), mark("highlight", 38.0 * CLOCK, 43.0 * CLOCK, "half read")];
        library::save_book(&books, &t).unwrap();
        let Joined::Yes(b) = join(&books, "tale-2").unwrap() else { panic!() };
        // one stands where the audio goes on, the other on the words that are read
        assert_eq!(b.marks.iter().map(|m| (m.text.as_str(), m.t0, m.t1)).collect::<Vec<_>>(), [("front page", 10.0, 10.9), ("half read", 10.0, 12.9)]);
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn audio_that_does_not_fit_changes_nothing() {
        for (name, read, why) in [("part", 0..120, "only 40%"), ("other", 0..0, "doesn’t match")] {
            let (books, id) = library_of(name, read);
            let was = std::fs::read(library::book_dir(&books, &id).join("words.json")).unwrap();
            let e = join(&books, "tale-2").err().unwrap();
            assert!(e.contains(why), "{e}");
            assert!(library::load_book(&books, &id).unwrap().text_only);
            assert_eq!(std::fs::read(library::book_dir(&books, &id).join("words.json")).unwrap(), was);
            assert!(library::book_dir(&books, "tale-2").join("audio.mp3").exists());
            std::fs::remove_dir_all(books).ok();
        }
    }

    #[test]
    fn a_join_cut_short_goes_on_and_takes_new_marks_along() {
        let (books, id) = library_of("cut", 0..300);
        let (from, to) = (library::book_dir(&books, "tale-2"), library::book_dir(&books, &id));
        // as if Fonema closed with every file moved and only book.json left to save
        std::fs::copy(to.join("words.json"), from.join(OLD_WORDS)).unwrap();
        std::fs::copy(to.join("words.guessed.json"), from.join(OLD_KNOWN)).unwrap();
        for f in ["audio.mp3", "words.guessed.json", "words.json"] {
            std::fs::rename(from.join(f), to.join(f)).unwrap();
        }
        let mut t = library::load_book(&books, &id).unwrap();
        t.marks = vec![mark("bookmark", 50.0 * CLOCK, 50.0 * CLOCK, "")];
        library::save_book(&books, &t).unwrap();
        let Joined::Yes(b) = join(&books, "tale-2").unwrap() else { panic!() };
        assert_eq!((b.marks[0].t0, b.text_only), (60.0, false));
        std::fs::remove_dir_all(books).ok();
    }

    /// A copy of a real matched book, put into the text of its own EPUB: every mark must stand on the words it was made on.
    /// FONEMA_BOOKS=<folder with the copy> FONEMA_BOOK=<its id> cargo test real_join -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_join() {
        let books = PathBuf::from(std::env::var("FONEMA_BOOKS").unwrap());
        let id = std::env::var("FONEMA_BOOK").unwrap();
        let mut a = library::load_book(&books, &id).unwrap();
        let file = library::book_dir(&books, &id).join(&a.text_file);
        let t = reading::add(&books, &file, &reading::text_of(&file).unwrap()).unwrap();
        let words = library::load_words(&books, &t.id).unwrap();
        let marks: Vec<Mark> = (0..words.len() - 6)
            .step_by(97)
            .map(|i| mark("highlight", words[i].1, words[i + 4].2, &words[i..i + 5].iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" ")))
            .collect();
        let half = words[words.len() / 2].clone();
        library::save_book(&books, &Book { marks: marks.clone(), position: half.1, ..library::load_book(&books, &t.id).unwrap() }).unwrap();
        a.joins = t.id.clone();
        library::save_book(&books, &a).unwrap();
        let from = std::time::Instant::now();
        let Joined::Yes(b) = join(&books, &id).unwrap() else { panic!() };
        println!("joined in {:?}: {} words of text, {} marks", from.elapsed(), words.len(), marks.len());
        let new = library::load_words(&books, &t.id).unwrap();
        let on = |m: &Mark| new.iter().filter(|w| w.1 >= m.t0 - 0.001 && w.2 <= m.t1 + 0.001).map(|w| align::norm(&w.0)).collect::<Vec<_>>();
        assert_eq!(b.marks.len(), marks.len());
        let (mut same, mut part, mut away) = (0, 0, vec![]);
        for m in &b.marks {
            let own: Vec<String> = m.text.split(' ').map(align::norm).collect();
            let got = on(m);
            if own == got {
                same += 1;
            } else if got.iter().any(|w| own.contains(w)) {
                part += 1;
            } else {
                away.push(m.text.clone());
            }
        }
        println!("{same} on exactly their words, {part} on some of them, {} on words that are not read: {:?}", away.len(), &away[..away.len().min(12)]);
        let at = new.iter().position(|w| w.1 >= b.position - 0.001).unwrap();
        println!("place: {:?} -> {:?}", half.0, new[at].0);
        assert_eq!(align::norm(&half.0), align::norm(&new[at].0));
        assert!(same * 100 >= marks.len() * 85);
    }

    #[test]
    fn without_its_book_the_audio_is_one_of_its_own() {
        let (books, id) = library_of("alone", 0..300);
        library::mark_removed(&books, &id).unwrap();
        assert!(matches!(join(&books, "tale-2").unwrap(), Joined::Alone));
        std::fs::remove_dir_all(books).ok();
    }
}
