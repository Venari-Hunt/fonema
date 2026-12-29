//! Fixing sync on one stretch (docs/sync-fix.md, steps 3-4). A fix names a stretch by the start times of its first and
//! last words (t0, t1) and says what to do with it: re-time it between two taps, shift it, or put back the words the
//! transcript heard. Fixes are kept in sync.fixes.json, applied to words.json at once, and applied again after every book
//! text match (which rewrites words.json), so a re-match never loses them. Each keeps what it replaced, for Undo.

use crate::library::{self, Voice, Word};
use serde::{Deserialize, Serialize};
use std::path::Path;

const FILE: &str = "sync.fixes.json";
const GAP: f64 = 0.01;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Kind {
    /// Tap to sync: the first word starts at n0, the last at n1; the ones between share the time by letter count.
    Tap { n0: f64, n1: f64 },
    /// Nudge: the whole stretch moves by d seconds, never past its neighbours.
    Nudge { d: f64 },
    /// Use what was heard: the transcript's own words for that time, where the book text and the audio differ.
    Heard,
    /// New times for each word of the stretch, from the audio heard again (`retime`). Saved, so a re-match needs no GPU.
    Retime { times: Vec<(f64, f64)> },
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Fix {
    pub t0: f64,
    pub t1: f64,
    #[serde(flatten)]
    pub kind: Kind,
    /// where it was applied last: the first word's index, how many words it put there, and the words it replaced
    #[serde(default)]
    pub at: usize,
    #[serde(default)]
    pub len: usize,
    #[serde(default)]
    pub before: Vec<Word>,
}

pub fn load(dir: &Path) -> Result<Vec<Fix>, String> {
    library::read_kept(&dir.join(FILE))
}

pub fn save(dir: &Path, fixes: &[Fix]) -> Result<(), String> {
    let json = serde_json::to_string(fixes).map_err(|e| e.to_string())?;
    library::write_atomic(&dir.join(FILE), &json)
}

/// The words whose start lies in [t0, t1] (a small slack for rounding), as an index range.
fn stretch(words: &[Word], t0: f64, t1: f64) -> Option<(usize, usize)> {
    let a = words.iter().position(|w| w.1 >= t0 - 0.005)?;
    let b = words.iter().rposition(|w| w.1 <= t1 + 0.005)?;
    (a <= b).then_some((a, b + 1))
}

/// Applies one fix; records where, for Undo. None when its stretch is gone (a re-match without those words).
pub fn apply(words: &mut Vec<Word>, heard: &[Word], fix: &mut Fix) -> Option<()> {
    let (a, b) = stretch(words, fix.t0, fix.t1)?;
    let prev_end = if a > 0 { words[a - 1].1 + GAP } else { 0.0 };
    let next_start = words.get(b).map(|w| w.1 - GAP).unwrap_or(f64::MAX);
    let before: Vec<Word> = words[a..b].to_vec();
    let new: Vec<Word> = match &fix.kind {
        Kind::Tap { n0, n1 } => {
            let n0 = n0.max(prev_end);
            let n1 = n1.max(n0).min(next_start);
            let last_len = (before[before.len() - 1].2 - before[before.len() - 1].1).max(0.05);
            // starts from n0 to n1 by letter count of the words before each one
            let chars: Vec<f64> = before.iter().map(|w| w.0.chars().count().max(1) as f64).collect();
            let span: f64 = chars[..chars.len() - 1].iter().sum();
            let mut t = n0;
            let mut out = Vec::with_capacity(before.len());
            for (i, w) in before.iter().enumerate() {
                let start = if i + 1 == before.len() { n1 } else { t };
                out.push((w.0.clone(), start, start, w.3));
                if span > 0.0 && i + 1 < before.len() {
                    t += (n1 - n0) * chars[i] / span;
                }
            }
            for i in 0..out.len() {
                out[i].2 = if i + 1 < out.len() { out[i + 1].1 } else { (out[i].1 + last_len).min(next_start.max(out[i].1)) };
            }
            out
        }
        Kind::Nudge { d } => {
            let first = before[0].1;
            let last_end = before[before.len() - 1].2;
            let d = d.max(prev_end - first).min(next_start - last_end);
            before.iter().map(|w| (w.0.clone(), w.1 + d, w.2 + d, w.3)).collect()
        }
        Kind::Heard => {
            let from = before[0].1 - 0.05;
            let to = before[before.len() - 1].2 + 0.05;
            let got: Vec<Word> = heard.iter().filter(|w| w.1 >= from && w.1 <= to).cloned().collect();
            if got.is_empty() {
                return None;
            }
            got
        }
        Kind::Retime { times } => {
            if times.len() != before.len() {
                return None;
            }
            let mut out = Vec::with_capacity(before.len());
            let mut t = prev_end;
            for (w, &(s0, s1)) in before.iter().zip(times) {
                let start = s0.max(t).min(next_start);
                let end = s1.max(start).min(next_start);
                out.push((w.0.clone(), start, end, w.3));
                t = start;
            }
            out
        }
    };
    fix.at = a;
    fix.len = new.len();
    fix.before = before;
    words.splice(a..b, new);
    Some(())
}

/// Takes the last fix back out. False when the words changed under it (then nothing changes). Voices can have been merged or
/// split since: who says the words stays as it is now, and words that were not shown go to the voice theirs is merged into.
pub fn undo(words: &mut Vec<Word>, fix: &Fix, voices: &[Voice]) -> bool {
    if fix.at + fix.len > words.len() || fix.before.is_empty() {
        return false;
    }
    let now: Vec<usize> = words[fix.at..fix.at + fix.len].iter().map(|w| w.3).collect();
    let shown = !matches!(fix.kind, Kind::Heard) && now.len() == fix.before.len();
    let back = fix.before.iter().enumerate().map(|(i, w)| (w.0.clone(), w.1, w.2, if shown { now[i] } else { crate::voices::root(voices, w.3) }));
    words.splice(fix.at..fix.at + fix.len, back);
    true
}

/// After a book text match rewrote words.json: every kept fix again, in order. Fixes whose stretch is gone are dropped.
pub fn reapply(words: &mut Vec<Word>, heard: &[Word], fixes: &mut Vec<Fix>) {
    fixes.retain_mut(|f| apply(words, heard, f).is_some());
}

fn norm(w: &str) -> String {
    w.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Times for the book words of a stretch from words heard again in that part of the audio: words that match (in order,
/// longest common run) take the heard times; the ones between share the time between their matched neighbours by
/// letter count. None when under a third of the words match (the audio says something else there).
pub fn retime(book: &[Word], heard: &[Word]) -> Option<Vec<(f64, f64)>> {
    let (n, m) = (book.len(), heard.len());
    if n == 0 || m == 0 {
        return None;
    }
    let a: Vec<String> = book.iter().map(|w| norm(&w.0)).collect();
    let b: Vec<String> = heard.iter().map(|w| norm(&w.0)).collect();
    let mut l = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            l[i][j] = if !a[i].is_empty() && a[i] == b[j] { l[i + 1][j + 1] + 1 } else { l[i + 1][j].max(l[i][j + 1]) };
        }
    }
    let mut pair: Vec<Option<usize>> = vec![None; n];
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if !a[i].is_empty() && a[i] == b[j] {
            pair[i] = Some(j);
            i += 1;
            j += 1;
        } else if l[i + 1][j] >= l[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    let hits = pair.iter().filter(|p| p.is_some()).count();
    if hits * 3 < n {
        return None;
    }
    let mut out: Vec<(f64, f64)> = pair.iter().map(|p| p.map(|j| (heard[j].1, heard[j].2)).unwrap_or((f64::NAN, f64::NAN))).collect();
    // words before the first match or after the last start from the heard words around them
    let lo = heard[0].1;
    let hi = heard[m - 1].2;
    let mut k = 0;
    while k < n {
        if !out[k].0.is_nan() {
            k += 1;
            continue;
        }
        let s = k;
        while k < n && out[k].0.is_nan() {
            k += 1;
        }
        let from = if s > 0 { out[s - 1].1 } else { lo.min(out.get(k).map(|x| x.0).unwrap_or(hi)) };
        let to = if k < n { out[k].0 } else { hi.max(from) };
        let chars: Vec<f64> = book[s..k].iter().map(|w| w.0.chars().count().max(1) as f64).collect();
        let total: f64 = chars.iter().sum();
        let mut t = from;
        for (x, c) in out[s..k].iter_mut().zip(&chars) {
            let d = (to - from).max(0.0) * c / total;
            *x = (t, t + d);
            t += d;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> Vec<Word> {
        text.split_whitespace().enumerate().map(|(i, w)| (w.to_string(), i as f64, i as f64 + 0.8, 0)).collect()
    }

    #[test]
    fn retime_takes_heard_times_and_shares_the_gaps() {
        let book = words("The quick, brown fox jumps");
        let heard: Vec<Word> = vec![("the".into(), 10.0, 10.2, 0), ("quick".into(), 10.3, 10.6, 0), ("box".into(), 11.0, 11.3, 0), ("jumps".into(), 11.5, 11.9, 0)];
        let t = retime(&book, &heard).unwrap();
        assert_eq!(t[0], (10.0, 10.2));
        assert_eq!(t[1], (10.3, 10.6));
        assert!(t[2].0 >= 10.6 && t[3].1 <= 11.5, "brown fox share the time between quick and jumps");
        assert_eq!(t[4], (11.5, 11.9));
        assert!(retime(&book, &[("hello".into(), 1.0, 2.0, 0)]).is_none(), "nothing matches: no fix");
    }

    #[test]
    fn retime_fix_applies_clamped_and_undoes() {
        let mut w = words("one two three four");
        let orig = w.clone();
        let mut f = Fix { t0: 1.0, t1: 2.0, kind: Kind::Retime { times: vec![(1.2, 1.5), (1.6, 9.0)] }, at: 0, len: 0, before: vec![] };
        apply(&mut w, &[], &mut f).unwrap();
        assert_eq!(w[1].1, 1.2);
        assert!(w[2].2 <= w[3].1, "never runs into the next word");
        assert!(undo(&mut w, &f, &[]));
        assert_eq!(w, orig);
    }

    #[test]
    fn tap_retimes_between_the_taps_and_keeps_the_rest() {
        let mut w = words("one two three four five six");
        let mut f = Fix { t0: 1.0, t1: 4.0, kind: Kind::Tap { n0: 1.5, n1: 4.2 }, at: 0, len: 0, before: vec![] };
        apply(&mut w, &[], &mut f).unwrap();
        assert_eq!(w[0].1, 0.0);
        assert_eq!(w[1].1, 1.5);
        assert_eq!(w[4].1, 4.2);
        assert!(w.windows(2).all(|p| p[1].1 >= p[0].1), "times keep rising");
        assert_eq!(w[5].1, 5.0, "the word after keeps its time");
        assert!(w[4].2 <= w[5].1);
    }

    #[test]
    fn nudge_never_crosses_the_neighbours() {
        let mut w = words("one two three four");
        let mut f = Fix { t0: 1.0, t1: 2.0, kind: Kind::Nudge { d: 5.0 }, at: 0, len: 0, before: vec![] };
        apply(&mut w, &[], &mut f).unwrap();
        assert!(w[2].2 <= w[3].1);
        assert!(w[1].1 > 1.0);
    }

    #[test]
    fn heard_swaps_the_words_and_undo_puts_them_back() {
        let mut w = words("the quick brown fox jumps");
        let orig = w.clone();
        let heard: Vec<Word> = vec![("quik".into(), 1.0, 1.4, 2), ("bown".into(), 1.5, 2.6, 2)];
        let mut f = Fix { t0: 1.0, t1: 2.0, kind: Kind::Heard, at: 0, len: 0, before: vec![] };
        apply(&mut w, &heard, &mut f).unwrap();
        assert_eq!(w[1].0, "quik");
        assert_eq!(w[2].0, "bown");
        assert!(undo(&mut w, &f, &[]));
        assert_eq!(w, orig);
    }

    #[test]
    fn undo_leaves_voices_as_they_were_merged_since() {
        let voices = [None, Some(0), None].map(|merged_into| Voice { merged_into, ..Default::default() });
        let said_by = |w: &[Word]| w.iter().map(|x| x.3).collect::<Vec<_>>();
        for kind in [Kind::Nudge { d: 0.1 }, Kind::Heard] {
            let mut w: Vec<Word> = words("one two three").into_iter().map(|x| (x.0, x.1, x.2, 1)).collect();
            let heard: Vec<Word> = vec![("too".into(), 1.0, 1.4, 1)];
            let mut f = Fix { t0: 1.0, t1: 1.0, kind, at: 0, len: 0, before: vec![] };
            apply(&mut w, &heard, &mut f).unwrap();
            w.iter_mut().for_each(|x| x.3 = 0);
            assert!(undo(&mut w, &f, &voices));
            assert_eq!((w[1].0.as_str(), said_by(&w)), ("two", vec![0, 0, 0]));
        }
    }

    #[test]
    fn reapply_keeps_fixes_across_a_rematch() {
        let mut w = words("one two three four five");
        let mut fixes = vec![Fix { t0: 1.0, t1: 2.0, kind: Kind::Nudge { d: 0.1 }, at: 0, len: 0, before: vec![] }];
        reapply(&mut w, &[], &mut fixes);
        assert_eq!(fixes.len(), 1);
        assert!((w[1].1 - 1.1).abs() < 1e-9);
        // a stretch that no longer exists is dropped
        let mut fixes = vec![Fix { t0: 50.0, t1: 60.0, kind: Kind::Nudge { d: 0.1 }, at: 0, len: 0, before: vec![] }];
        reapply(&mut w, &[], &mut fixes);
        assert!(fixes.is_empty());
    }
}
