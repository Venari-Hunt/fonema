use crate::library::Word;
use crate::media::cmd;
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
    pub fn start(python: &str, script: &Path) -> Result<Worker, String> {
        let mut child = cmd(python)
            .arg("-u")
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| format!("Couldn’t start the transcription engine ({python}). Check Settings › Transcribing."))?;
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
        let req = serde_json::json!({ "wav": wav, "lang": lang, "speakers": speakers });
        writeln!(self.stdin, "{req}").map_err(|e| e.to_string())?;
        self.stdin.flush().map_err(|e| e.to_string())?;
        let r = self.read()?;
        if let Some(e) = r.error {
            return Err(e);
        }
        Ok(Piece { words: r.words, speakers: r.speakers })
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

fn dot(a: &[f32], b: &[f32]) -> f32 {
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

/// Pairs of book voices that sound alike: (smaller, larger, likeness), most alike first.
pub fn alike_voices(prints: &[VoicePrint]) -> Vec<(usize, usize, f32)> {
    let mut out = vec![];
    for i in 0..prints.len() {
        for j in i + 1..prints.len() {
            let s = dot(&prints[i].emb, &prints[j].emb);
            if s >= ALIKE {
                let (a, b) = if prints[i].secs <= prints[j].secs { (i, j) } else { (j, i) };
                out.push((a, b, s));
            }
        }
    }
    out.sort_by(|a, b| b.2.total_cmp(&a.2));
    out
}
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn alike_voices_are_offered_smaller_first() {
        let p = |e: &[f32], secs: f64| VoicePrint { emb: e.to_vec(), secs };
        let prints = vec![p(&[1.0, 0.0], 5000.0), p(&[0.0, 1.0], 900.0), p(&[0.94, 0.34], 2000.0)];
        let a = alike_voices(&prints);
        assert_eq!(a.len(), 1);
        assert_eq!((a[0].0, a[0].1), (2, 0));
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
