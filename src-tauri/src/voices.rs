//! What the owner taught about a book's voices: which ones are one reader (merges, kept with the words they moved so a
//! merge can be split again) and which ones are different people. The app learns a same-reader likeness from them and
//! joins voices that pass it, now and in later pieces.

use crate::library::{self, Voice, Word};
use crate::transcribe::{dot, VoicePrint};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Merge {
    pub from: usize,
    pub into: usize,
    /// How alike the two voices were when merged (0-1), what the app learns from.
    pub like: f32,
    /// Joined by the app from what it learned, not by the owner.
    pub auto: bool,
    /// Stretches of book time (first word start, last word start) whose words were `from` before the merge: a split
    /// gives them back. Starts, not ends: the next voice often starts the instant the last word ends.
    pub runs: Vec<(f64, f64)>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Different {
    pub a: usize,
    pub b: usize,
    pub like: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Hints {
    pub merges: Vec<Merge>,
    pub different: Vec<Different>,
}

const FILE: &str = "voices.hints.json";

pub fn load(dir: &Path) -> Hints {
    std::fs::read_to_string(dir.join(FILE)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save(dir: &Path, h: &Hints) -> Result<(), String> {
    let json = serde_json::to_string(h).map_err(|e| e.to_string())?;
    library::write_atomic(&dir.join(FILE), &json)
}

/// The voice a voice's words show as: itself, or the end of its merges.
pub fn root(voices: &[Voice], mut g: usize) -> usize {
    for _ in 0..16 {
        match voices.get(g).and_then(|v| v.merged_into) {
            Some(t) if t != g => g = t,
            _ => break,
        }
    }
    g
}

/// How alike two shown voices are: the closest pair of prints among the voices merged into each.
pub fn likeness(prints: &[VoicePrint], voices: &[Voice], a: usize, b: usize) -> f32 {
    let (ra, rb) = (root(voices, a), root(voices, b));
    let mut best = -1.0f32;
    for (i, p) in prints.iter().enumerate() {
        if root(voices, i) != ra || p.secs <= 0.0 {
            continue;
        }
        for (j, q) in prints.iter().enumerate() {
            if root(voices, j) == rb && q.secs > 0.0 {
                best = best.max(dot(&p.emb, &q.emb));
            }
        }
    }
    best
}

pub fn said_different(h: &Hints, voices: &[Voice], a: usize, b: usize) -> bool {
    let (ra, rb) = (root(voices, a), root(voices, b));
    h.different.iter().any(|d| {
        let (x, y) = (root(voices, d.a), root(voices, d.b));
        (x == ra && y == rb) || (x == rb && y == ra)
    })
}

/// Different readers reach 0.44 alike (Dune): a merge below this is a taste choice (one reader's character voice), not a
/// sign that voices this alike are one reader, so it never teaches a lower bar than this.
const FLOOR: f32 = 0.5;

/// Likeness at which this book's voices are one reader, learned from the owner: the least alike pair they merged, kept
/// above every pair they called different. None until the owner merged once.
pub fn taught(h: &Hints) -> Option<f32> {
    let low = h.merges.iter().filter(|m| !m.auto).map(|m| m.like).reduce(f32::min)?;
    let diff = h.different.iter().map(|d| d.like + 0.05).fold(FLOOR, f32::max);
    Some(low.max(diff))
}

/// Shown voices worth offering as one reader: (smaller, larger, likeness), most alike first, ones called different left out.
pub fn alike(prints: &[VoicePrint], voices: &[Voice], h: &Hints, bar: f32) -> Vec<(usize, usize, f32)> {
    let live: Vec<usize> = (0..voices.len()).filter(|&i| voices[i].merged_into.is_none() && voices[i].secs > 0.0).collect();
    let bar = taught(h).map_or(bar, |t| t.min(bar));
    let mut out = vec![];
    for (k, &i) in live.iter().enumerate() {
        for &j in &live[k + 1..] {
            let s = likeness(prints, voices, i, j);
            if s >= bar && !said_different(h, voices, i, j) {
                let (a, b) = if voices[i].secs <= voices[j].secs { (i, j) } else { (j, i) };
                out.push((a, b, s));
            }
        }
    }
    out.sort_by(|a, b| b.2.total_cmp(&a.2));
    out
}

/// Joins the app makes from what the owner taught: (from, into, likeness). Only unnamed voices are joined, into the one
/// heard longer; a voice the owner named is theirs to place.
pub fn auto_joins(prints: &[VoicePrint], voices: &[Voice], h: &Hints) -> Vec<(usize, usize, f32)> {
    let Some(bar) = taught(h) else { return vec![] };
    let mut v = voices.to_vec();
    let mut out = vec![];
    // one pass at a time so a chain (5 joins 3, 3 joins 0) settles on the final voice
    loop {
        let pairs = alike(prints, &v, h, bar);
        let Some(&(a, b, s)) = pairs.iter().find(|(a, _, _)| v[*a].name.trim().is_empty()) else { break };
        v[a].merged_into = Some(b);
        v[b].secs += v[a].secs;
        v[a].secs = 0.0;
        out.push((a, b, s));
    }
    out
}

/// Stretches of consecutive words spoken by `v`: (first start, last start).
pub fn runs_of(words: &[Word], v: usize) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = vec![];
    let mut open = false;
    for w in words {
        if w.3 == v {
            match (open, out.last_mut()) {
                (true, Some(r)) => r.1 = w.1,
                _ => out.push((w.1, w.1)),
            }
            open = true;
        } else {
            open = false;
        }
    }
    out
}

fn inside(runs: &[(f64, f64)], t: f64) -> bool {
    runs.iter().any(|r| t >= r.0 - 1e-6 && t <= r.1 + 1e-6)
}

/// Gives the words of `runs` that now show as `shown` back to `to`.
pub fn give_back(words: &mut [Word], runs: &[(f64, f64)], shown: usize, to: usize) {
    for w in words.iter_mut().filter(|w| w.3 == shown && inside(runs, w.1)) {
        w.3 = to;
    }
}

/// Moves `from`'s words to `into` in the words file and the heard transcript, and records the merge. Caller holds the book lock.
pub fn merge_files(books: &Path, id: &str, from: usize, into: usize, like: f32, auto: bool) -> Result<Vec<Word>, String> {
    let dir = library::book_dir(books, id);
    let mut words = library::load_words(books, id);
    let mut runs = runs_of(&words, from);
    for w in words.iter_mut().filter(|w| w.3 == from) {
        w.3 = into;
    }
    library::save_words(books, id, &words)?;
    // the transcript kept beside matched book text follows the merge too
    let heard_file = dir.join("words.heard.json");
    if let Ok(t) = std::fs::read_to_string(&heard_file) {
        let mut heard: Vec<Word> = serde_json::from_str(&t).unwrap_or_default();
        runs.extend(runs_of(&heard, from));
        for w in heard.iter_mut().filter(|w| w.3 == from) {
            w.3 = into;
        }
        let json = serde_json::to_string(&heard).map_err(|e| e.to_string())?;
        library::write_atomic(&heard_file, &json)?;
    }
    let mut h = load(&dir);
    h.merges.retain(|m| m.from != from);
    h.merges.push(Merge { from, into, like, auto, runs });
    save(&dir, &h)?;
    Ok(words)
}

/// Splits `from` back out of the voice it was merged into and marks the two as different. Caller holds the book lock.
/// Voices merged into `from` before stay with it.
pub fn split_files(books: &Path, id: &str, voices: &[Voice], prints: &[VoicePrint], from: usize) -> Result<Vec<Word>, String> {
    let dir = library::book_dir(books, id);
    let mut h = load(&dir);
    let Some(m) = h.merges.iter().position(|m| m.from == from) else {
        return Err("This merge was made before Fonema kept merged words apart, so it can’t be split.".into());
    };
    let m = h.merges.remove(m);
    let shown = root(voices, from);
    let runs = m.runs;
    let mut words = library::load_words(books, id);
    give_back(&mut words, &runs, shown, from);
    library::save_words(books, id, &words)?;
    let heard_file = dir.join("words.heard.json");
    if let Ok(t) = std::fs::read_to_string(&heard_file) {
        let mut heard: Vec<Word> = serde_json::from_str(&t).unwrap_or_default();
        give_back(&mut heard, &runs, shown, from);
        let json = serde_json::to_string(&heard).map_err(|e| e.to_string())?;
        library::write_atomic(&heard_file, &json)?;
    }
    let mut after = voices.to_vec();
    if let Some(v) = after.get_mut(from) {
        v.merged_into = None;
    }
    let like = likeness(prints, &after, from, shown);
    h.different.push(Different { a: from, b: shown, like });
    save(&dir, &h)?;
    Ok(words)
}

/// Whether `g`'s merges pass through `via` on their way to the shown voice.
fn root_through(voices: &[Voice], mut g: usize, via: usize) -> bool {
    for _ in 0..16 {
        match voices.get(g).and_then(|v| v.merged_into) {
            Some(t) if t == via => return true,
            Some(t) if t != g => g = t,
            _ => return false,
        }
    }
    false
}

/// Records where a piece's words were moved by a merge, so a later split also gives back words heard after the merge.
pub fn note_piece(h: &mut Hints, voices: &[Voice], raw: &[(f64, f64, usize)]) {
    for m in h.merges.iter_mut() {
        let mine: Vec<Word> = raw
            .iter()
            .map(|&(s, e, g)| (String::new(), s, e, if g == m.from || root_through(voices, g, m.from) { 1 } else { 0 }))
            .collect();
        m.runs.extend(runs_of(&mine, 1));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(name: &str, secs: f64, into: Option<usize>) -> Voice {
        Voice { name: name.into(), color: String::new(), secs, sample: 0.0, merged_into: into }
    }
    fn p(e: &[f32], secs: f64) -> VoicePrint {
        let n = e.iter().map(|x| x * x).sum::<f32>().sqrt();
        VoicePrint { emb: e.iter().map(|x| x / n).collect(), secs }
    }
    fn w(s: f64, v: usize) -> Word {
        ("x".into(), s, s + 0.5, v)
    }

    #[test]
    fn nothing_is_taught_until_the_owner_merges() {
        assert_eq!(taught(&Hints::default()), None);
        let h = Hints { merges: vec![Merge { like: 0.55, ..Default::default() }], different: vec![] };
        assert_eq!(taught(&h), Some(0.55));
    }

    #[test]
    fn taught_bar_stays_above_floor_and_different_pairs() {
        let low = Hints { merges: vec![Merge { like: 0.2, ..Default::default() }], different: vec![] };
        assert_eq!(taught(&low), Some(FLOOR));
        let h = Hints {
            merges: vec![Merge { like: 0.52, ..Default::default() }],
            different: vec![Different { a: 0, b: 1, like: 0.55 }],
        };
        assert!((taught(&h).unwrap() - 0.6).abs() < 1e-6);
        let auto_only = Hints { merges: vec![Merge { like: 0.5, auto: true, ..Default::default() }], different: vec![] };
        assert_eq!(taught(&auto_only), None);
    }

    #[test]
    fn likeness_uses_every_print_merged_in() {
        let prints = [p(&[1.0, 0.0, 0.0], 10.0), p(&[0.0, 1.0, 0.0], 10.0), p(&[0.0, 0.8, 0.6], 10.0)];
        let voices = [v("", 10.0, None), v("", 0.0, Some(0)), v("", 10.0, None)];
        // voice 2 is far from print 0 but close to print 1, which now shows as voice 0
        assert!(likeness(&prints, &voices, 2, 0) > 0.75);
    }

    #[test]
    fn learned_joins_take_unnamed_voices_only_and_skip_different_ones() {
        let prints = [p(&[1.0, 0.0, 0.0], 100.0), p(&[0.9, 0.44, 0.0], 20.0), p(&[0.9, 0.0, 0.44], 20.0), p(&[0.0, 1.0, 0.0], 30.0)];
        let voices = [v("Narrator", 100.0, None), v("", 20.0, None), v("", 20.0, None), v("Paul", 30.0, None)];
        let mut h = Hints { merges: vec![Merge { from: 9, into: 0, like: 0.85, ..Default::default() }], different: vec![] };
        let j = auto_joins(&prints, &voices, &h);
        assert_eq!(j.iter().map(|x| (x.0, x.1)).collect::<Vec<_>>(), vec![(1, 0), (2, 0)]);
        h.different.push(Different { a: 2, b: 0, like: 0.0 });
        let j = auto_joins(&prints, &voices, &h);
        assert_eq!(j.iter().map(|x| (x.0, x.1)).collect::<Vec<_>>(), vec![(1, 0)]);
    }

    #[test]
    fn a_split_gives_back_only_the_merged_words() {
        let mut words = vec![w(0.0, 0), w(1.0, 1), w(2.0, 1), w(3.0, 0), w(4.0, 1)];
        let runs = runs_of(&words, 1);
        assert_eq!(runs, vec![(1.0, 2.0), (4.0, 4.0)]);
        for x in words.iter_mut().filter(|x| x.3 == 1) {
            x.3 = 0;
        }
        give_back(&mut words, &runs, 0, 1);
        assert_eq!(words.iter().map(|x| x.3).collect::<Vec<_>>(), vec![0, 1, 1, 0, 1]);
    }

    #[test]
    fn later_pieces_add_their_runs_to_the_merge() {
        let voices = [v("", 10.0, None), v("", 0.0, Some(0)), v("", 0.0, Some(1))];
        let mut h = Hints { merges: vec![Merge { from: 1, into: 0, ..Default::default() }], different: vec![] };
        note_piece(&mut h, &voices, &[(10.0, 10.5, 0), (11.0, 11.5, 1), (12.0, 12.5, 2), (13.0, 13.5, 0)]);
        assert_eq!(h.merges[0].runs, vec![(11.0, 12.0)]);
    }
}
