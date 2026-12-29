//! Book text alignment: the book's own words (spelling, names, punctuation) with the
//! transcript's timing and speakers. Unique three-word runs found in both texts anchor the
//! match; the stretches between anchors are matched word by word (longest common
//! subsequence); book words the transcript missed share the time around them.

use crate::library::{Chapter, Word};
use std::collections::HashMap;
use std::path::Path;

/// Changes when the match itself does: books matched by an older one are matched again at the next start.
pub const MATCH_V: u32 = 3;

/// What the match found, for the library badge.
pub struct Matched {
    pub words: Vec<Word>,
    /// Share of the book's words in the spoken stretch that the transcript heard (0 to 1); 0 in a book without audio.
    pub share: f64,
    /// The book's own chapters, timed where their first words are heard.
    pub chapters: Vec<Chapter>,
    /// Word ranges (start, end exclusive) the transcript did not hear, timed by sharing the time around them: where the
    /// glow can drift (docs/sync-fix.md, step 2).
    pub guessed: Vec<(usize, usize)>,
    /// Words a paragraph of the book starts at; empty when the file doesn't tell (a PDF).
    pub paras: Vec<usize>,
    /// Which words are the book's: (word here, word of the book, how many in a row).
    pub runs: Vec<(usize, usize, usize)>,
}

/// Everything a book file gives besides its words (owner, 2026-12-21: "getting the data out of the epub").
#[derive(Default)]
pub struct BookText {
    pub words: Vec<String>,
    /// First word of each paragraph, heading or list item, in order.
    pub paras: Vec<usize>,
    /// Table of contents: (index of the entry's first word, title), in reading order.
    pub marks: Vec<(usize, String)>,
    pub title: String,
    pub author: String,
    /// Cover image bytes and the file extension to save them with.
    pub cover: Option<(Vec<u8>, String)>,
    /// Printed pages: (index of the page's first word, its name).
    pub prints: Vec<(usize, String)>,
    /// Footnotes and endnotes: their words, as ranges (end exclusive), in book order.
    pub notes: Vec<(usize, usize)>,
    /// The note numbers in the text; they are no words.
    pub refs: Vec<NoteRef>,
    /// The EPUB's own pages and styles, for the reader's Book page.
    pub look: Option<crate::epub::Look>,
}

/// A note's number in the text.
#[derive(Debug, Clone, PartialEq)]
pub struct NoteRef {
    /// The words of the paragraph it stands in, and the first one after it.
    pub para: std::ops::Range<usize>,
    pub at: usize,
    pub note: usize,
    /// The number as printed: "12", "*".
    pub label: String,
}

// ---------- reading the book ----------

/// The book's words, and from an EPUB its title, author, cover and table of contents.
pub fn book_text(path: &Path) -> Result<BookText, String> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ext == "epub" {
        return crate::epub::read(path);
    }
    if crate::formats::known(&ext) {
        return crate::epub::read_from(std::io::Cursor::new(crate::formats::epub_of(path)?)).map_err(|e| e.replace("this EPUB", "this file"));
    }
    let mut book = BookText::default();
    let text = match ext.as_str() {
        "txt" => {
            let bytes = std::fs::read(path).map_err(|e| format!("Couldn’t read the book text: {e}"))?;
            // plain-text books mark italics as _word_
            let text = crate::formats::decode(&bytes, None).replace('_', "").replace("\r\n", "\n");
            push_tokens(&mut book, &text.replace("\n\n", PARA));
            return Ok(book);
        }
        "pdf" => pdf_text(path)?,
        _ => return Err("This book text format isn’t supported.".into()),
    };
    book.words = tokens(&text);
    Ok(book)
}

/// Splits on whitespace; a token with no letters or digits (a dash, a lone quote) joins the word before.
fn tokens(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in text.split_whitespace() {
        if norm(t).is_empty() {
            if let Some(last) = out.last_mut() {
                last.push_str(t);
                continue;
            }
        }
        out.push(t.to_string());
    }
    out
}

fn pdf_text(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Couldn’t read the PDF: {e}"))?;
    // the PDF reader panics on some broken files: treat that as "no text"
    let text = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&bytes))
        .map_err(|_| "This PDF couldn’t be read; the transcript is kept.".to_string())?
        .map_err(|_| "This PDF couldn’t be read; the transcript is kept.".to_string())?;
    if text.split_whitespace().count() < 50 {
        return Err("This PDF has no text to read (it may be scanned pages); the transcript is kept.".into());
    }
    Ok(pdf_clean(&text))
}

/// Page text joined back into running text: words split at a line end are rejoined,
/// and lines that are only a page number are dropped.
fn pdf_clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.chars().all(|c| c.is_ascii_digit()) {
            out.push('\n');
            continue;
        }
        if out.ends_with('-') && l.starts_with(|c: char| c.is_lowercase()) {
            out.pop();
        } else {
            out.push('\n');
        }
        out.push_str(l);
    }
    out
}

/// Between two paragraphs in a book's text (Unicode's paragraph separator, which also counts as a space).
pub const PARA: &str = "\u{2029}";

/// Adds a page's tokens and where its paragraphs start. One without a single word ("* * *") is an ornament: left out.
fn push_tokens(book: &mut BookText, text: &str) {
    for para in text.split(PARA) {
        let mut t = tokens(para);
        if norm(&t.concat()).is_empty() {
            continue;
        }
        // a paragraph that opens on a lone mark (a dash, a quote) gives it to its first word
        if t.len() > 1 && norm(&t[0]).is_empty() {
            let mark = t.remove(0);
            t[0].insert_str(0, &mark);
        }
        book.paras.push(book.words.len());
        book.words.append(&mut t);
    }
}

// ---------- matching ----------

/// Lowercase letters and digits only, accents folded, so "Holmes," and "holmes" match.
pub fn norm(w: &str) -> String {
    w.chars()
        .flat_map(|c| c.to_lowercase())
        .filter_map(|c| {
            let c = match c {
                'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
                'é' | 'è' | 'ê' | 'ë' => 'e',
                'í' | 'ì' | 'î' | 'ï' => 'i',
                'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
                'ú' | 'ù' | 'û' | 'ü' => 'u',
                'ç' => 'c',
                'ñ' => 'n',
                c => c,
            };
            c.is_alphanumeric().then_some(c)
        })
        .collect()
}

/// Pairs (transcript index, book index), rising in both.
fn match_ranges(a: &[String], b: &[String], a0: usize, a1: usize, b0: usize, b1: usize, out: &mut Vec<(usize, usize)>) {
    if a0 >= a1 || b0 >= b1 {
        return;
    }
    let (na, nb) = (a1 - a0, b1 - b0);
    if na * nb <= 1_500_000 {
        lcs(a, b, a0, a1, b0, b1, out);
        return;
    }
    for n in [3usize, 2, 1] {
        let anchors = anchors(a, b, a0, a1, b0, b1, n);
        if anchors.is_empty() {
            continue;
        }
        let (mut pa, mut pb) = (a0, b0);
        for (x, y) in anchors {
            match_ranges(a, b, pa, x, pb, y, out);
            for k in 0..n {
                out.push((x + k, y + k));
            }
            pa = x + n;
            pb = y + n;
        }
        match_ranges(a, b, pa, a1, pb, b1, out);
        return;
    }
}

/// Starts of n-word runs found exactly once in each range, kept in a chain that rises in both.
fn anchors(a: &[String], b: &[String], a0: usize, a1: usize, b0: usize, b1: usize, n: usize) -> Vec<(usize, usize)> {
    if a1 - a0 < n || b1 - b0 < n {
        return vec![];
    }
    fn count(s: &[String], lo: usize, hi: usize, n: usize) -> HashMap<&[String], (usize, usize)> {
        let mut m: HashMap<&[String], (usize, usize)> = HashMap::new();
        for i in lo..=hi - n {
            let e = m.entry(&s[i..i + n]).or_insert((0, i));
            e.0 += 1;
        }
        m
    }
    let ca = count(a, a0, a1, n);
    let cb = count(b, b0, b1, n);
    let mut pairs: Vec<(usize, usize)> = ca
        .iter()
        .filter(|(_, (k, _))| *k == 1)
        .filter_map(|(g, (_, i))| cb.get(g).filter(|(k, _)| *k == 1).map(|(_, j)| (*i, *j)))
        .collect();
    pairs.sort();
    // keep the longest chain rising in b, and drop runs that overlap the one before
    let chain = rising(&pairs);
    let mut out: Vec<(usize, usize)> = Vec::new();
    for p in chain {
        if out.last().is_none_or(|l| p.0 >= l.0 + n && p.1 >= l.1 + n) {
            out.push(p);
        }
    }
    out
}

/// Longest subsequence of pairs (already sorted by .0) whose .1 rises.
fn rising(pairs: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let mut tails: Vec<usize> = Vec::new();
    let mut prev = vec![usize::MAX; pairs.len()];
    for (i, p) in pairs.iter().enumerate() {
        let k = tails.partition_point(|&t| pairs[t].1 < p.1);
        if k > 0 {
            prev[i] = tails[k - 1];
        }
        if k == tails.len() {
            tails.push(i);
        } else {
            tails[k] = i;
        }
    }
    let mut out = Vec::new();
    let mut at = tails.last().copied().unwrap_or(usize::MAX);
    while at != usize::MAX {
        out.push(pairs[at]);
        at = prev[at];
    }
    out.reverse();
    out
}

fn lcs(a: &[String], b: &[String], a0: usize, a1: usize, b0: usize, b1: usize, out: &mut Vec<(usize, usize)>) {
    let (na, nb) = (a1 - a0, b1 - b0);
    let w = nb + 1;
    let mut t = vec![0u32; (na + 1) * w];
    for i in (0..na).rev() {
        for j in (0..nb).rev() {
            t[i * w + j] = if !a[a0 + i].is_empty() && a[a0 + i] == b[b0 + j] {
                t[(i + 1) * w + j + 1] + 1
            } else {
                t[(i + 1) * w + j].max(t[i * w + j + 1])
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < na && j < nb {
        if !a[a0 + i].is_empty() && a[a0 + i] == b[b0 + j] {
            out.push((a0 + i, b0 + j));
            i += 1;
            j += 1;
        } else if t[(i + 1) * w + j] >= t[i * w + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
}

/// The parts of the chain where the two texts move together: a book that holds more than the audio (a whole book for one
/// chapter) keeps only the spoken stretches. Every solid stretch is kept, not only the longest (owner, 2026-12-21: Dune's
/// audio skips 455 words of the book at 1:15:08, and keeping the longest stretch threw away the whole first hour).
fn dense(pairs: &[(usize, usize)]) -> Vec<(usize, usize)> {
    const MIN_PAIRS: usize = 100;
    let mut segs: Vec<(usize, usize)> = vec![];
    let mut start = 0;
    for i in 1..=pairs.len() {
        let breaks = i == pairs.len() || {
            let (da, db) = (pairs[i].0 - pairs[i - 1].0, pairs[i].1 - pairs[i - 1].1);
            db > 5 * da + 200 || da > 5 * db + 200
        };
        if breaks {
            segs.push((start, i));
            start = i;
        }
    }
    let longest = segs.iter().map(|s| s.1 - s.0).max().unwrap_or(0);
    let solid = |&(s, e): &(usize, usize)| {
        let n = e - s;
        let span = pairs[e - 1].1 - pairs[s].1 + 1;
        n == longest || (n >= MIN_PAIRS && n as f64 / span as f64 >= 0.5)
    };
    segs.iter().filter(|s| solid(s)).flat_map(|&(s, e)| pairs[s..e].iter().copied()).collect()
}

/// Starts and ends the match on five words heard in a row exactly as written: scattered
/// small words ("the", "is") matched inside a front page or a licence never open the book.
fn solid_edges(pairs: &[(usize, usize)]) -> &[(usize, usize)] {
    const RUN: usize = 5;
    let run_at = |i: usize| (1..RUN).all(|k| pairs[i + k].0 == pairs[i].0 + k && pairs[i + k].1 == pairs[i].1 + k);
    if pairs.len() < RUN {
        return &pairs[..0];
    }
    let Some(lo) = (0..=pairs.len() - RUN).find(|&i| run_at(i)) else { return &pairs[..0] };
    let hi = (lo..=pairs.len() - RUN).rev().find(|&i| run_at(i)).unwrap_or(lo) + RUN;
    &pairs[lo..hi]
}

/// A note the reader reads aloud: the heard words it takes, and which of them are which words of the book.
struct Told {
    heard: std::ops::Range<usize>,
    note: (usize, usize),
    pairs: Vec<(usize, usize)>,
}

/// The notes that are read aloud, in the order heard, wherever they stand in the book. Most of a note's words must be there
/// in a row, on words the text itself has no use for (`taken`): a few small words in common are never a note.
fn told(a: &[String], b: &[String], notes: &[(usize, usize)], taken: &[bool]) -> Vec<Told> {
    let mut grams: HashMap<&[String], Vec<(usize, usize)>> = HashMap::new();
    for (k, &(from, to)) in notes.iter().enumerate() {
        for q in from..(to + 1).saturating_sub(3).max(from) {
            grams.entry(&b[q..q + 3]).or_default().push((k, q - from));
        }
    }
    // where each note would start, by every three words of it that are heard
    let mut starts: Vec<Vec<isize>> = vec![vec![]; notes.len()];
    if !grams.is_empty() {
        for (p, g) in a.windows(3).enumerate() {
            for &(k, q) in grams.get(g).into_iter().flatten() {
                starts[k].push(p as isize - q as isize);
            }
        }
    }
    let mut out: Vec<Told> = vec![];
    for (k, &(from, to)) in notes.iter().enumerate() {
        let (at, n) = (&mut starts[k], to - from);
        at.sort_unstable();
        let slack = n / 4 + 3;
        let near = |i: usize| at.partition_point(|&s| s <= at[i] + slack as isize) - i;
        let Some(best) = (0..at.len()).max_by_key(|&i| (near(i), std::cmp::Reverse(i))) else { continue };
        if near(best) * 4 < n - 2 {
            continue;
        }
        let lo = (at[best] - 2).max(0) as usize;
        let hi = ((at[best] + 2).max(0) as usize + n + slack).min(a.len());
        let mut pairs = vec![];
        lcs(a, b, lo, hi, from, to, &mut pairs);
        // a small word on its own, away from the rest, is not where the note starts or ends
        let far = |p: (usize, usize), q: (usize, usize)| q.0 - p.0 > q.1 - p.1 + 3;
        while pairs.len() > 1 && far(pairs[0], pairs[1]) {
            pairs.remove(0);
        }
        while pairs.len() > 1 && far(pairs[pairs.len() - 2], pairs[pairs.len() - 1]) {
            pairs.pop();
        }
        if pairs.len() < 3 || pairs.len() * 10 < n * 6 {
            continue;
        }
        let (mut x0, mut x1) = (pairs[0].0, pairs[pairs.len() - 1].0 + 1);
        let used = taken[x0..x1].iter().filter(|t| **t).count();
        if used * 4 > x1 - x0 || out.iter().any(|t| t.heard.start < x1 && x0 < t.heard.end) {
            continue;
        }
        // its first or last words may have been misheard
        let free = |x: usize| !taken[x] && !out.iter().any(|t| t.heard.contains(&x));
        let (lead, tail) = (pairs[0].1 - from, to - 1 - pairs[pairs.len() - 1].1);
        x0 = (x0.saturating_sub(lead)..x0).rev().take_while(|&x| free(x)).last().unwrap_or(x0);
        x1 = (x1..(x1 + tail).min(a.len())).take_while(|&x| free(x)).last().map_or(x1, |x| x + 1);
        out.push(Told { heard: x0..x1, note: (from, to), pairs });
    }
    out.sort_by_key(|t| t.heard.start);
    out
}

/// How alike two stretches of text sound when written down, 0 to 1.
fn alike(a: &str, b: &str) -> f64 {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    1.0 - edits(&a, &b) as f64 / a.len().max(b.len()).max(1) as f64
}

/// The reader says something else than the book here, not the same words misheard. In Dune (21 h, read as written) a misheard
/// stretch is at least 0.36 alike, however strange its names; a number read out ("AR-81088587") looks like nothing it says.
fn differs(heard: &[Word], book: &[&str]) -> bool {
    const LONGEST: usize = 200;
    if heard.len() < 4 || book.iter().any(|w| w.chars().any(|c| c.is_ascii_digit())) {
        return false;
    }
    let a: String = heard.iter().take(LONGEST).map(|w| norm(&w.0)).collect();
    let b: String = book.iter().take(LONGEST).map(|w| norm(w)).collect();
    alike(&a, &b) < 0.35
}

/// Which words are phrases the engine made up when it looped on a few words: six words within 0.6 s, which nobody can say
/// (`rushed` in worker.py keeps them out of new books).
pub fn made_up(heard: &[Word]) -> Vec<bool> {
    let mut made_up = vec![false; heard.len()];
    for (i, w) in heard.windows(6).enumerate() {
        if w[5].2 - w[0].1 < 0.6 {
            made_up[i..i + 6].fill(true);
        }
    }
    made_up
}

/// The words without the made-up phrases.
pub fn without_loops(heard: &[Word]) -> Vec<Word> {
    heard.iter().zip(made_up(heard)).filter(|(_, m)| !m).map(|(w, _)| w.clone()).collect()
}

/// The matched words as they are put together, in the order heard.
struct Out<'a> {
    heard: &'a [Word],
    book: &'a [String],
    starts: &'a [usize],
    words: Vec<Word>,
    guessed: Vec<(usize, usize)>,
    paras: Vec<usize>,
    runs: Vec<(usize, usize, usize)>,
    /// The book's paragraph the words are in.
    open: Option<usize>,
    /// The next word starts a run of its own: a note never shares one with the text.
    cut: bool,
}

impl Out<'_> {
    fn put(&mut self, y: usize, t0: f64, t1: f64, voice: usize) {
        let at = self.words.len();
        // a paragraph starts where the words come from another one than the word before: its own first word may not be heard
        let p = Some(self.starts.partition_point(|&s| s <= y));
        if p != self.open && !self.starts.is_empty() {
            self.paras.push(at);
            self.open = p;
        }
        match self.runs.last_mut() {
            Some((a, b, n)) if !self.cut && *a + *n == at && *b + *n == y => *n += 1,
            _ => self.runs.push((at, y, 1)),
        }
        self.cut = false;
        self.words.push((self.book[y].clone(), t0, t1, voice));
    }

    fn say(&mut self, r: std::ops::Range<usize>) {
        self.words.extend_from_slice(&self.heard[r]);
    }

    /// Between two matched words: heard words `r` and the book's words `ys`. `before`: when the word before ended, and its voice.
    fn fill(&mut self, r: std::ops::Range<usize>, ys: &[usize], before: (f64, usize)) {
        let gap_a = &self.heard[r.clone()];
        // nobody says over 10 words a second: the engine made them up
        let spoken = gap_a.first().zip(gap_a.last()).is_some_and(|(f, l)| (l.2 - f.1) * 10.0 >= gap_a.len() as f64);
        if ys.is_empty() {
            // the reader said more than the book holds (an intro, a correction): keep it. A lone word is nearly always a
            // misheard one, and a few words the ones beside them heard twice.
            let n = gap_a.len();
            let same = |o: Option<&[Word]>| o.is_some_and(|o| o.iter().zip(gap_a).all(|(x, y)| norm(&x.0) == norm(&y.0)));
            if spoken && (n > 3 || n > 1 && !same(r.start.checked_sub(n).map(|p| &self.heard[p..r.start])) && !same(self.heard.get(r.end..r.end + n))) {
                self.say(r);
            }
            return;
        }
        if ys.len() > 3 * gap_a.len() + 20 {
            // the audio skipped this part of the book (a table, a letter), or the engine did: then the two or three words
            // heard are what is left of the book's, misheard
            if spoken && gap_a.len() > 3 {
                self.say(r);
            }
            return;
        }
        if spoken && differs(gap_a, &ys.iter().map(|&y| self.book[y].as_str()).collect::<Vec<_>>()) {
            // until 2026-12-25 the book's words were spread over it, and the text stood still while something else was read
            self.say(r);
            return;
        }
        // heard words can overlap a little (an end past the next start): never run past the next word
        let next_t = self.heard.get(r.end).map_or(f64::MAX, |w| w.1);
        let (t0, t1) = match (gap_a.first(), gap_a.last()) {
            (Some(f), Some(l)) => (f.1.min(next_t), l.2.min(next_t)),
            _ => (before.0.min(next_t), next_t),
        };
        let voices: Vec<usize> = gap_a.iter().map(|w| w.3).collect();
        let chars: Vec<f64> = ys.iter().map(|&y| self.book[y].chars().count().max(1) as f64).collect();
        let total: f64 = chars.iter().sum();
        let mut t = t0;
        self.guessed.push((self.words.len(), self.words.len() + ys.len()));
        for (i, &y) in ys.iter().enumerate() {
            let d = (t1 - t0) * chars[i] / total;
            let voice = if voices.is_empty() { before.1 } else { voices[(i * voices.len() / ys.len()).min(voices.len() - 1)] };
            self.put(y, t, t + d, voice);
            t += d;
        }
    }

    /// A note, from its first word to its last.
    fn tell(&mut self, n: &Told) {
        self.cut = true;
        let (mut x, mut y) = (n.heard.start, n.note.0);
        for &(px, py) in &n.pairs {
            // words before the first one heard have no time of their own
            if px > x || y > n.note.0 {
                let ys: Vec<usize> = (y..py).collect();
                let before = if x > 0 { (self.heard[x - 1].2, self.heard[x - 1].3) } else { (0.0, self.heard[x].3) };
                self.fill(x..px, &ys, before);
            }
            self.put(py, self.heard[px].1, self.heard[px].2, self.heard[px].3);
            (x, y) = (px + 1, py + 1);
        }
        if n.heard.end > x {
            let ys: Vec<usize> = (y..n.note.1).collect();
            self.fill(x..n.heard.end, &ys, (self.heard[x - 1].2, self.heard[x - 1].3));
        }
        self.cut = true;
    }
}

/// The book's words with the transcript's timing. None when too little matched to trust. `notes`: the words of its
/// footnotes, which the text goes on without; one that is read aloud stands where it is heard.
pub fn align(heard: &[Word], book: &[String], marks: &[(usize, String)], starts: &[usize], notes: &[(usize, usize)]) -> Option<Matched> {
    let a: Vec<String> = heard.iter().map(|w| norm(&w.0)).collect();
    let all: Vec<String> = book.iter().map(|w| norm(w)).collect();
    // the text alone, and the word of the book each of its words is
    let text = without(book.len(), notes);
    let b: Vec<String> = text.iter().map(|&y| all[y].clone()).collect();
    let mut pairs = Vec::new();
    match_ranges(&a, &b, 0, a.len(), 0, b.len(), &mut pairs);
    let pairs = dense(&pairs);
    let mut pairs = solid_edges(&pairs).to_vec();
    let span = pairs.last()?.1 - pairs.first()?.1 + 1;
    let share = pairs.len() as f64 / span as f64;
    if pairs.len() < 20 || share < 0.5 {
        return None;
    }
    whole_sentences(heard, &a, &b, &mut pairs);
    let mut taken = vec![false; a.len()];
    pairs.iter().for_each(|p| taken[p.0] = true);
    let told = told(&a, &all, notes, &taken);
    if !told.is_empty() {
        pairs.retain(|p| !told[..told.partition_point(|t| t.heard.start <= p.0)].last().is_some_and(|t| t.heard.contains(&p.0)));
    }
    let (first, last) = (*pairs.first()?, *pairs.last()?);
    // the notes read in this stretch, and what is heard around them
    let parted = |r: std::ops::Range<usize>| {
        let inside = &told[told.partition_point(|t| t.heard.start < r.start)..told.partition_point(|t| t.heard.start < r.end)];
        let edges: Vec<usize> = std::iter::once(r.start).chain(inside.iter().flat_map(|t| [t.heard.start, t.heard.end])).chain([r.end]).collect();
        (inside, edges.chunks(2).map(|c| c[0]..c[1]).collect::<Vec<_>>())
    };

    let mut out = Out { heard, book, starts, words: vec![], guessed: vec![], paras: vec![], runs: vec![], open: None, cut: false };
    let (inside, free) = parted(0..first.0);
    for (i, r) in free.into_iter().enumerate() {
        out.say(r);
        if let Some(n) = inside.get(i) {
            out.tell(n);
        }
    }
    for k in 0..pairs.len() {
        let (x, y) = pairs[k];
        let h = &heard[x];
        out.put(text[y], h.1, h.2, h.3);
        let Some(&(nx, ny)) = pairs.get(k + 1) else { break };
        let (inside, free) = parted(x + 1..nx);
        // the book's own words go where most is heard beside the notes
        let main = (0..free.len()).max_by_key(|&i| (free[i].len(), std::cmp::Reverse(i))).unwrap_or(0);
        for (i, r) in free.into_iter().enumerate() {
            let before = &heard[r.start - 1];
            out.fill(r, if i == main { &text[y + 1..ny] } else { &[] }, (before.2, before.3));
            if let Some(n) = inside.get(i) {
                out.tell(n);
            }
        }
    }
    // what is read after the book ends
    let (inside, free) = parted(last.0 + 1..heard.len());
    for (i, r) in free.into_iter().enumerate() {
        if !starts.is_empty() && !r.is_empty() {
            out.paras.push(out.words.len());
        }
        out.say(r);
        if let Some(n) = inside.get(i) {
            out.tell(n);
        }
    }
    let Out { mut words, guessed, paras, runs, .. } = out;
    fix_names(&mut words, book);
    let chapters = chapters_at(&words, &in_text(&runs, notes), marks, book.len());
    Some(Matched { words, share, chapters, guessed, paras, runs })
}

/// A book without audio (reading.rs): every word of the text but its notes, word `i` taking the seconds `secs(i)` to `secs(i + 1)`.
pub fn lay_out(book: &BookText, secs: impl Fn(usize) -> f64) -> Matched {
    let text = without(book.words.len(), &book.notes);
    let mut out = Out { heard: &[], book: &book.words, starts: &book.paras, words: Vec::with_capacity(text.len()), guessed: vec![], paras: vec![], runs: vec![], open: None, cut: false };
    for (i, &y) in text.iter().enumerate() {
        out.put(y, secs(i), secs(i + 1), 0);
    }
    let chapters = contents(&text, &book.marks, &book.title).into_iter().map(|(i, title)| Chapter { title, start: secs(i) }).collect();
    let Out { words, guessed, paras, runs, .. } = out;
    Matched { words, share: 0.0, chapters, guessed, paras, runs }
}

/// The table of contents of a book without audio: the word each chapter starts at, counted without the notes. A cover without a
/// word is left out, and entries that start together ("Part One", then "Chapter 1") make one chapter, which front pages don't
/// name when another can. What comes before the first entry goes by the book's own title.
fn contents(text: &[usize], marks: &[(usize, String)], title: &str) -> Vec<(usize, String)> {
    const CLOSE: usize = 50;
    let mut out: Vec<(usize, String)> = vec![];
    for (k, (at, name)) in marks.iter().enumerate() {
        let i = text.partition_point(|y| y < at);
        let next = marks[k + 1..].iter().map(|m| m.0).find(|n| n > at).unwrap_or(usize::MAX);
        // nothing of it is in the text: it holds only notes, or stands after the last word
        if text.get(i).is_none_or(|&y| y >= next) {
            continue;
        }
        match out.last_mut().filter(|l| i < l.0 + CLOSE) {
            Some(l) if front(&l.1) && (!front(name) || l.0 == i) => l.1 = name.clone(),
            Some(_) if front(name) => {}
            Some(l) => l.1 = format!("{} · {name}", l.1),
            None => out.push((i, name.clone())),
        }
    }
    match out.first_mut() {
        Some(f) if f.0 < CLOSE || f.1 == title => f.0 = 0,
        Some(f) => {
            let title = if title.is_empty() { f.1.clone() } else { title.to_string() };
            out.insert(0, (0, title));
        }
        None => {}
    }
    if out.len() < 2 { vec![] } else { out }
}

/// Whether a table-of-contents entry is one of the pages around the story.
fn front(title: &str) -> bool {
    const PAGES: [&str; 13] = ["cover", "title page", "copyright", "dedication", "contents", "table of contents", "also by", "about the author", "praise", "acknowledg", "next reads", "newsletter", "epigraph"];
    let low = title.to_lowercase();
    PAGES.iter().any(|x| low.starts_with(x))
}

/// "in your [jaw? He touched Leto's] jaw?" and "in your jaw? [He touched Leto's jaw?]" match equally well: what only the
/// audio says starts after a sentence where it can.
fn whole_sentences(heard: &[Word], a: &[String], b: &[String], pairs: &mut [(usize, usize)]) {
    let ends = |x: usize| heard[x].0.trim_end_matches(|c: char| "”\"’')]".contains(c)).ends_with(['.', '?', '!', '…']);
    for k in 1..pairs.len() {
        // the words that could move over, up to the end of a sentence; past six the two texts just say the same thing twice
        let (x, y) = pairs[k - 1];
        if pairs[k].1 != y + 1 || pairs[k].0 < x + 3 || ends(x) {
            continue;
        }
        let fits = |i: usize| pairs.get(k + i - 1).is_some_and(|p| p.1 == y + i && p.0 == pairs[k].0 + i - 1) && x + i < pairs[k].0 && a[x + i] == b[y + i];
        let Some(n) = (1..=6).take_while(|&i| fits(i)).find(|&i| ends(x + i)) else { continue };
        for i in 1..=n {
            pairs[k + i - 1].0 = x + i;
        }
    }
}

/// The words of a book of `n` that are in none of its notes.
fn without(n: usize, notes: &[(usize, usize)]) -> Vec<usize> {
    let mut text = vec![true; n];
    notes.iter().for_each(|&(a, b)| text[a..b].fill(false));
    (0..n).filter(|&y| text[y]).collect()
}

/// The runs of the text itself, without the notes that are read aloud: they rise in the book as they do in the audio.
fn in_text(runs: &[(usize, usize, usize)], notes: &[(usize, usize)]) -> Vec<(usize, usize, usize)> {
    runs.iter().copied().filter(|r| !notes.iter().any(|n| n.0 <= r.1 && r.1 < n.1)).collect()
}

/// What the reader needs to know about the match besides the words, saved as words.guessed.json: the word count it
/// belongs to (the reader drops it when words.json changed since), the guessed timing, the book's paragraphs, which words
/// are the book's, and the printed page each word is on: the EPUB's own, or an estimate (`pagesEst`). A book without audio
/// always has one or the other: a page is the only place it can name.
pub fn known(m: &Matched, book: &BookText) -> serde_json::Value {
    // words a printed novel's page holds, about
    const EST: usize = 300;
    let est = book.prints.is_empty() && (book.look.is_some() || m.share == 0.0);
    let prints: Vec<(usize, String)> = if est { (0..book.words.len().div_ceil(EST)).map(|k| (k * EST, (k + 1).to_string())).collect() } else { book.prints.clone() };
    // a page starts at its first heard word; of pages that start at the same one, only the last is being read
    let mut pages: Vec<(usize, String)> = vec![];
    // a note read aloud in the middle of a page is printed on another one
    let text = in_text(&m.runs, &book.notes);
    for (y, name) in prints {
        let k = text.partition_point(|&(_, b, n)| b + n <= y);
        let Some(&(a, b, _)) = text.get(k) else { break };
        let at = a + y.saturating_sub(b);
        match pages.last_mut() {
            Some(l) if l.0 == at => l.1 = name,
            _ => pages.push((at, name)),
        }
    }
    let notes: Vec<_> = book.refs.iter().filter_map(|r| Some((after(&m.runs, r)?, r.note, &r.label))).collect();
    serde_json::json!({ "v": MATCH_V, "notes": notes, "n": m.words.len(), "ranges": m.guessed, "paras": m.paras, "runs": m.runs, "pages": pages, "pagesEst": est, "look": book.look.as_ref().map_or(0, |_| crate::epub::LOOK_V) })
}

/// The word here that a note's number stands after: the last one before it in its paragraph, or the first after it when the
/// paragraph's start is not read. None when none of the paragraph is: then its number is not on the page either.
fn after(runs: &[(usize, usize, usize)], r: &NoteRef) -> Option<usize> {
    let here = |y: usize| runs.iter().find(|&&(_, b, n)| b <= y && y < b + n).map(|&(a, b, _)| a + y - b);
    (r.para.start..r.at).rev().find_map(here).or_else(|| (r.at..r.para.end).find_map(here))
}

/// Heard words left in (an intro, a stretch the matcher couldn't place) still carry the transcriber's guesses at names
/// ("Harkonans", "Sardakar"). A word the book never uses takes the spelling of a name the book uses at least 3 times when
/// they differ by about a letter in four: 20 right spellings make the 21st one wrong (owner, 2026-12-21).
fn fix_names(words: &mut [Word], book: &[String]) {
    let mut seen: HashMap<String, HashMap<&str, usize>> = HashMap::new();
    for w in book {
        let n = norm(w);
        if !n.is_empty() {
            *seen.entry(n).or_default().entry(w.trim_matches(|c: char| !c.is_alphanumeric())).or_default() += 1;
        }
    }
    let names: Vec<(Vec<char>, String)> = seen
        .iter()
        .filter(|(n, forms)| forms.values().sum::<usize>() >= 3 && n.chars().count() >= 4)
        .filter_map(|(n, forms)| name_form(forms).map(|f| (n.chars().collect(), f)))
        .collect();
    for w in words.iter_mut() {
        let n = norm(&w.0);
        if n.chars().count() < 4 || seen.contains_key(&n) {
            continue;
        }
        let h: Vec<char> = n.chars().collect();
        let best = names
            .iter()
            .filter(|(c, _)| c.len().abs_diff(h.len()) <= h.len() / 4 + 1)
            .map(|(c, form)| (edits(&h, c), form))
            .min_by_key(|(d, _)| *d);
        if let Some((d, form)) = best {
            if d * 4 <= h.len().max(4) {
                let lead: String = w.0.chars().take_while(|c| !c.is_alphanumeric()).collect();
                let tail: String = w.0.chars().rev().take_while(|c| !c.is_alphanumeric()).collect::<Vec<_>>().into_iter().rev().collect();
                w.0 = format!("{lead}{form}{tail}");
            }
        }
    }
}

/// The book's usual spelling of a name (a word capitalized nine times in ten), never a heading's all-caps.
fn name_form(forms: &HashMap<&str, usize>) -> Option<String> {
    let caps = |f: &str| f.chars().any(|c| c.is_lowercase());
    let (f, _) = forms.iter().filter(|(f, _)| caps(f)).max_by_key(|(f, k)| (**k, std::cmp::Reverse(**f)))?;
    let upper = |f: &str| f.chars().next().is_some_and(|c| c.is_uppercase());
    let capped: usize = forms.iter().filter(|(f, _)| upper(f)).map(|(_, k)| k).sum();
    // a name is capitalized nearly everywhere; "It'll" is only at the start of sentences
    (upper(f) && capped * 10 >= forms.values().sum::<usize>() * 9).then(|| f.to_string())
}

fn edits(a: &[char], b: &[char]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut prev = row[0];
        row[0] = i;
        for j in 1..=b.len() {
            let cur = row[j];
            row[j] = (prev + (a[i - 1] != b[j - 1]) as usize).min(row[j] + 1).min(row[j - 1] + 1);
            prev = cur;
        }
    }
    row[b.len()]
}

/// The most words an entry has that is a heading and nothing more.
const HEADING: usize = 20;

/// Each table-of-contents entry, timed at its first word here, also when that word's own time was guessed: timed at the
/// first word surely heard, a misheard heading stood at the end of the chapter before (Catch-22, 2026-12-27). `words` and
/// `runs`: the matched words and which of them are the text's; `n`: the book's words. Entries the audio skips (a cover, a
/// copyright page) are left out, but a bare heading right above one that is heard gives it its name too ("I. A Scandal in
/// Bohemia", read as "Adventure one", above "I."); entries heard within 20 s of each other ("Book One", then "Chapter 1")
/// make one chapter; what comes before the first one (the audiobook's opening) becomes "Intro".
fn chapters_at(words: &[Word], runs: &[(usize, usize, usize)], marks: &[(usize, String)], n: usize) -> Vec<Chapter> {
    let mut out: Vec<Chapter> = vec![];
    // headings right before the entry at hand that weren't heard as they are written
    let mut above: Vec<&str> = vec![];
    let heard = |from: usize, to: usize| runs.iter().map(|&(_, b, n)| (b + n).min(to).saturating_sub(b.max(from))).sum::<usize>();
    for (k, (at, title)) in marks.iter().enumerate() {
        if front(title) {
            above.clear();
            continue;
        }
        let next = marks.get(k + 1).map_or(n, |m| m.0).max(*at + 1);
        let Some(&(a, b, _)) = runs.get(runs.partition_point(|&(_, b, n)| b + n <= *at)) else { continue };
        let over = std::mem::take(&mut above);
        let y = b.max(*at);
        // it must be heard before the next entry starts, and from near its heading; or most of it is, only not how it starts
        if y >= next || y > at + 300 && heard(*at, next) * 2 < next - at {
            if next - at <= HEADING {
                above = over;
                above.push(title);
            }
            continue;
        }
        let t = words[a + y - b].1;
        let title = [&over[..], &[title.as_str()]].concat().join(" · ");
        if let Some(last) = out.last_mut() {
            if t < last.start + 20.0 {
                last.title = format!("{} · {title}", last.title);
                continue;
            }
        }
        out.push(Chapter { title, start: t });
    }
    if out.len() < 2 {
        return vec![];
    }
    if out[0].start > 1.0 {
        out.insert(0, Chapter { title: "Intro".into(), start: 0.0 });
    }
    out
}

/// Whether a book's chapters are ones an earlier match took from these marks, not the audio file's own.
pub fn from_marks(chapters: &[Chapter], marks: &[(usize, String)]) -> bool {
    let known = |t: &str| t == "Intro" || marks.iter().any(|m| m.1 == t);
    !chapters.is_empty() && chapters.iter().all(|c| known(&c.title) || c.title.split(" · ").all(known))
}

/// "11", "XI", "Chapter": what a heading has before its name.
fn numbers(w: &str) -> bool {
    ["chapter", "part", "book", "capitulo", "parte", "livro"].contains(&w) || !w.is_empty() && (w.chars().all(|c| c.is_ascii_digit()) || w.chars().all(|c| "ivxlc".contains(c)))
}

/// Contents that point just after a heading, not at it, are moved back to it: the heading belongs to what it names.
pub fn to_headings(words: &[String], paras: &[usize], marks: &mut [(usize, String)]) {
    for (at, title) in marks.iter_mut() {
        let name: Vec<String> = title.split_whitespace().map(norm).filter(|w| !w.is_empty()).collect();
        let is = |from: usize| words.get(from..from + name.len()).is_some_and(|ws| ws.iter().zip(&name).all(|(w, n)| norm(w) == *n));
        if name.is_empty() || *at < name.len() || is(*at) || !is(*at - name.len()) {
            continue;
        }
        let from = *at - name.len();
        // only when nothing else is in its paragraph but a number the list may leave out ("11 Captain Black"): a text can end
        // on the same words
        let para = paras[..paras.partition_point(|&p| p <= from)].last().copied().unwrap_or(0);
        if words[para..from].iter().all(|w| numbers(&norm(w))) {
            *at = para;
        }
    }
    marks.sort_by_key(|m| m.0);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A made-up chapter: its heading, then `n` words no other one has.
    fn chapter(heading: &str, name: char, n: usize) -> String {
        format!("{heading} {}", (0..n).map(|i| format!("{name}{i}")).collect::<Vec<_>>().join(" "))
    }

    #[test]
    fn a_chapter_starts_at_its_heading_also_when_that_is_misheard() {
        let (one, two, three) = (chapter("1 Yossarian", 'a', 60), chapter("2 Clevinger", 'b', 60), chapter("3 Havermeyer", 'c', 60));
        let book = tokens(&format!("{one} {two} {three}"));
        let marks = [(0, "Yossarian".to_string()), (62, "Clevinger".to_string()), (124, "Havermeyer".to_string())];
        let h = heard(&format!("{one} {} {three}", two.replace("2 Clevinger", "two cleavage her")));
        let m = align(&h, &book, &marks, &[0, 2, 62, 64, 124, 126], &[]).expect("matched");
        assert_eq!(m.chapters.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["Yossarian", "Clevinger", "Havermeyer"]);
        let at = m.words.iter().position(|w| w.0 == "Clevinger").expect("the heading is on the page");
        assert_eq!((m.words[at - 1].0.as_str(), m.words[at - 1].1), ("2", m.chapters[1].start));
    }

    #[test]
    fn a_chapter_whose_start_is_not_heard_is_still_there() {
        let (one, two, three) = (chapter("1 Yossarian", 'a', 600), chapter("2 Clevinger", 'b', 900), chapter("3 Havermeyer", 'c', 600));
        let book = tokens(&format!("{one} {two} {three}"));
        let marks = [(0, "Yossarian".to_string()), (602, "Clevinger".to_string()), (1504, "Havermeyer".to_string())];
        // the first `k` words of the second chapter are missing from the transcript
        let titles = |k: usize| {
            let rest = two.split(' ').skip(k).collect::<Vec<_>>().join(" ");
            let m = align(&heard(&format!("{one} {rest} {three}")), &book, &marks, &[], &[]).expect("matched");
            m.chapters.into_iter().map(|c| c.title).collect::<Vec<_>>()
        };
        assert_eq!(titles(400), ["Yossarian", "Clevinger", "Havermeyer"]);
        // only its last words are heard: that is not the chapter
        assert_eq!(titles(870), ["Yossarian", "Havermeyer"]);
    }

    #[test]
    fn a_heading_read_differently_gives_its_name_to_the_chapter_under_it() {
        let parts = [chapter("I. A SCANDAL IN BOHEMIA I.", 'a', 60), chapter("II.", 'b', 60), chapter("II. THE RED-HEADED LEAGUE", 'c', 60)];
        let book = tokens(&format!("Copyright {} {}", (0..40).map(|i| format!("z{i}")).collect::<Vec<_>>().join(" "), parts.join(" ")));
        let marks = [(0, "Rights"), (41, "I. A SCANDAL IN BOHEMIA"), (46, "I."), (107, "II."), (168, "II. THE RED-HEADED LEAGUE")].map(|(i, t)| (i, t.to_string()));
        let h = heard(&format!("adventure one section {}", parts.join(" ").replace("I. A SCANDAL IN BOHEMIA I.", "one")));
        let m = align(&h, &book, &marks, &[], &[]).expect("matched");
        assert_eq!(m.chapters.iter().map(|c| c.title.as_str()).filter(|t| *t != "Intro").collect::<Vec<_>>(), ["I. A SCANDAL IN BOHEMIA · I.", "II.", "II. THE RED-HEADED LEAGUE"]);
        assert!(from_marks(&m.chapters, &marks));
    }

    #[test]
    fn contents_that_point_after_a_heading_move_to_it() {
        let words = tokens("the end. 11 CAPTAIN BLACK Corporal Kolodny learned about it 12 BOLOGNA Actually it was the end. THE END Dobbs");
        let paras = [0, 2, 5, 10, 12, 17, 19];
        let mut marks = vec![(5, "Captain Black".to_string()), (12, "12 Bologna".to_string()), (12, "Actually it".to_string()), (19, "The End".to_string())];
        to_headings(&words, &paras, &mut marks);
        assert_eq!(marks.iter().map(|m| m.0).collect::<Vec<_>>(), [2, 10, 12, 17]);
        // a paragraph that only ends on the title's words is no heading
        let mut marks = vec![(17, "Was the end".to_string())];
        to_headings(&words, &paras, &mut marks);
        assert_eq!(marks[0].0, 17);
    }

    #[test]
    fn knows_which_chapters_came_from_the_book() {
        let marks = [(0, "Part One".to_string()), (3, "One".to_string()), (90, "Two".to_string())];
        let named = |t: &[&str]| t.iter().map(|t| Chapter { title: t.to_string(), start: 0.0 }).collect::<Vec<_>>();
        assert!(from_marks(&named(&["Intro", "Part One · One", "Two"]), &marks));
        assert!(!from_marks(&named(&["Chapter 01", "Two"]), &marks) && !from_marks(&[], &marks));
    }

    #[test]
    fn old_text_files_keep_their_quotes_and_dashes() {
        let decode = |b: &[u8]| crate::formats::decode(b, None);
        assert_eq!(decode(b"\x93Don\x92t\x94 \x97 caf\xe9\x85"), "“Don’t” — café…");
        let wide = |of: fn(u16) -> [u8; 2]| "\u{feff}“Olá”".encode_utf16().flat_map(of).collect::<Vec<u8>>();
        assert_eq!((decode(&wide(u16::to_le_bytes)), decode(&wide(u16::to_be_bytes))), ("“Olá”".into(), "“Olá”".into()));
        assert_eq!(decode("\u{feff}“Olá”".as_bytes()), "“Olá”");
    }

    fn heard(text: &str) -> Vec<Word> {
        text.split_whitespace().enumerate().map(|(i, w)| (w.to_string(), i as f64, i as f64 + 0.5, 0)).collect()
    }

    #[test]
    fn book_spelling_with_heard_timing() {
        let book = tokens(&"Sherlock Holmes took his bottle from the corner of the mantelpiece, and his hypodermic syringe from its neat morocco case. ".repeat(3));
        let mut h = heard(&"sherlock holmes took his bottle from the corner of the mantel piece and his hypodermic syringe from its neat morocco case".repeat(3).replace("casesherlock", "case sherlock"));
        h[3].3 = 1;
        let m = align(&h, &book, &[], &[], &[]).expect("matched");
        assert_eq!(m.words[0].0, "Sherlock");
        assert_eq!(m.words[3], ("his".to_string(), 3.0, 3.5, 1));
        assert!(m.words.iter().any(|w| w.0 == "mantelpiece,"));
        assert!(m.share > 0.9);
        assert!(m.words.windows(2).all(|p| p[1].1 >= p[0].1));
    }

    #[test]
    fn marks_the_words_whose_timing_was_guessed() {
        let story = "it was the best of times it was the worst of times it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        // the transcript missed "worst of" in the book's "the worst of times"
        let book = tokens(story);
        let h = heard(&story.replacen("worst of ", "", 1));
        let m = align(&h, &book, &[], &[], &[]).expect("matched");
        assert_eq!(m.guessed.len(), 1);
        let (a, b) = m.guessed[0];
        let got: Vec<&str> = m.words[a..b].iter().map(|w| w.0.as_str()).collect();
        assert_eq!(got, ["worst", "of"]);
    }

    #[test]
    fn what_only_the_audio_says_stands_between_the_books_words() {
        let story = "it was the best of times it was the worst of times it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        let book = tokens(&story.replacen("age of wisdom", "age of quiet lamps and wisdom", 1));
        let text = |said: &str| {
            let m = align(&heard(said), &book, &[], &[], &[]).expect("matched");
            m.words.iter().map(|w| w.0.clone()).collect::<Vec<_>>().join(" ")
        };
        // another wording: the reader's own words, not the book's stretched over them
        let other = story.replacen("age of wisdom", "age of some big yellow dogs who barked wisdom", 1);
        assert_eq!(text(&other), other);
        // misheard: the book's words
        let misheard = story.replacen("age of wisdom", "age of quite lambs end wisdom", 1);
        assert_eq!(text(&misheard), book.join(" "));
        // an aside is kept, a lone word and words heard twice are not
        let base = book.join(" ");
        let aside = base.replacen("the worst", "oh dear the worst", 1);
        assert_eq!(text(&aside), aside);
        assert_eq!(text(&base.replacen("the worst", "uh the worst", 1)), base);
        // nor are words said faster than anyone speaks
        let mut fast = heard(&aside);
        let at = fast.iter().position(|w| w.0 == "oh").unwrap();
        for (i, w) in fast[at..at + 2].iter_mut().enumerate() {
            (w.1, w.2) = (w.1.min(at as f64) + i as f64 * 0.05, at as f64 + (i + 1) as f64 * 0.05);
        }
        let m = align(&fast, &book, &[], &[], &[]).expect("matched");
        assert_eq!(m.words.iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" "), base);
        assert_eq!(text(&base.replacen("the worst of", "the worst the worst of", 1)), base);
    }

    #[test]
    fn what_only_the_audio_says_starts_after_a_sentence() {
        let story = "it was the best of times it was the worst of times. it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        let said = story.replacen("worst of times.", "worst of times. he looked at the times.", 1);
        let m = align(&heard(&said), &tokens(story), &[], &[], &[]).expect("matched");
        assert_eq!(m.runs, vec![(0, 0, 12), (17, 12, 18)]);
    }

    #[test]
    fn scraps_beside_a_skipped_part_are_no_words() {
        let told = |r: std::ops::Range<usize>| r.map(|i| format!("word{i}")).collect::<Vec<_>>().join(" ");
        let said = format!("{} hanging rounds {}", told(0..60), told(100..160));
        let m = align(&heard(&said), &tokens(&told(0..160)), &[], &[], &[]).expect("matched");
        assert_eq!(m.runs, vec![(0, 0, 60), (60, 100, 60)]);
    }

    #[test]
    fn made_up_loops_are_no_words() {
        let mut h = heard("a real sentence");
        h.extend((0..12).map(|i| ("bit".to_string(), 10.0 + i as f64 * 0.02, 10.08 + i as f64 * 0.02, 0)));
        h.extend([("goes".to_string(), 12.0, 12.4, 0), ("on".to_string(), 12.5, 12.9, 0)]);
        assert_eq!(without_loops(&h).iter().map(|w| w.0.as_str()).collect::<Vec<_>>(), ["a", "real", "sentence", "goes", "on"]);
    }

    #[test]
    fn keeps_only_the_spoken_stretch_and_the_intro() {
        let filler: String = (0..3000).map(|i| format!("w{i} ")).collect();
        let story = "it was the best of times it was the worst of times it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        let book = tokens(&format!("This eBook is for the use of anyone. {filler}{story} {filler}"));
        let h = heard(&format!("this is a librivox recording {story}"));
        let m = align(&h, &book, &[], &[], &[]).expect("matched");
        assert_eq!(m.words[0].0, "this");
        assert_eq!(m.words.len(), h.len());
    }

    #[test]
    fn times_keep_rising_when_heard_words_overlap() {
        let text: String = (0..40).map(|i| format!("w{i} ")).collect();
        let h: Vec<Word> = text.split_whitespace().enumerate().map(|(i, w)| (w.to_string(), i as f64, i as f64 + 1.3, 0)).collect();
        let book = tokens(&text.replace("w10 ", "w10 extra words "));
        let m = align(&h, &book, &[], &[], &[]).expect("matched");
        assert_eq!(m.words.len(), 42);
        assert!(m.words.windows(2).all(|p| p[1].1 >= p[0].1));
    }

    #[test]
    fn too_little_in_common_keeps_the_transcript() {
        let book = tokens("completely different words here that never appear");
        assert!(align(&heard("hello there my friend how are you"), &book, &[], &[], &[]).is_none());
    }

    #[test]
    fn misheard_names_take_the_book_spelling() {
        let book = tokens("The Harkonnens came. The Harkonnens left. Ask the Harkonnens, said Paul, and the Sardaukar. Sardaukar! Sardaukar.");
        let mut w: Vec<Word> = heard("harkonans and sardakar, said paul, than the hearth");
        fix_names(&mut w, &book);
        let t: Vec<&str> = w.iter().map(|w| w.0.as_str()).collect();
        assert_eq!(t, vec!["Harkonnens", "and", "Sardaukar,", "said", "paul,", "than", "the", "hearth"]);
    }

    #[test]
    fn pdf_lines_rejoin() {
        let t = tokens(&pdf_clean("the extra-\nordinary case of the\n12\nred-headed league"));
        assert_eq!(t, vec!["the", "extraordinary", "case", "of", "the", "red-headed", "league"]);
    }

    #[test]
    fn paragraphs_follow_the_book_into_the_match() {
        let story = "It was a warm night at the castle and the old stone kept its cold feeling. The old woman was let in by the side door and looked at him where he lay. Is he not small for his age she asked and his mother said yes.";
        let mut b = BookText::default();
        push_tokens(&mut b, &story.replace(". ", &format!(".{PARA}")));
        // the reader opens with two words of his own, skips "The old" and ends with a thank you
        let h = heard(&format!("chapter one {} thank you", story.to_lowercase().replace("the old woman", "woman")));
        let m = align(&h, &b.words, &[], &b.paras, &b.notes).expect("matched");
        let first: Vec<&str> = m.paras.iter().map(|&i| m.words[i].0.as_str()).collect();
        assert_eq!(first, vec!["It", "The", "Is", "thank"]);
        assert!(align(&h, &b.words, &[], &[], &[]).unwrap().paras.is_empty());
    }

    /// A book of three paragraphs with a note after the first: its words are 12 to 17.
    const TALE: &str = "it was the best of times it was the worst of times | see the letters of an old friend | it was the age of wisdom it was the age of foolishness | it was the epoch of belief it was the epoch of incredulity";

    fn tale() -> BookText {
        let mut b = BookText::default();
        push_tokens(&mut b, &TALE.replace(" | ", PARA));
        b.notes = vec![(12, 19)];
        b.refs = vec![NoteRef { para: 0..12, at: 6, note: 0, label: "1".into() }];
        b
    }

    #[test]
    fn a_note_the_audio_skips_is_not_in_the_text() {
        let b = tale();
        let h = heard(&TALE.replace(" | see the letters of an old friend", "").replace(" | ", " "));
        let m = align(&h, &b.words, &[], &b.paras, &b.notes).expect("matched");
        assert_eq!((m.words.len(), m.guessed.len(), m.share), (h.len(), 0, 1.0));
        assert_eq!(known(&m, &b)["notes"], serde_json::json!([[5, 0, "1"]]));
    }

    #[test]
    fn a_note_read_aloud_stands_where_it_is_heard() {
        let b = tale();
        let texts = |m: &Matched| m.words.iter().map(|w| w.0.clone()).collect::<Vec<_>>().join(" ");
        // read where its number is, with one word misheard, then the paragraph goes on
        let h = heard(&TALE.replace(" | see the letters of an old friend", "").replace(" | ", " ").replacen("of times", "of times see the letter of an old friend", 1));
        let m = align(&h, &b.words, &[], &b.paras, &b.notes).expect("matched");
        assert!(texts(&m).starts_with("it was the best of times see the letters of an old friend it was the worst"));
        assert_eq!(m.runs, vec![(0, 0, 6), (6, 12, 7), (13, 6, 6), (19, 19, 24)]);
        assert_eq!(&m.paras[..4], [0, 6, 13, 19]);
        assert!(m.words.windows(2).all(|p| p[1].1 >= p[0].1));
        // read at the very end
        let h = heard(&format!("{} see the letters of an old friend", TALE.replace(" | see the letters of an old friend", "").replace(" | ", " ")));
        let m = align(&h, &b.words, &[], &b.paras, &b.notes).expect("matched");
        assert!(texts(&m).ends_with("epoch of incredulity see the letters of an old friend"));
        assert_eq!(m.runs.last(), Some(&(36, 12, 7)));
    }

    #[test]
    fn a_note_with_the_texts_own_words_is_not_read() {
        let mut b = tale();
        // the note quotes the text
        b.words.splice(12..19, "It was the age of wisdom.".split(' ').map(String::from));
        b.notes = vec![(12, 18)];
        let h = heard(&TALE.replace(" | see the letters of an old friend", "").replace(" | ", " "));
        let m = align(&h, &b.words, &[], &[], &b.notes).expect("matched");
        assert!(m.runs.iter().all(|&(_, y, n)| y + n <= 12 || y >= 18));
    }

    #[test]
    fn pages_start_at_their_first_heard_word() {
        let mut book = BookText { words: (0..700).map(|i| format!("w{i}")).collect(), ..Default::default() };
        let m = Matched { words: heard(&"x ".repeat(20)), share: 1.0, chapters: vec![], guessed: vec![], paras: vec![], runs: vec![(2, 10, 5), (7, 100, 13)] };
        // no EPUB, no pages
        assert_eq!(known(&m, &book)["pages"], serde_json::json!([]));
        // page 1 opens before the audio does, 2 inside a run, 3 and 4 in the part the audio skips, 5 after its end
        book.prints = [(0, "1"), (12, "2"), (20, "3"), (90, "4"), (400, "5")].map(|(a, n)| (a, n.to_string())).to_vec();
        assert_eq!(known(&m, &book)["pages"], serde_json::json!([[2, "1"], [4, "2"], [7, "4"]]));
        book.prints = vec![];
        book.look = Some(crate::epub::Look { doc: serde_json::json!({}), files: vec![] });
        let k = known(&m, &book);
        assert_eq!((&k["pages"], &k["pagesEst"]), (&serde_json::json!([[2, "1"]]), &serde_json::json!(true)));
    }

    #[test]
    fn says_which_words_are_the_books() {
        let story = "it was the best of times it was the worst of times it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        let book = tokens(&format!("By Charles Dickens {story}"));
        // two words of the reader's own first, and a book word the transcript missed
        let m = align(&heard(&format!("chapter one {}", story.replacen("worst ", "", 1))), &book, &[], &[], &[]).expect("matched");
        assert_eq!(m.runs, vec![(2, 3, story.split(' ').count())]);
        assert!(m.runs.iter().all(|&(a, b, n)| (0..n).all(|k| m.words[a + k].0 == book[b + k])));
        assert_eq!(norm("Ação,"), "acao");
    }
}

#[cfg(test)]
mod real_book_full {
    use super::*;
    /// A book for mock mode from an EPUB alone, "heard" a third of a second a word (docs/mock.md):
    /// FONEMA_EPUB=<file> FONEMA_OUT=<new book folder> cargo test mock_book_from_an_epub -- --ignored --nocapture
    #[test]
    #[ignore]
    fn mock_book_from_an_epub() {
        let out = std::path::PathBuf::from(std::env::var("FONEMA_OUT").unwrap());
        let book = book_text(Path::new(&std::env::var("FONEMA_EPUB").unwrap())).unwrap();
        // the reader never says the front matter: heard from the first long run of prose on
        let from = book.paras.windows(2).find(|p| p[1] - p[0] > 40).map_or(0, |p| p[0]);
        // the reader leaves the notes out, or (FONEMA_NOTES=read) says each one after the sentence its number is in
        let read = std::env::var("FONEMA_NOTES").is_ok_and(|v| v == "read");
        let mut said: Vec<&String> = vec![];
        let (mut later, mut told) = (vec![], std::collections::HashSet::new());
        let text = without(book.words.len(), &book.notes);
        for y in text.into_iter().filter(|&y| y >= from) {
            later.extend(book.refs.iter().filter(|r| read && r.at == y + 1 && told.insert(r.note)).filter_map(|r| book.notes.get(r.note)));
            said.push(&book.words[y]);
            if book.words[y].contains(['.', '?', '!']) {
                later.drain(..).for_each(|&(a, b)| said.extend(&book.words[a..b]));
            }
        }
        println!("{} note numbers, {} notes", book.refs.len(), book.notes.len());
        let heard: Vec<Word> = said.into_iter().take(60_000).enumerate().map(|(i, w)| (w.to_lowercase(), i as f64 / 3.0, i as f64 / 3.0 + 0.3, 0)).collect();
        let m = align(&heard, &book.words, &book.marks, &book.paras, &book.notes).unwrap();
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(out.join("words.json"), serde_json::to_string(&m.words).unwrap()).unwrap();
        std::fs::write(out.join("words.guessed.json"), known(&m, &book).to_string()).unwrap();
        crate::epub::save(&out, book.look.as_ref().unwrap()).unwrap();
        let id = out.file_name().unwrap().to_string_lossy().to_string();
        let secs = heard.len() as f64 / 3.0;
        let b = serde_json::json!({ "id": id, "title": book.title, "author": book.author, "site": "", "source": "", "audio": "audio.opus", "textFile": "book.epub", "duration": secs, "chapters": m.chapters,
            "language": "auto", "findSpeakers": false, "waitAll": false, "status": "ready", "error": "", "progress": 1, "transcribedTo": secs, "voices": [{ "name": "Narrator", "color": "info", "secs": secs, "sample": 0, "mergedInto": null }],
            "showNames": "change", "layout": "", "firstOpened": true, "startAt": 0, "position": 0, "readAt": 0, "marks": [], "openedAt": 0, "createdAt": 0, "tone": "info", "cover": "", "textShare": m.share, "textNote": "", "speed": 0, "compressed": true, "audioSaved": 0 });
        std::fs::write(out.join("book.json"), b.to_string()).unwrap();
        println!("{id}: {} words, {} pages, {} chapters, {} print pages, {secs:.0} s", book.words.len(), book.look.as_ref().unwrap().doc["sections"].as_array().unwrap().len(), m.chapters.len(), book.prints.len());
    }

    /// FONEMA_BOOK=<book folder> [FONEMA_OUT=<folder for its new match and look>] cargo test real_book_full -- --ignored --nocapture
    #[test]
    #[ignore]
    fn epub_data_of_a_real_book() {
        let dir = std::path::PathBuf::from(std::env::var("FONEMA_BOOK").unwrap());
        let heard: Vec<Word> = serde_json::from_str(&std::fs::read_to_string(dir.join("words.heard.json")).unwrap()).unwrap();
        let heard = without_loops(&heard);
        let t = book_text(&dir.join("book.epub")).unwrap();
        println!("title {:?} author {:?} cover {:?} marks {}", t.title, t.author, t.cover.as_ref().map(|c| (c.0.len(), c.1.clone())), t.marks.len());
        for m in t.marks.iter().take(8) { println!("  mark {} {:?}", m.0, m.1); }
        let m = align(&heard, &t.words, &t.marks, &t.paras, &t.notes).unwrap();
        println!("share {:.3} chapters {}", m.share, m.chapters.len());
        for c in &m.chapters {
            let i = m.words.partition_point(|w| w.1 < c.start - 0.01);
            let say = |r: std::ops::Range<usize>| m.words[r].iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" ");
            println!("  {:>8.1}s {} | …{} | {}", c.start, c.title, say(i.saturating_sub(5)..i), say(i..(i + 9).min(m.words.len())));
        }

        if let Ok(old) = std::fs::read_to_string(dir.join("words.json")) {
            let old: Vec<Word> = serde_json::from_str(&old).unwrap();
            println!("words {} (saved {}), other text {}", m.words.len(), old.len(), m.words.iter().zip(&old).filter(|(a, b)| a.0 != b.0).count());
            let g: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("words.guessed.json")).unwrap()).unwrap();
            println!("same paragraphs {} same guesses {}", g["paras"] == serde_json::json!(m.paras), g["ranges"] == serde_json::json!(m.guessed));
            let b: crate::library::Book = serde_json::from_str(&std::fs::read_to_string(dir.join("book.json")).unwrap()).unwrap();
            println!("same chapters {}", serde_json::to_string(&b.chapters).unwrap() == serde_json::to_string(&m.chapters).unwrap());
            let at = |t: f64| m.words[m.words.partition_point(|w| w.1 < t - 0.01)..].iter().take(8).map(|w| w.0.as_str()).collect::<Vec<_>>().join(" ");
            for (a, b) in b.chapters.iter().zip(&m.chapters).filter(|(a, b)| a.start != b.start || a.title != b.title) {
                println!("  {} {:.1} \"{}\" -> {} {:.1} \"{}\"", a.title, a.start, at(a.start), b.title, b.start, at(b.start));
            }
        }
        if let Ok(out) = std::env::var("FONEMA_OUT") {
            let out = Path::new(&out);
            std::fs::create_dir_all(out).unwrap();
            std::fs::write(out.join("words.guessed.json"), known(&m, &t).to_string()).unwrap();
            std::fs::write(out.join("words.json"), serde_json::to_string(&m.words).unwrap()).unwrap();
            let start = std::time::Instant::now();
            crate::epub::save(out, t.look.as_ref().unwrap()).unwrap();
            println!("look saved in {:?}, {} files, print pages {} {:?}", start.elapsed(), t.look.as_ref().unwrap().files.len(), t.prints.len(), &t.prints[..t.prints.len().min(4)]);
        }
        let same = m.words.iter().zip(&heard).take_while(|(a, b)| a.0 == b.0).count();
        println!("first words left as heard: {same}");
        println!("paragraphs {} of {}, first {:?}", m.paras.len(), t.paras.len(), &m.paras[..m.paras.len().min(6)]);
        println!("{}", m.words[60..120].iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" "));
    }
}

