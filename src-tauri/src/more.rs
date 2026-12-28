//! More audio for a book that has some: the next part of an audiobook that comes in several (Dudu, 2026-12-28: Catch-22 in four
//! videos). It is downloaded and transcribed as a book of its own, hidden beside the one it is for (`Book::joins`, as in
//! joining.rs), so the book can be heard meanwhile and a failure changes nothing. When it is whole, its sound and its words go
//! after the book's: every time the book had stays true, so marks and the place are not touched, and a book text is matched
//! again to all of it. Parts go on in the order they were added; one that failed holds back the ones after it.

use crate::library::{self, Book, Chapter, Word};
use crate::voices::{self, Merge};
use crate::{align, compress, data, jobs, media, parts, transcribe::VoicePrint, Shared};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// How many of the part's voices were the book's when it began: those are the same people, the others are new.
const BEGAN: &str = "more.json";
/// How long the book gets, noted before anything of the book changes: a book that long has the part. Not the name of its
/// audio file: that changes again when it is made smaller.
const INTO: &str = "more.into";

/// The book whose audio is being put together: it is not made smaller meanwhile (compress.rs).
pub static NOW: Mutex<String> = Mutex::new(String::new());
static ONE: Mutex<()> = Mutex::new(());

/// Whether `b` is a further part of a book, and not the audio of one that had none.
pub fn is_part(b: &Book) -> bool {
    !b.joins.is_empty() && b.text_file.is_empty()
}

/// Before a part's first words: it knows the voices of the book it goes on from, so the same reader stays one voice.
pub fn begin(app: &AppHandle, s: &Shared, b: &Book) -> Result<(), String> {
    let books = s.books_dir();
    let (from, to) = (library::book_dir(&books, &b.joins), library::book_dir(&books, &b.id));
    let t = library::load_book(&books, &b.joins)?;
    let prints: Vec<VoicePrint> = library::read_kept(&from.join("voices.prints.json"))?;
    // a book whose voices can't be told apart any more: the part's are all new
    let known = if t.find_speakers && prints.len() != t.voices.len() { 0 } else { t.voices.len() };
    if known > 0 && t.find_speakers {
        library::write_atomic(&to.join("voices.prints.json"), &serde_json::to_string(&prints).map_err(|e| e.to_string())?)?;
        let mut h = voices::load(&from)?;
        h.merges.iter_mut().for_each(|m| m.runs.clear());
        voices::save(&to, &h)?;
    }
    library::write_atomic(&to.join(BEGAN), &known.to_string())?;
    jobs::update_book(app, s, &b.id, |x| x.voices = t.voices[..known].to_vec()).map(|_| ())
}

/// Puts every part that is done into book `id`, in the order they were added.
pub fn go_on(app: &AppHandle, s: &Shared, id: &str) {
    let _one = ONE.lock().unwrap();
    let books = s.books_dir();
    while let Ok(t) = library::load_book(&books, id) {
        if t.text_only || t.status != "ready" || library::is_removed(&books, id) {
            return;
        }
        let mut waiting: Vec<Book> = library::list_books(&books).into_iter().filter(|b| b.joins == id && is_part(b)).collect();
        waiting.sort_by_key(|b| b.created_at);
        let Some(b) = waiting.into_iter().next().filter(|b| b.status == "ready") else { return };
        *NOW.lock().unwrap() = id.to_string();
        let r = add(s, &books, &t, &b);
        NOW.lock().unwrap().clear();
        match r {
            Ok(next) => {
                crate::log::book(&next, "has more audio now");
                let gone = library::mark_removed(&books, &b.id);
                let _ = app.emit("book", next.clone());
                let _ = app.emit("words-reset", next.id.clone());
                let _ = app.emit("book-removed", b.id.clone());
                data::recycle_later(books.clone(), vec![b.id.clone()]);
                if !next.text_file.is_empty() {
                    jobs::match_book_text(app, s, id);
                }
                let (books, id, old) = (books.clone(), id.to_string(), t.audio.clone());
                // an open reader moves to the new file within a second
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(20));
                    // the name may be about to be used again by the compressor; the next start clears what stays (clean_leftovers)
                    let smaller = compress::NOW.lock().unwrap().as_ref().is_some_and(|n| n.book == id);
                    if !smaller && library::load_book(&books, &id).is_ok_and(|b| b.audio != old) {
                        let _ = std::fs::remove_file(library::book_dir(&books, &id).join(old));
                    }
                });
                // it would be found waiting again, without end; the next start clears it
                if gone.is_err() {
                    return;
                }
            }
            Err(e) => {
                let _ = jobs::update_book(app, s, &b.id, |x| {
                    crate::log::book(x, &format!("not put into its book: {e}"));
                    x.status = "failed".into();
                    x.error = e;
                });
                return;
            }
        }
    }
}

/// Parts that Fonema closed on, at start.
pub fn resume(app: &AppHandle, s: &Shared) {
    let mut into: Vec<String> = library::list_books(&s.books_dir()).into_iter().filter(is_part).map(|b| b.joins).collect();
    into.sort();
    into.dedup();
    into.iter().for_each(|id| go_on(app, s, id));
}

/// The book has this part already, and only clearing the part away was left.
fn has(t: &Book, from: &Path) -> Result<bool, String> {
    Ok(library::text_of(&from.join(INTO))?.and_then(|n| n.parse::<f64>().ok()).is_some_and(|long| t.duration >= long - 0.01))
}

fn add(s: &Shared, books: &Path, t: &Book, b: &Book) -> Result<Book, String> {
    let (to, from) = (library::book_dir(books, &t.id), library::book_dir(books, &b.id));
    if has(t, &from)? {
        return Ok(t.clone());
    }
    // the book's audio may be on its way to a smaller file: that stops first
    for _ in 0..240 {
        if compress::NOW.lock().unwrap().as_ref().is_none_or(|n| n.book != t.id) {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    let audio = library::load_book(books, &t.id)?.audio;
    let work = from.join("whole");
    let (made, at) = parts::after(&work, &to.join(&audio), &from.join(&b.audio))?;
    let long = media::probe_file(&work.join(&made))?.duration;
    let _g = s.book_lock.lock().unwrap();
    put(books, &t.id, &b.id, &work.join(made), at, long)
}

/// The part's words after the book's, which end at second `at`, and the sound of both in the book's place. Until the last
/// step, saving book.json, the book is what it was; done again after a stop in between, the part is not in it twice.
fn put(books: &Path, id: &str, part: &str, sound: &Path, at: f64, long: f64) -> Result<Book, String> {
    // either can be removed while the sound is put together
    if library::is_removed(books, id) || library::is_removed(books, part) {
        return Err("This book was removed.".into());
    }
    let (t, b) = (library::load_book(books, id)?, library::load_book(books, part)?);
    let (to, from) = (library::book_dir(books, id), library::book_dir(books, part));
    let known: usize = library::text_of(&from.join(BEGAN))?.and_then(|n| n.parse().ok()).unwrap_or(0).min(b.voices.len());
    let told: voices::Hints = voices::load(&from)?;
    let mut hints = voices::load(&to)?;
    let prints = |dir: &Path| library::read_kept::<Vec<VoicePrint>>(&dir.join("voices.prints.json"));
    let (mut all_prints, new_prints) = (prints(&to)?, prints(&from)?);

    // a voice of the part, in the book
    let old = t.voices.len();
    // what a try that stopped before its last step left behind
    all_prints.truncate(old);
    hints.merges.retain(|m| m.from < old);
    hints.merges.iter_mut().for_each(|m| m.runs.retain(|r| r.0 < at));
    let voice = |v: usize| if v < known { v } else { old + v - known };
    let mut words = library::load_words(books, part)?;
    // the book's own voices as they were heard: which of them are one reader is the book's to say, and may have changed
    for m in told.merges.iter().filter(|m| m.from < known) {
        voices::give_back(&mut words, &m.runs, voices::root(&b.voices, m.from), m.from);
    }
    words.iter_mut().for_each(|w| *w = (std::mem::take(&mut w.0), w.1 + at, w.2 + at, voice(w.3)));
    let raw: Vec<(f64, f64, usize)> = words.iter().map(|w| (w.1, w.2, w.3)).collect();

    let mut next = t.clone();
    for (i, v) in b.voices.iter().enumerate().skip(known) {
        next.voices.push(library::Voice { color: library::voice_tone(voice(i)), merged_into: v.merged_into.map(voice), sample: -1.0, ..v.clone() });
    }
    voices::note_piece(&mut hints, &next.voices, &raw);
    for m in told.merges.into_iter().filter(|m| m.from >= known) {
        let runs = m.runs.iter().map(|r| (r.0 + at, r.1 + at)).collect();
        hints.merges.push(Merge { from: voice(m.from), into: voice(m.into), runs, ..m });
    }
    words.iter_mut().for_each(|w| w.3 = voices::root(&next.voices, w.3));
    all_prints.extend(new_prints.into_iter().skip(known));

    // the book's own words, without what a join cut short left after them
    let with = |mut own: Vec<Word>| {
        own.retain(|w| w.1 < at);
        own.extend(words.iter().cloned());
        own
    };
    let shown = with(library::load_words(books, id)?);
    let heard_file = to.join("words.heard.json");
    let heard: Option<Vec<Word>> = if heard_file.exists() { Some(with(library::read_kept(&heard_file)?)) } else { None };

    let marks = if t.text_file.is_empty() { vec![] } else { align::book_text(&to.join(&t.text_file)).map(|x| x.marks).unwrap_or_default() };
    // chapters the book text gave are timed again with it (jobs.rs)
    if !align::from_marks(&t.chapters, &marks) {
        if next.chapters.is_empty() {
            next.chapters.push(Chapter { title: t.title.clone(), start: 0.0 });
        }
        if b.chapters.is_empty() {
            next.chapters.push(Chapter { title: b.title.clone(), start: at });
        }
        next.chapters.extend(b.chapters.iter().map(|c| Chapter { title: c.title.clone(), start: c.start + at }));
    }
    // never a name that is taken: an older file may still wait to be deleted
    next.audio = (1..).map(|n| if n == 1 { "audio.m4a".to_string() } else { format!("audio.{n}.m4a") }).find(|n| !to.join(n).exists()).unwrap_or_default();
    next.duration = long;
    next.transcribed_to = (at + b.transcribed_to).min(long);
    next.gaps_to = if t.gaps_to >= t.duration - 0.5 { (at + b.gaps_to).min(long) } else { t.gaps_to };
    next.gap_words = t.gap_words + b.gap_words;
    next.compressed = false;
    // there is more to hear now
    next.grew();
    jobs::recount(&mut next, &shown);

    let json = |x: &[Word]| serde_json::to_string(x).map_err(|e| e.to_string());
    library::write_atomic(&from.join(INTO), &long.to_string())?;
    library::move_file(sound, &to.join(&next.audio))?;
    if t.find_speakers {
        library::write_atomic(&to.join("voices.prints.json"), &serde_json::to_string(&all_prints).map_err(|e| e.to_string())?)?;
        voices::save(&to, &hints)?;
    }
    if let Some(h) = heard {
        library::write_atomic(&heard_file, &json(&h)?)?;
    }
    library::write_atomic(&to.join("words.json"), &json(&shown)?)?;
    library::save_book(books, &next)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Voice;
    use std::path::PathBuf;

    fn w(text: &str, t: f64, v: usize) -> Word {
        (text.into(), t, t + 0.5, v)
    }
    fn voice(name: &str, into: Option<usize>) -> Voice {
        Voice { name: name.into(), merged_into: into, ..Default::default() }
    }
    fn print() -> VoicePrint {
        VoicePrint { emb: vec![1.0], secs: 1.0 }
    }

    /// A book of 100 s with two voices, the second merged into the first, and a part of 50 s that began when it was so and
    /// has one more voice.
    fn two(name: &str, book: Book, part: Book) -> PathBuf {
        let books = std::env::temp_dir().join(format!("fonema-more-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&books);
        let (to, from) = (library::book_dir(&books, "tale"), library::book_dir(&books, "tale-2"));
        std::fs::create_dir_all(&to).unwrap();
        std::fs::create_dir_all(from.join("whole")).unwrap();
        let t = Book { id: "tale".into(), title: "Tale".into(), status: "ready".into(), audio: "audio.opus".into(), duration: 100.0, transcribed_to: 100.0, gaps_to: 100.0, voices: vec![voice("Ann", None), voice("", Some(0))], position: 90.0, ..book };
        let b = Book { id: "tale-2".into(), title: "Tale, part 2".into(), joins: "tale".into(), status: "ready".into(), audio: "audio.m4a".into(), duration: 50.0, transcribed_to: 50.0, gaps_to: 50.0, voices: vec![voice("Ann", None), voice("", Some(0)), voice("", None)], ..part };
        library::save_book(&books, &t).unwrap();
        library::save_book(&books, &b).unwrap();
        library::save_words(&books, "tale", &[w("one", 1.0, 0), w("two", 98.0, 0)]).unwrap();
        library::save_words(&books, "tale-2", &[w("three", 1.0, 0), w("four", 2.0, 0), w("five", 3.0, 2)]).unwrap();
        let merge = |runs: &[(f64, f64)]| voices::Hints { merges: vec![Merge { from: 1, into: 0, like: 0.9, auto: false, runs: runs.to_vec() }], different: vec![] };
        voices::save(&to, &merge(&[(98.0, 98.0)])).unwrap();
        voices::save(&from, &merge(&[(2.0, 2.0)])).unwrap();
        std::fs::write(to.join("voices.prints.json"), serde_json::to_string(&[print(), print()]).unwrap()).unwrap();
        std::fs::write(from.join("voices.prints.json"), serde_json::to_string(&[print(), print(), print()]).unwrap()).unwrap();
        std::fs::write(from.join(BEGAN), "2").unwrap();
        std::fs::write(from.join("whole/audio.m4a"), "both").unwrap();
        books
    }
    fn put_it(books: &Path) -> Book {
        put(books, "tale", "tale-2", &library::book_dir(books, "tale-2").join("whole/audio.m4a"), 100.0, 150.0).unwrap()
    }
    fn said(books: &Path) -> Vec<(String, f64, usize)> {
        library::load_words(books, "tale").unwrap().into_iter().map(|w| (w.0, w.1, w.3)).collect()
    }
    fn is(list: &[(&str, f64, usize)]) -> Vec<(String, f64, usize)> {
        list.iter().map(|x| (x.0.to_string(), x.1, x.2)).collect()
    }

    #[test]
    fn a_part_goes_after_what_is_there() {
        let books = two("after", Book { finished: Some(true), ..Default::default() }, Book::default());
        let n = put_it(&books);
        assert_eq!((n.duration, n.transcribed_to, n.gaps_to, n.position, n.finished, n.status.as_str()), (150.0, 150.0, 150.0, 90.0, None, "ready"));
        assert_eq!(n.chapters.iter().map(|c| (c.title.as_str(), c.start)).collect::<Vec<_>>(), [("Tale", 0.0), ("Tale, part 2", 100.0)]);
        // the readers it knew stay, the new one gets a place of its own
        assert_eq!(said(&books), is(&[("one", 1.0, 0), ("two", 98.0, 0), ("three", 101.0, 0), ("four", 102.0, 0), ("five", 103.0, 2)]));
        assert_eq!((n.voices.len(), n.voices[0].name.as_str(), n.voices[2].sample), (3, "Ann", 103.0));
        let dir = library::book_dir(&books, "tale");
        assert_eq!(std::fs::read_to_string(dir.join(&n.audio)).unwrap(), "both");
        // a merge can still be split, in the part too
        assert!(voices::load(&dir).unwrap().merges[0].runs.contains(&(102.0, 102.0)));
        assert_eq!(library::load_book(&books, "tale").unwrap().audio, "audio.m4a");
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn voices_split_or_added_meanwhile_are_kept() {
        let books = two("voices", Book::default(), Book::default());
        // since the part began: the merge was split again, and another part brought a third voice
        let mut t = library::load_book(&books, "tale").unwrap();
        t.voices = vec![voice("Ann", None), voice("Bob", None), voice("Cy", None)];
        library::save_book(&books, &t).unwrap();
        voices::save(&library::book_dir(&books, "tale"), &voices::Hints::default()).unwrap();
        let n = put_it(&books);
        assert_eq!(said(&books)[2..], is(&[("three", 101.0, 0), ("four", 102.0, 1), ("five", 103.0, 3)]));
        assert_eq!(n.voices.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(), ["Ann", "Bob", "Cy", ""]);
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn chapters_of_both_are_kept_and_the_transcript_grows_too() {
        let c = |title: &str, start: f64| Chapter { title: title.into(), start };
        let books = two("chapters", Book { chapters: vec![c("1", 0.0), c("2", 50.0)], ..Default::default() }, Book { chapters: vec![c("3", 0.0), c("4", 20.0)], ..Default::default() });
        let heard = library::book_dir(&books, "tale").join("words.heard.json");
        std::fs::write(&heard, serde_json::to_string(&[w("won", 1.0, 0)]).unwrap()).unwrap();
        let n = put_it(&books);
        assert_eq!(n.chapters.iter().map(|c| c.start).collect::<Vec<_>>(), [0.0, 50.0, 100.0, 120.0]);
        assert_eq!(library::read_kept::<Vec<Word>>(&heard).unwrap().iter().map(|w| w.0.as_str()).collect::<Vec<_>>(), ["won", "three", "four", "five"]);
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn a_stop_before_the_last_step_does_not_put_it_in_twice() {
        let books = two("twice", Book::default(), Book::default());
        let was = library::load_book(&books, "tale").unwrap();
        let from = library::book_dir(&books, "tale-2");
        assert!(!has(&was, &from).unwrap());
        let first = put_it(&books);
        // also when its audio got another name since
        assert!(has(&Book { audio: "audio.opus".into(), ..first.clone() }, &from).unwrap() && !has(&was, &from).unwrap());
        // as if Fonema closed with book.json not saved yet
        library::save_book(&books, &was).unwrap();
        std::fs::write(library::book_dir(&books, "tale-2").join("whole/audio.m4a"), "both").unwrap();
        let voices_kept = || {
            let dir = library::book_dir(&books, "tale");
            (library::read_kept::<Vec<VoicePrint>>(&dir.join("voices.prints.json")).unwrap().len(), voices::load(&dir).unwrap().merges.iter().map(|m| (m.from, m.runs.clone())).collect::<Vec<_>>())
        };
        let kept = voices_kept();
        let again = put_it(&books);
        assert_eq!(said(&books).len(), 5);
        assert_eq!((kept.0, voices_kept()), (3, kept));
        assert_eq!((again.duration, again.chapters.len()), (first.duration, first.chapters.len()));
        // the file of the first try is not written over: it may be another part's, waiting to be deleted
        assert_eq!((first.audio.as_str(), again.audio.as_str()), ("audio.m4a", "audio.2.m4a"));
        std::fs::remove_dir_all(books).ok();
    }

    #[test]
    fn a_part_removed_meanwhile_stays_out() {
        let books = two("removed", Book::default(), Book::default());
        library::mark_removed(&books, "tale-2").unwrap();
        assert!(put(&books, "tale", "tale-2", &library::book_dir(&books, "tale-2").join("whole/audio.m4a"), 100.0, 150.0).is_err());
        assert_eq!((said(&books).len(), library::load_book(&books, "tale").unwrap().duration), (2, 100.0));
        std::fs::remove_dir_all(books).ok();
    }
}
