//! Stars, a heart and the diary of a book, the way Letterboxd has them for films (Dudu, 2026-12-28): the stars and the heart
//! belong to the book and are set any time; the diary has a line for each time it was finished, which comes by itself, and
//! for each time the reader said something about it, also halfway (owner, 2026-12-28).

use crate::library::{now, Book};
use serde::{Deserialize, Serialize};

/// One line of a book's diary.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    /// 0 when it comes from the window for a new one
    pub id: u64,
    /// The day it is about, as a moment in it (seconds since 1970).
    pub on: u64,
    /// The book was finished then; else it was being read, `at` percent in.
    pub done: bool,
    pub at: u8,
    /// Read before.
    pub again: bool,
    /// Half stars, 1 to 10; 0 = none.
    pub grade: u8,
    pub text: String,
    /// When it was last said, in ms (said.rs); 0 for a line that came by itself.
    #[serde(skip_serializing_if = "is_never")]
    pub edited: u64,
}

fn is_never(x: &u64) -> bool {
    *x == 0
}

const MOST_STARS: u8 = 10;

impl Book {
    /// A book is finished by itself when its place gets to the end, on any device, and stays so when it is started again.
    /// "Not finished" said there holds until the place leaves the end. `at`: when the place was made, 0 = not known.
    pub fn settle_finished(&mut self, at: u64) {
        match (self.finished, self.at_end()) {
            (None, true) => self.finish(at),
            (Some(false), false) => self.finished = None,
            _ => {}
        }
    }

    /// Finished, or not, said by hand at that moment.
    pub fn say_finished(&mut self, done: bool, at: u64) {
        if !done {
            self.forget_end();
            self.finished = Some(false);
        } else if self.finished != Some(true) {
            self.finish(at);
        }
    }

    /// From its start once more: the diary keeps the times before, and its next end is a line of its own.
    pub fn read_again(&mut self) {
        (self.position, self.read_at, self.finished) = (0.0, 0.0, None);
    }

    /// More came after its end (more.rs): there is something left to read again.
    pub fn grew(&mut self) {
        if !self.at_end() {
            self.forget_end();
            self.finished = None;
        }
    }

    /// The stars, without a form. A line of the diary that has nothing but stars goes with them.
    pub fn set_grade(&mut self, grade: u8) {
        self.grade = grade.min(MOST_STARS);
        if let Some(e) = self.diary.last_mut().filter(|e| e.done && e.text.is_empty()) {
            e.grade = self.grade;
        }
    }

    /// A line as the window has it: a new one, or one changed.
    pub fn put_entry(&mut self, mut e: Entry) {
        e.text = e.text.trim().to_string();
        e.grade = e.grade.min(MOST_STARS);
        // a day from another time zone can be ahead of this one, not further
        e.on = if e.on == 0 { now() } else { e.on.min(now() + 86_400) };
        (e.at, e.again) = if e.done { (0, e.again) } else { (e.at.clamp(1, 99), false) };
        self.name_entry(&mut e, now() * 1000);
        // the line its end got by itself, as another device had it: its place there was saved at another moment
        if e.done && self.finished == Some(true) && self.diary.iter().all(|x| x.id != e.id) {
            if let Some(end) = self.diary.last().filter(|x| x.done && x.text.is_empty() && x.edited == 0 && x.on.abs_diff(e.on) < 86_400) {
                e.id = end.id;
            }
        }
        let (id, done) = (e.id, e.done);
        self.diary.retain(|x| x.id != id);
        self.diary.push(e);
        self.diary.sort_by_key(|x| (x.on, x.id));
        // what was said last is what the book has
        if let Some(last) = self.diary.last().filter(|x| x.id == id) {
            self.grade = last.grade;
        }
        if done {
            self.finished = Some(true);
        } else if self.finished == Some(true) && !self.diary.iter().any(|x| x.done) {
            // its only end was changed to "still reading"
            self.finished = self.at_end().then_some(false);
        }
    }

    /// A new line's own id and moment, made at `at` (ms: two devices may each make one within a second).
    pub fn name_entry(&self, e: &mut Entry, at: u64) {
        if e.id == 0 {
            e.id = self.free_id(at);
        }
        if e.on == 0 {
            e.on = at / 1000;
        }
    }

    pub fn drop_entry(&mut self, id: u64) {
        self.diary.retain(|x| x.id != id);
    }

    fn finish(&mut self, at: u64) {
        self.finished = Some(true);
        // a day nobody knows has no line
        if at > 0 {
            let e = Entry { id: self.free_id(at), on: at, done: true, again: self.diary.iter().any(|x| x.done), grade: self.grade, ..Default::default() };
            self.diary.push(e);
            self.diary.sort_by_key(|x| (x.on, x.id));
        }
    }

    /// The line its end got by itself goes; one with a review is the reader's and stays.
    fn forget_end(&mut self) {
        if self.finished == Some(true) && self.diary.last().is_some_and(|e| e.done && e.text.is_empty()) {
            self.diary.pop();
        }
    }

    fn free_id(&self, from: u64) -> u64 {
        (from..).find(|id| self.diary.iter().all(|x| x.id != *id)).unwrap_or(from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(position: f64) -> Book {
        Book { duration: 36000.0, position, ..Default::default() }
    }
    fn days(b: &Book) -> Vec<(u64, bool, u8, bool, u8)> {
        b.diary.iter().map(|e| (e.on, e.done, e.at, e.again, e.grade)).collect()
    }

    #[test]
    fn its_end_gets_a_line_by_itself_and_only_one() {
        let mut b = book(35000.0);
        b.settle_finished(5);
        assert_eq!((b.finished, b.diary.len()), (None, 0));
        b.set_grade(8);
        b.position = 35900.0;
        b.settle_finished(6);
        b.settle_finished(7);
        assert_eq!((b.finished, days(&b)), (Some(true), vec![(6, true, 0, false, 8)]));
        // started again: read once is read
        b.position = 10.0;
        b.settle_finished(8);
        b.say_finished(true, 9);
        assert_eq!((b.finished, b.diary.len()), (Some(true), 1));
        // the stars of a line that has only stars are the book's
        b.set_grade(99);
        assert_eq!(days(&b), [(6, true, 0, false, 10)]);
        b.say_finished(false, 9);
        assert_eq!((b.finished, b.diary.len()), (Some(false), 0));
    }

    #[test]
    fn read_again_keeps_the_first_time_and_counts_the_second() {
        let mut b = Book { read_at: 35000.0, ..book(35990.0) };
        b.set_grade(8);
        b.settle_finished(5);
        b.read_again();
        b.settle_finished(6);
        assert_eq!((b.position, b.read_at, b.finished, b.grade, b.diary.len()), (0.0, 0.0, None, 8, 1));
        b.position = 35990.0;
        b.settle_finished(90);
        assert_eq!((b.finished, days(&b)), (Some(true), vec![(5, true, 0, false, 8), (90, true, 0, true, 8)]));
    }

    #[test]
    fn not_finished_holds_at_the_end_and_the_next_time_through_counts() {
        let mut b = Book { finished: Some(false), ..book(35990.0) };
        b.settle_finished(5);
        assert_eq!(b.finished, Some(false));
        b.position = 10.0;
        b.settle_finished(5);
        assert_eq!(b.finished, None);
        // a short one is not at its end from the start, one with no length yet never is, and an unknown day has no line
        let mut short = Book { duration: 90.0, ..Default::default() };
        short.settle_finished(5);
        let mut none = Book::default();
        none.settle_finished(5);
        let mut old = book(35990.0);
        old.settle_finished(0);
        assert_eq!((short.finished, none.finished, old.finished, old.diary.len()), (None, None, Some(true), 0));
    }

    #[test]
    fn a_review_halfway_does_not_finish_the_book() {
        let mut b = book(13000.0);
        b.put_entry(Entry { on: 50, at: 38, grade: 14, again: true, text: " Who to believe?\n".into(), ..Default::default() });
        assert_eq!((b.finished, b.grade, days(&b), b.diary[0].text.as_str()), (None, 10, vec![(50, false, 38, false, 10)], "Who to believe?"));
        // the end comes after it, with the stars the book has
        b.position = 35990.0;
        b.settle_finished(90);
        assert_eq!(days(&b), [(50, false, 38, false, 10), (90, true, 0, false, 10)]);
        // its line is changed, not doubled, and one about an earlier day leaves the book's stars
        let end = Entry { grade: 7, text: "Now I know.".into(), ..b.diary[1].clone() };
        b.put_entry(end);
        b.put_entry(Entry { on: 20, at: 0, grade: 3, ..Default::default() });
        assert_eq!((b.grade, days(&b)), (7, vec![(20, false, 1, false, 3), (50, false, 38, false, 10), (90, true, 0, false, 7)]));
        // with a review it is the reader's: "not finished" and more audio leave it
        b.position = 10.0;
        b.grew();
        assert_eq!((b.finished, b.diary.len()), (None, 3));
        let ids: std::collections::HashSet<u64> = b.diary.iter().map(|e| e.id).collect();
        assert_eq!(ids.len(), 3);
        b.drop_entry(b.diary[0].id);
        assert_eq!(b.diary.len(), 2);
    }

    #[test]
    fn a_line_can_finish_the_book_and_take_it_back() {
        let mut b = book(13000.0);
        b.put_entry(Entry { on: 50, done: true, at: 40, ..Default::default() });
        b.finished = None;
        b.position = 35990.0;
        b.settle_finished(90);
        assert_eq!(days(&b), [(50, true, 0, false, 0), (90, true, 0, true, 0)]);
        b.position = 13000.0;
        for e in b.diary.clone() {
            b.put_entry(Entry { done: false, at: 36, ..e });
        }
        assert_eq!((b.finished, days(&b)), (None, vec![(50, false, 36, false, 0), (90, false, 36, false, 0)]));
        // nobody lives in the future
        b.put_entry(Entry { on: u64::MAX, done: true, ..Default::default() });
        assert!(b.diary[2].on <= now() + 86_400 && b.finished == Some(true));
    }

    #[test]
    fn a_book_without_a_diary_says_nothing_about_it() {
        let json = serde_json::to_string(&book(0.0)).unwrap();
        assert!(!json.contains("diary") && !json.contains("grade") && !json.contains("liked"));
        let b: Book = serde_json::from_str(r#"{"id":"a","liked":true,"diary":[{"id":4,"on":4,"done":true}]}"#).unwrap();
        assert_eq!((b.liked, days(&b)), (true, vec![(4, true, 0, false, 0)]));
    }
}
