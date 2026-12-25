use crate::library::Word;
use crate::media::cmd;
use crate::sync::Fix;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Stdio};

#[derive(Deserialize, Debug, Clone)]
pub struct LocalSpeaker {
    pub label: String,
    pub emb: Vec<f32>,
    pub secs: f64,
}

#[derive(Deserialize, Debug, Default)]
struct Reply {
    #[serde(default)]
    ready: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    words: Vec<(String, f64, f64, String)>,
    #[serde(default)]
    speakers: Vec<LocalSpeaker>,
}

pub struct Piece {
    pub words: Vec<(String, f64, f64, String)>,
    pub speakers: Vec<LocalSpeaker>,
}

/// The Python dialogrs process, kept loaded between pieces (model load is about 5 s warm).
pub struct Worker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Worker {
    /// `models` is where the voice models are kept (HF_HOME); the first start downloads them there.
    pub fn start(python: &Path, script: &Path, models: &Path) -> Result<Worker, String> {
        let mut child = cmd(python)
            .arg("-u")
            .arg(script)
            .env("HF_HOME", models)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| format!("Couldn’t start the transcription engine ({}). Settings › Setup repairs it.", python.display()))?;
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let mut w = Worker { child, stdin, stdout };
        let r = w.read()?;
        if let Some(e) = r.error {
            return Err(format!("The transcription engine failed to load: {e}"));
        }
        if !r.ready {
            return Err("The transcription engine did not start.".into());
        }
        Ok(w)
    }

    fn read(&mut self) -> Result<Reply, String> {
        let mut line = String::new();
        if self.stdout.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("The transcription engine stopped (out of graphics memory?).".into());
        }
        serde_json::from_str(&line).map_err(|e| e.to_string())
    }

    pub fn run(&mut self, wav: &Path, lang: Option<&str>, speakers: bool) -> Result<Piece, String> {
        let r = self.ask(serde_json::json!({ "wav": wav, "lang": lang, "speakers": speakers }))?;
        Ok(Piece { words: r.words, speakers: r.speakers })
    }

    /// The words `known` lacks where somebody speaks, with the voices of the words around them.
    pub fn missing(&mut self, wav: &Path, lang: Option<&str>, known: &[Word]) -> Result<Vec<Word>, String> {
        let r = self.ask(serde_json::json!({ "wav": wav, "lang": lang, "words": known }))?;
        Ok(r.words.into_iter().map(|(t, a, e, v)| (t, a, e, v.parse().unwrap_or(0))).collect())
    }

    fn ask(&mut self, req: serde_json::Value) -> Result<Reply, String> {
        writeln!(self.stdin, "{req}").map_err(|e| e.to_string())?;
        self.stdin.flush().map_err(|e| e.to_string())?;
        let r = self.read()?;
        match r.error {
            Some(e) => Err(e),
            None => Ok(r),
        }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A voice across the whole book: a running centroid (unit length) and how much it has spoken.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct VoicePrint {
    pub emb: Vec<f32>,
    pub secs: f64,
}

pub fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn unit(v: &mut [f32]) {
    let n = dot(v, v).sqrt();
    if n > 0.0 {
        v.iter_mut().for_each(|x| *x /= n);
    }
}

/// Same-voice threshold on the dot product of unit centroids (pyannote embeddings: same voice ~0.6+, others ~0.2).
const SAME: f32 = 0.45;
/// Two labels of one piece may both be one book voice when this alike (different readers measured 0.04-0.44 in Dune).
const SHARE: f32 = 0.6;
/// Book voices this alike are offered as a merge (Dune: narrator twins at 0.62-0.94; different readers up to 0.44).
pub const ALIKE: f32 = 0.6;

/// A voice heard for less than this in a piece is folded into the closest known voice: short noises are not new people.
const MIN_NEW_SECS: f64 = 4.0;

/// Maps each speaker label of a piece to a book voice index, adding voices that are new and updating the prints.
pub fn match_voices(prints: &mut Vec<VoicePrint>, local: &[LocalSpeaker]) -> Vec<(String, usize)> {
    let mut pairs: Vec<(f32, usize, usize)> = vec![];
    for (li, l) in local.iter().enumerate() {
        let mut e = l.emb.clone();
        unit(&mut e);
        for (gi, g) in prints.iter().enumerate() {
            pairs.push((dot(&e, &g.emb), li, gi));
        }
    }
    pairs.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut map: Vec<Option<usize>> = vec![None; local.len()];
    let mut taken = vec![false; prints.len()];
    for &(s, li, gi) in &pairs {
        if s >= SAME && map[li].is_none() && !taken[gi] {
            map[li] = Some(gi);
            taken[gi] = true;
        }
    }
    let mut out = vec![];
    // The diarizer often splits one reader into two labels inside a piece. One-to-one matching then made the second label a
    // new voice even at 0.94 alike (Dune: the narrator became "voice 5"); a strong match may share a book voice.
    for &(s, li, gi) in &pairs {
        if s >= SHARE && map[li].is_none() {
            map[li] = Some(gi);
        }
    }
    for (li, l) in local.iter().enumerate() {
        let gi = match map[li] {
            Some(g) => g,
            None if l.secs < MIN_NEW_SECS && !prints.is_empty() => {
                pairs.iter().find(|p| p.1 == li).map(|p| p.2).unwrap_or(0)
            }
            None => {
                prints.push(VoicePrint { emb: vec![0.0; l.emb.len()], secs: 0.0 });
                prints.len() - 1
            }
        };
        let mut e = l.emb.clone();
        unit(&mut e);
        let g = &mut prints[gi];
        let (a, b) = (g.secs as f32, l.secs.max(0.1) as f32);
        g.emb = g.emb.iter().zip(&e).map(|(x, y)| (x * a + y * b) / (a + b)).collect();
        unit(&mut g.emb);
        g.secs += l.secs;
        out.push((l.label.clone(), gi));
    }
    out
}

/// Piece plan: a short first piece so playback starts fast, then longer ones.
pub fn piece_len(start: f64) -> f64 {
    if start < 1.0 {
        240.0
    } else {
        1200.0
    }
}

/// Words near the end of a piece may be cut in half: drop the ones that start in the last 1.5 s (unless it is the
/// book's end) and start the next piece right after the last kept word.
pub fn keep_piece(
    raw: &[(String, f64, f64, String)],
    voice_of: &dyn Fn(&str) -> usize,
    start: f64,
    len: f64,
    duration: f64,
) -> (Vec<Word>, f64) {
    let last = start + len >= duration - 0.5;
    let cut = if last { f64::MAX } else { len - 1.5 };
    let kept: Vec<Word> = raw
        .iter()
        .filter(|w| w.1 < cut)
        .map(|w| (w.0.clone(), start + w.1, start + w.2, voice_of(&w.3)))
        .collect();
    let next = if last {
        duration
    } else {
        kept.last().map(|w| w.2).unwrap_or(0.0).max(start + len - 1.5)
    };
    (kept, next)
}

/// Fonema can end between saving a piece's words and noting how far it got. The piece is then heard again, so what it left
/// goes first; what the owner fixed there stays.
pub fn drop_unfinished(words: &mut Vec<Word>, start: f64, fixes: &[Fix]) {
    let mut i = 0;
    words.retain(|w| {
        let fixed = fixes.iter().any(|f| f.at <= i && i < f.at + f.len);
        i += 1;
        w.1 < start || fixed
    });
}

/// Where a stretch that starts at `from` ends when a finished book is searched for missed speech: between two words close
/// together, so no gap is cut in two. Four minutes: 20 like the first time peak at 7.7 GB of graphics memory, and on an
/// 8 GB card with other windows open that crawls (4 minutes: 6.6 GB, as fast).
pub fn gap_stretch(words: &[Word], from: f64, duration: f64) -> f64 {
    let far = from + 240.0;
    if far >= duration {
        return duration;
    }
    let i = words.partition_point(|w| w.1 <= far);
    (1..i).rev().take_while(|&i| words[i].1 > from + 120.0).find(|&i| words[i].1 - words[i - 1].2 < 0.5).map_or(far, |i| words[i].1)
}

/// Puts found words between the ones a book has; how many went in. A word that would stand on another, or inside a stretch
/// the owner fixed (sync.rs), is left out; the fixes know their place by word number, so it moves along.
pub fn put_in(words: &mut Vec<Word>, found: Vec<Word>, fixes: &mut [Fix]) -> usize {
    let before = words.len();
    for w in found {
        let mid = (w.1 + w.2) / 2.0;
        let at = words.partition_point(|x| x.1 < w.1);
        let on_another = at > 0 && words[at - 1].2 > mid || words.get(at).is_some_and(|x| x.1 < mid);
        if on_another || fixes.iter().any(|f| f.at < at && at < f.at + f.len) {
            continue;
        }
        fixes.iter_mut().filter(|f| f.at >= at).for_each(|f| f.at += 1);
        words.insert(at, w);
    }
    words.len() - before
}

/// Takes the made-up phrases (`align::made_up`) out of a book's words, and returns when the search for skipped speech should
/// start again: they stood where something else was said. None when there are none. A stretch the owner fixed (sync.rs) stays
/// as they left it.
pub fn take_loops_out(words: &mut Vec<Word>, fixes: &mut [Fix]) -> Option<f64> {
    let mut out = crate::align::made_up(words);
    for f in fixes.iter() {
        out.iter_mut().skip(f.at).take(f.len).for_each(|x| *x = false);
    }
    let first = out.iter().position(|&x| x)?;
    // a few words before it: the search tells the words it finds from the ones next to them
    let from = words[first.saturating_sub(5)].1;
    for f in fixes.iter_mut() {
        f.at -= out[..f.at.min(out.len())].iter().filter(|&&x| x).count();
    }
    let mut gone = out.into_iter();
    words.retain(|_| !gone.next().unwrap_or(false));
    Some(from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::Kind;

    #[test]
    fn a_piece_heard_again_does_not_stand_twice() {
        let fix = |at, len| Fix { t0: 0.0, t1: 0.0, kind: Kind::Heard, at, len, before: vec![] };
        let all = vec![w("one", 0.0, 0.5), w("two", 59.0, 60.0), w("three", 60.0, 60.4), w("four", 61.0, 61.5)];
        let mut words = all.clone();
        drop_unfinished(&mut words, 60.0, &[]);
        assert_eq!(words, all[..2]);
        // a fix moved the last words past the piece's end: they are the owner's
        let mut words = all.clone();
        drop_unfinished(&mut words, 60.0, &[fix(1, 2)]);
        assert_eq!(words, all[..3]);
        let mut words = all.clone();
        drop_unfinished(&mut words, 0.0, &[]);
        assert!(words.is_empty());
    }

    fn w(t: &str, a: f64, b: f64) -> Word {
        (t.into(), a, b, 0)
    }

    #[test]
    fn found_words_go_between_and_fixes_move_along() {
        let mut words = vec![w("a", 0.0, 0.5), w("d", 10.0, 10.5), w("e", 14.0, 14.5), w("f", 20.0, 20.5)];
        let fix = |at, len| Fix { t0: 0.0, t1: 0.0, kind: Kind::Nudge { d: 0.0 }, at, len, before: vec![] };
        let mut fixes = vec![fix(0, 1), fix(1, 2)];
        // "x" stands on "d"; "y" is inside the second fix
        let n = put_in(&mut words, vec![w("b", 3.0, 3.4), w("c", 4.0, 4.4), w("x", 10.1, 10.4), w("y", 12.0, 12.4), w("z", 17.0, 17.4)], &mut fixes);
        assert_eq!(n, 3);
        assert_eq!(words.iter().map(|w| w.0.as_str()).collect::<String>(), "abcdezf");
        assert_eq!((fixes[0].at, fixes[1].at), (0, 3));
    }

    #[test]
    fn made_up_phrases_go_and_the_search_starts_before_them() {
        // ten real words a second apart, then a loop of eight in 0.4 s, then two more real ones
        let mut words: Vec<Word> = (0..10).map(|i| w("real", i as f64, i as f64 + 0.5)).collect();
        words.extend((0..8).map(|i| w("loop", 10.0 + i as f64 * 0.05, 10.05 + i as f64 * 0.05)));
        words.extend([w("end", 20.0, 20.5), w("end", 21.0, 21.5)]);
        let fix = |at, len| Fix { t0: 0.0, t1: 0.0, kind: Kind::Nudge { d: 0.0 }, at, len, before: vec![] };

        let (mut a, mut fixes) = (words.clone(), vec![fix(2, 3), fix(18, 2)]);
        assert_eq!(take_loops_out(&mut a, &mut fixes), Some(5.0));
        assert_eq!(a.len(), 12);
        assert!(a.iter().all(|w| w.0 != "loop"));
        assert_eq!((fixes[0].at, fixes[1].at), (2, 10));
        assert_eq!(take_loops_out(&mut a, &mut fixes), None);

        // the owner fixed that very stretch: nothing moves, and the search does not start over at every start
        let mut b = words.clone();
        assert_eq!(take_loops_out(&mut b, &mut [fix(10, 8)]), None);
        assert_eq!(b.len(), 20);
    }

    #[test]
    fn a_gap_is_never_cut_in_two() {
        // words every second up to 200 s, then a 100 s hole
        let mut words: Vec<Word> = (0..200).map(|i| w("x", i as f64, i as f64 + 0.8)).collect();
        words.extend((300..600).map(|i| w("x", i as f64, i as f64 + 0.8)));
        assert_eq!(gap_stretch(&words, 0.0, 600.0), 199.0);
        assert_eq!(gap_stretch(&words, 199.0, 600.0), 439.0);
        assert_eq!(gap_stretch(&words, 439.0, 600.0), 600.0);
        assert_eq!(gap_stretch(&[], 0.0, 600.0), 240.0);
    }

    fn sp(label: &str, emb: &[f32], secs: f64) -> LocalSpeaker {
        LocalSpeaker { label: label.into(), emb: emb.to_vec(), secs }
    }

    #[test]
    fn voices_keep_their_index_across_pieces() {
        let mut prints = vec![];
        let a = match_voices(&mut prints, &[sp("SPEAKER_00", &[1.0, 0.0, 0.0], 100.0), sp("SPEAKER_01", &[0.0, 1.0, 0.0], 30.0)]);
        assert_eq!(a, vec![("SPEAKER_00".into(), 0), ("SPEAKER_01".into(), 1)]);
        // next piece: labels swapped, embeddings close to the first piece's
        let b = match_voices(&mut prints, &[sp("SPEAKER_00", &[0.1, 0.95, 0.0], 20.0), sp("SPEAKER_01", &[0.9, 0.1, 0.1], 90.0)]);
        assert_eq!(b, vec![("SPEAKER_00".into(), 1), ("SPEAKER_01".into(), 0)]);
        assert_eq!(prints.len(), 2);
    }

    #[test]
    fn a_new_voice_is_added_and_a_blip_is_folded_in() {
        let mut prints = vec![];
        match_voices(&mut prints, &[sp("A", &[1.0, 0.0, 0.0], 100.0)]);
        let m = match_voices(&mut prints, &[sp("A", &[0.0, 0.0, 1.0], 50.0), sp("B", &[0.0, 1.0, 0.0], 1.0)]);
        assert_eq!(prints.len(), 2);
        assert_eq!(m[0].1, 1);
        assert!(m[1].1 < 2);
    }

    #[test]
    fn one_reader_split_in_a_piece_stays_one_voice() {
        let mut prints = vec![];
        match_voices(&mut prints, &[sp("A", &[1.0, 0.0, 0.0], 600.0), sp("B", &[0.0, 1.0, 0.0], 100.0)]);
        // the diarizer gives the narrator two labels; both are near voice 0, a real second reader stays voice 1
        let m = match_voices(&mut prints, &[sp("X", &[0.95, 0.1, 0.0], 400.0), sp("Y", &[0.9, 0.0, 0.2], 300.0), sp("Z", &[0.1, 1.0, 0.0], 50.0)]);
        assert_eq!(m.iter().map(|x| x.1).collect::<Vec<_>>(), vec![0, 0, 1]);
        assert_eq!(prints.len(), 2);
    }

    #[test]
    fn pieces_chain_without_cut_words() {
        let raw = vec![
            ("one".to_string(), 0.5, 0.9, "S".to_string()),
            ("two".to_string(), 237.0, 238.2, "S".to_string()),
            ("thr".to_string(), 239.0, 239.9, "S".to_string()),
        ];
        let (kept, next) = keep_piece(&raw, &|_| 0, 0.0, 240.0, 3600.0);
        assert_eq!(kept.len(), 2);
        assert_eq!(next, 238.5);
        let (kept, next) = keep_piece(&raw, &|_| 0, 3360.0, 240.0, 3600.0);
        assert_eq!(kept.len(), 3);
        assert_eq!(kept[2].1, 3599.0);
        assert_eq!(next, 3600.0);
    }
}
