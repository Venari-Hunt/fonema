use crate::library::{self, Book, Chapter, Voice};
use crate::settings::Settings;
use crate::transcribe::{self, VoicePrint, Worker};
use crate::{feed, links, media, parts, voices, Shared};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// What the queue is doing, for the rail's "Transcribing ahead" card.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Now {
    pub book: String,
    /// idle | downloading | loading | transcribing | gaps | paused | game | setup | voice (the voice engine downloads, `note` says how
    /// much of it in %) | reading (a book is read aloud)
    pub phase: String,
    pub note: String,
}

pub fn set_now(app: &AppHandle, s: &Shared, now: Now) {
    let mut cur = s.now.lock().unwrap();
    if cur.phase != now.phase || cur.book != now.book || cur.note != now.note {
        *cur = now.clone();
        let _ = app.emit("now", now);
    }
}

pub fn update_book(app: &AppHandle, s: &Shared, id: &str, f: impl FnOnce(&mut Book)) -> Result<Book, String> {
    let _g = s.book_lock.lock().unwrap();
    let books = s.books_dir();
    let mut b = library::load_book(&books, id)?;
    if b.status == "removed" || library::is_removed(&books, id) {
        return Err("This book was removed.".into());
    }
    f(&mut b);
    library::save_book(&books, &b)?;
    let _ = app.emit("book", b.clone());
    Ok(b)
}

pub fn load_prints(dir: &Path) -> Vec<VoicePrint> {
    std::fs::read_to_string(dir.join("voices.prints.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// Time heard per voice, and where each is first heard (for Hear).
pub fn recount(b: &mut Book, words: &[library::Word]) {
    for (i, v) in b.voices.iter_mut().enumerate() {
        v.secs = words.iter().filter(|w| w.3 == i).map(|w| w.2 - w.1).sum();
        if v.sample < 0.0 || v.secs > 0.0 {
            v.sample = words.iter().find(|w| w.3 == i).map(|w| w.1).unwrap_or(-1.0);
        }
    }
}

/// Moves every word of `from` to `into` and records it, so it can be split again.
pub fn merge(app: &AppHandle, s: &Shared, id: &str, from: usize, into: usize, auto: bool) -> Result<Book, String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, id);
    let words = {
        let _g = s.book_lock.lock().unwrap();
        let b = library::load_book(&books, id)?;
        let like = voices::likeness(&load_prints(&dir), &b.voices, from, into);
        voices::merge_files(&books, id, from, into, like, auto)?
    };
    let b = update_book(app, s, id, |b| {
        if let Some(v) = b.voices.get_mut(from) {
            v.merged_into = Some(into);
        }
        recount(b, &words);
    })?;
    let _ = app.emit("words-reset", id.to_string());
    Ok(b)
}

/// Joins the voices that pass the likeness the owner taught by merging (nothing until they merged once).
pub fn learned_joins(app: &AppHandle, s: &Shared, id: &str) -> Result<Book, String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, id);
    let mut b = library::load_book(&books, id)?;
    for (from, into, _) in voices::auto_joins(&load_prints(&dir), &b.voices, &voices::load(&dir)?) {
        b = merge(app, s, id, from, into, true)?;
    }
    Ok(b)
}

/// The oldest book with work left; without a ready engine only downloads, so they never wait behind setup. Reading a book aloud
/// takes hours and needs the engine in the end, so it comes after all else.
fn next_job(books: &Path, can_transcribe: bool) -> Option<Book> {
    next_of(library::list_books(books), can_transcribe)
}

fn next_of(mut all: Vec<Book>, can_transcribe: bool) -> Option<Book> {
    let aloud = |b: &Book| b.status == "downloading" && crate::aloud::is_voice(b);
    all.sort_by_key(|b| (aloud(b), b.created_at));
    all.into_iter().find(|b| match b.status.as_str() {
        "downloading" => can_transcribe || !aloud(b),
        "waiting" | "transcribing" => can_transcribe,
        _ => false,
    })
}

/// The oldest finished book that was never searched for speech the engine skipped. `skip`: the ones it failed on since start.
fn next_gaps(books: &Path, skip: &[String]) -> Option<Book> {
    library::list_books(books).into_iter().rev().find(|b| b.status == "ready" && !b.audio.is_empty() && b.joins.is_empty() && b.gaps_to < b.duration - 0.5 && !skip.contains(&b.id))
}

/// Gets the book's audio. A book in parts gets one part per call, so a pause, a game or an update can come in between.
/// True once the audio is whole.
fn fetch(app: &AppHandle, s: &Shared, b: &Book) -> Result<bool, String> {
    let dir = library::book_dir(&s.books_dir(), &b.id);
    set_now(app, s, Now { book: b.id.clone(), phase: "downloading".into(), note: String::new() });
    let mut last = Instant::now();
    let mut on_progress = |p| {
        if last.elapsed() > Duration::from_millis(700) {
            last = Instant::now();
            let _ = update_book(app, s, &b.id, |x| x.progress = p);
        }
    };
    let mut starts = vec![];
    let audio = if !b.parts.is_empty() {
        if let Some(i) = parts::missing(&dir, b.parts.len()) {
            parts::get(&dir, &b.parts, i, &mut on_progress)?;
            return Ok(false);
        }
        let (name, at) = parts::join(&dir, b.parts.len())?;
        starts = at;
        name
    } else if b.source.starts_with("http://") || b.source.starts_with("https://") {
        let cookies = s.settings.lock().unwrap().cookies_from.clone();
        links::download(&b.source, &dir, &links::Opts { cookies, ext: b.ext.clone() }, &mut on_progress)?
    } else {
        let src = PathBuf::from(&b.source);
        let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_else(|| "m4a".into());
        let name = format!("audio.{ext}");
        std::fs::copy(&src, dir.join(&name)).map_err(|e| format!("Couldn’t copy the file: {e}"))?;
        name
    };
    let found = media::probe_file(&dir.join(&audio))?;
    // only a nicety: without it the book draws its own cover
    let cover = if b.cover.is_empty() && !b.art.is_empty() { feed::save_cover(&b.art, &dir) } else { None };
    update_book(app, s, &b.id, |x| {
        x.audio = audio;
        x.progress = 1.0;
        // a book text added meanwhile brought a better one
        if let Some(c) = cover.filter(|_| x.cover.is_empty()) {
            x.cover = c;
        }
        if found.duration > 0.0 {
            x.duration = found.duration;
        }
        if !starts.is_empty() {
            x.chapters = b.parts.iter().zip(starts).map(|(p, start)| Chapter { title: p.title.clone(), start }).collect();
        } else if x.chapters.len() < 2 && found.chapters.len() > 1 {
            x.chapters = found.chapters;
        }
        x.status = "transcribing".into();
    })?;
    if !b.parts.is_empty() {
        parts::clean(&dir);
    }
    Ok(true)
}

fn lang_code(l: &str) -> Option<&'static str> {
    match l {
        "en" => Some("en"),
        "pt" => Some("pt"),
        _ => None,
    }
}

fn transcribe_piece(app: &AppHandle, s: &Shared, b: &Book, worker: &mut Worker) -> Result<(), String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &b.id);
    let start = b.transcribed_to;
    if crate::more::is_part(b) {
        if start == 0.0 {
            crate::more::begin(app, s, b)?;
        } else if start >= b.duration - 0.5 {
            // all heard before; only putting it into its book failed, and is tried again
            update_book(app, s, &b.id, |x| x.status = "ready".into())?;
            crate::more::go_on(app, s, &b.joins);
            return Ok(());
        }
    }
    let len = transcribe::piece_len(start).min((b.duration - start).max(0.5));
    let began = Instant::now();
    let wav = std::env::temp_dir().join(format!("fonema-{}.wav", b.id));
    media::cut_wav(&dir.join(&b.audio), start, len, &wav)?;
    let piece = worker.run(&wav, lang_code(&b.language), b.find_speakers);
    let _ = std::fs::remove_file(&wav);
    let piece = piece?;

    let mut prints: Vec<VoicePrint> = library::read_kept(&dir.join("voices.prints.json"))?;
    let map = if b.find_speakers {
        transcribe::match_voices(&mut prints, &piece.speakers)
    } else {
        vec![]
    };
    let voice_of = |label: &str| map.iter().find(|(l, _)| l == label).map(|(_, g)| *g).unwrap_or(0);
    let (mut kept, next) = transcribe::keep_piece(&piece.words, &voice_of, start, len, b.duration);

    let words = {
        let _g = s.book_lock.lock().unwrap();
        // merges read now, not at the piece start: the owner may have merged while the piece ran
        let merged = library::load_book(&books, &b.id)?.voices;
        let mut h = voices::load(&dir)?;
        if !h.merges.is_empty() {
            let raw: Vec<(f64, f64, usize)> = kept.iter().map(|w| (w.1, w.2, w.3)).collect();
            voices::note_piece(&mut h, &merged, &raw);
            voices::save(&dir, &h)?;
        }
        for w in kept.iter_mut() {
            w.3 = voices::root(&merged, w.3);
        }
        let mut words = library::load_words(&books, &b.id)?;
        transcribe::drop_unfinished(&mut words, start, &crate::sync::load(&dir)?);
        words.extend(kept);
        library::save_words(&books, &b.id, &words)?;
        words
    };
    if b.find_speakers {
        let json = serde_json::to_string(&prints).map_err(|e| e.to_string())?;
        library::write_atomic(&dir.join("voices.prints.json"), &json)?;
    }
    let n_voices = if b.find_speakers { prints.len().max(1) } else { 1 };
    let done = next >= b.duration - 0.5;
    let piece_speed = len / began.elapsed().as_secs_f64().max(0.1);
    update_book(app, s, &b.id, |x| {
        x.speed = if x.speed > 0.0 { 0.6 * x.speed + 0.4 * piece_speed } else { piece_speed };
        while x.voices.len() < n_voices {
            let i = x.voices.len();
            x.voices.push(Voice { name: String::new(), color: library::voice_tone(i), secs: 0.0, sample: -1.0, merged_into: None });
        }
        recount(x, &words);
        x.transcribed_to = next.min(x.duration);
        if x.gaps_to >= start - 0.5 {
            x.gaps_to = x.transcribed_to;
        }
        x.status = if done { "ready".into() } else { "transcribing".into() };
    })?;
    if done {
        crate::log::book(b, "transcribed");
    }
    let _ = app.emit("words", b.id.clone());
    if b.find_speakers {
        learned_joins(app, s, &b.id)?;
    }
    if done && !b.text_file.is_empty() {
        match_book_text(app, s, &b.id);
    }
    if done {
        if crate::more::is_part(b) {
            crate::more::go_on(app, s, &b.joins);
        } else if !b.joins.is_empty() {
            crate::joining::finish(app, s, &b.id);
        } else {
            // a part added while this book was still being heard, or after it failed
            crate::more::go_on(app, s, &b.id);
        }
    }
    Ok(())
}

/// One stretch of a finished book: puts in the words the engine skipped when it was transcribed, and touches no other.
fn hear_gaps(app: &AppHandle, s: &Shared, b: &Book, worker: &mut Worker) -> Result<(), String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &b.id);
    // with a book text the words shown are made from the heard ones, so those get the new words and are matched again
    let heard_file = dir.join("words.heard.json");
    let matched = heard_file.exists();
    let load = || -> Result<Vec<library::Word>, String> {
        if matched {
            library::read_kept(&heard_file)
        } else {
            library::load_words(&books, &b.id)
        }
    };
    let words = load()?;
    let from = b.gaps_to;
    let to = transcribe::gap_stretch(&words, from, b.duration);
    let known: Vec<library::Word> = words.iter().filter(|w| w.1 >= from && w.1 < to).map(|w| (w.0.clone(), w.1 - from, w.2 - from, w.3)).collect();
    let wav = std::env::temp_dir().join(format!("fonema-gaps-{}.wav", b.id));
    media::cut_wav(&dir.join(&b.audio), from, to - from, &wav)?;
    let found = worker.missing(&wav, lang_code(&b.language), &known);
    let _ = std::fs::remove_file(&wav);
    let mut found: Vec<library::Word> = found?.into_iter().map(|(t, a, e, v)| (t, from + a, from + e, v)).collect();

    let (n, words) = {
        let _g = s.book_lock.lock().unwrap();
        // read again: the owner may have merged voices or fixed the sync while the engine ran
        let merged = library::load_book(&books, &b.id)?.voices;
        found.iter_mut().for_each(|w| w.3 = voices::root(&merged, w.3));
        let mut words = load()?;
        let mut fixes = if matched { vec![] } else { crate::sync::load(&dir)? };
        let n = transcribe::put_in(&mut words, found, &mut fixes);
        if n > 0 && matched {
            library::write_atomic(&heard_file, &serde_json::to_string(&words).map_err(|e| e.to_string())?)?;
        } else if n > 0 {
            library::save_words(&books, &b.id, &words)?;
            if !fixes.is_empty() {
                crate::sync::save(&dir, &fixes)?;
            }
        }
        (n, words)
    };
    let done = to >= b.duration - 0.5;
    let now = update_book(app, s, &b.id, |x| {
        x.gaps_to = to;
        x.gap_words += n;
        if n > 0 && !matched {
            recount(x, &words);
        }
    })?;
    if n > 0 && !matched {
        let _ = app.emit("words-reset", b.id.clone());
    }
    if done {
        crate::log::book(b, &format!("searched for skipped speech, {} words added", now.gap_words));
        if now.gap_words > 0 && !b.text_file.is_empty() {
            match_book_text(app, s, &b.id);
        }
    }
    Ok(())
}

/// Books transcribed before 2026-12-25 still have the phrases the engine made up (align.rs, `made_up`): they go at start, and
/// the speech they stood on is searched from there. Found by looking, so a book without any costs nothing.
fn take_loops_out(app: &AppHandle, s: &Shared) {
    let books = s.books_dir();
    for b in library::list_books(&books).into_iter().filter(|b| b.status == "ready" && !b.text_only) {
        let dir = library::book_dir(&books, &b.id);
        let heard_file = dir.join("words.heard.json");
        // with a book text the words shown were matched without them already; the heard ones hide the speech under them
        let matched = heard_file.exists();
        let out = (|| -> Result<Option<(f64, Vec<library::Word>)>, String> {
            let _g = s.book_lock.lock().unwrap();
            let mut words: Vec<library::Word> = if matched { library::read_kept(&heard_file)? } else { library::load_words(&books, &b.id)? };
            let mut fixes = if matched { vec![] } else { crate::sync::load(&dir)? };
            let Some(from) = transcribe::take_loops_out(&mut words, &mut fixes) else { return Ok(None) };
            if matched {
                library::write_atomic(&heard_file, &serde_json::to_string(&words).map_err(|e| e.to_string())?)?;
            } else {
                library::save_words(&books, &b.id, &words)?;
                if !fixes.is_empty() {
                    crate::sync::save(&dir, &fixes)?;
                }
            }
            Ok(Some((from, words)))
        })();
        let (from, words) = match out {
            Ok(Some(x)) => x,
            Ok(None) => continue,
            Err(e) => {
                crate::log::book(&b, &format!("made-up phrases not taken out: {e}"));
                continue;
            }
        };
        let _ = update_book(app, s, &b.id, |x| {
            x.gaps_to = x.gaps_to.min(from);
            if !matched {
                recount(x, &words);
            }
        });
        crate::log::book(&b, "made-up phrases taken out");
        if !matched {
            let _ = app.emit("words-reset", b.id.clone());
        }
    }
}

/// Books matched by an older Fonema, whose match lacks something newer: matched again once, at start. A book without audio is
/// laid out again the same way.
fn match_old_books(app: &AppHandle, s: &Shared) {
    let books = s.books_dir();
    for b in library::list_books(&books) {
        let old = || {
            let known: serde_json::Value = std::fs::read_to_string(library::book_dir(&books, &b.id).join("words.guessed.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
            known["v"] != crate::align::MATCH_V || (b.text_file.ends_with(".epub") && known["look"] != crate::epub::LOOK_V)
        };
        if b.status == "ready" && (b.text_share > 0.0 || b.text_only) && old() {
            match_book_text(app, s, &b.id);
        }
    }
}

/// Swaps the transcript's words for the book's own (spelling, names, punctuation), keeping
/// the timing. The transcript stays in words.heard.json, so this can run again.
pub fn match_book_text(app: &AppHandle, s: &Shared, id: &str) {
    let books = s.books_dir();
    let dir = library::book_dir(&books, id);
    let Ok(b) = library::load_book(&books, id) else { return };
    if b.text_only {
        return crate::reading::again(app, s, &b);
    }
    let heard_file = dir.join("words.heard.json");
    let heard = if heard_file.exists() { library::read_kept::<Vec<library::Word>>(&heard_file) } else { library::load_words(&books, id) };
    let heard = match heard {
        Ok(h) => h,
        // nothing is known about the text then, so what an earlier match left stays
        Err(e) => return crate::log::book(&b, &format!("book text not matched, the transcript can't be read: {e}")),
    };
    let real = crate::align::without_loops(&heard);
    let grown = |x: &Book| (x.duration - b.duration).abs() > 0.01;
    let result = crate::align::book_text(&dir.join(&b.text_file)).and_then(|book| {
        let m = crate::align::align(&real, &book.words, &book.marks, &book.paras, &book.notes).ok_or_else(|| "The book text didn’t match the audio; the transcript is kept.".to_string())?;
        Ok((m, book))
    });
    let (mut chapters, mut marks) = (vec![], vec![]);
    let (share, note) = match result {
        Ok((m, book)) => {
            let known = crate::align::known(&m, &book).to_string();
            (chapters, marks) = (m.chapters, book.marks);
            let _g = s.book_lock.lock().unwrap();
            // more audio came in meanwhile (more.rs): these words are the old, shorter ones, and it is matched again after it
            if library::load_book(&books, id).map_or(true, |x| grown(&x)) {
                return;
            }
            let saved = (|| {
                if !heard_file.exists() {
                    let json = serde_json::to_string(&heard).map_err(|e| e.to_string())?;
                    library::write_atomic(&heard_file, &json)?;
                }
                // the owner's sync fixes (sync.rs) go back on the new words; they stay across every re-match
                let mut words = m.words.clone();
                let mut fixes = crate::sync::load(&dir)?;
                if !fixes.is_empty() {
                    crate::sync::reapply(&mut words, &real, &mut fixes);
                    crate::sync::save(&dir, &fixes)?;
                }
                library::save_words(&books, id, &words)?;
                if let Some(look) = &book.look {
                    crate::epub::save(&dir, look)?;
                }
                library::write_atomic(&dir.join("words.guessed.json"), &known)
            })();
            match saved {
                Ok(()) => (m.share, String::new()),
                Err(e) => (0.0, e),
            }
        }
        Err(e) => (0.0, e),
    };
    crate::log::book(&b, &if note.is_empty() { format!("book text matched {:.0}%", share * 100.0) } else { format!("book text: {note}") });
    let _ = update_book(app, s, id, |x| {
        if grown(x) {
            return;
        }
        x.text_share = share;
        x.text_note = note;
        // the book's own chapters, timed on the audio, unless the audio file brings as many of its own; ones an earlier match
        // made are always replaced
        if chapters.len() > x.chapters.len() || !chapters.is_empty() && crate::align::from_marks(&x.chapters, &marks) {
            x.chapters = chapters;
        }
    });
    if share > 0.0 {
        let _ = app.emit("words-reset", id.to_string());
    }
}

/// Set while an update is about to install: the queue stops at the next piece boundary (never mid-piece, so no book is
/// marked failed by an engine killed under it) and frees the engine; PARKED says it has.
pub static UPDATING: AtomicBool = AtomicBool::new(false);
pub static PARKED: AtomicBool = AtomicBool::new(false);

/// The one background queue: downloads, then transcribes piece by piece, oldest book first.
/// A stretch to hear again (Re-time from audio, `sync_retime`): audio seconds from..from+len of book `id`.
pub struct RetimeAsk {
    pub id: String,
    pub from: f64,
    pub len: f64,
    pub reply: std::sync::mpsc::Sender<Result<Vec<library::Word>, String>>,
}

/// Runs the worker on one stretch; the heard words come back in book time.
fn hear_again(s: &Shared, settings: &Settings, script: &Path, worker: &mut Option<Worker>, ask: &RetimeAsk) -> Result<Vec<library::Word>, String> {
    let books = s.books_dir();
    let b = library::load_book(&books, &ask.id)?;
    let dir = library::book_dir(&books, &b.id);
    if worker.is_none() {
        *worker = Some(start_worker(settings, script)?);
    }
    let wav = std::env::temp_dir().join(format!("fonema-retime-{}.wav", b.id));
    let len = ask.len.min((b.duration - ask.from).max(0.5));
    media::cut_wav(&dir.join(&b.audio), ask.from, len, &wav)?;
    let piece = worker.as_mut().unwrap().run(&wav, lang_code(&b.language), false);
    let _ = std::fs::remove_file(&wav);
    let piece = piece.inspect_err(|_| *worker = None)?;
    Ok(piece.words.into_iter().map(|(t, a, e, _)| (t, ask.from + a, ask.from + e, 0)).collect())
}

pub fn start_worker(settings: &Settings, script: &Path) -> Result<Worker, String> {
    Worker::start(&crate::setup::python(&settings.python), script, &crate::setup::models(&settings.models_dir))
}

pub fn run(app: AppHandle, s: Arc<Shared>) {
    let script = s.worker_script.clone();
    let mut worker: Option<Worker> = None;
    // never loaded together with the worker: the two don't fit on one graphics card (aloud.rs)
    let mut speaker: Option<crate::aloud::Speaker> = None;
    let mut idle_since = Instant::now();
    let mut fails = 0;
    let mut skip_gaps: Vec<String> = vec![];
    // before a book is laid out or matched again: a join goes by the words as they were
    crate::joining::resume(&app, &s);
    crate::more::resume(&app, &s);
    take_loops_out(&app, &s);
    match_old_books(&app, &s);
    loop {
        let settings = s.settings.lock().unwrap().clone();
        let books = s.books_dir();
        let engine_ok = !crate::setup::running() && crate::setup::engine_ready(&settings.python);
        let job = next_job(&books, engine_ok).or_else(|| next_gaps(&books, &skip_gaps).filter(|_| engine_ok));
        // a book that waits for setup (docs/setup.md); never failed for it
        let held = if engine_ok || job.is_some() { None } else { next_job(&books, true) };
        let updating = UPDATING.load(Ordering::SeqCst);
        let paused = s.paused.load(Ordering::SeqCst) || updating;
        if !updating {
            PARKED.store(false, Ordering::SeqCst);
        }
        let ask = s.retime.lock().unwrap().take();
        if let Some(ask) = ask {
            let r = if updating {
                Err("Fonema is getting ready to update. Try again after it restarts.".to_string())
            } else {
                speaker = None;
                hear_again(&s, &settings, &script, &mut worker, &ask)
            };
            let _ = ask.reply.send(r);
            idle_since = Instant::now();
            continue;
        }
        let sample = s.sample.lock().unwrap().take();
        if let Some(sample) = sample.filter(|_| !updating) {
            sample.make(&app, &s, &settings, &script, &mut worker, &mut speaker);
            idle_since = Instant::now();
            continue;
        }
        let running = if job.is_some() && settings.pause_for_games { crate::busy::game_running() } else { None };
        // "Start anyway" holds until no game runs
        if running.is_none() {
            s.game_ok.store(false, Ordering::SeqCst);
        }
        let game = running.filter(|_| !s.game_ok.load(Ordering::SeqCst));

        let Some(b) = job.filter(|_| !paused && game.is_none()) else {
            let (phase, note) = if paused {
                ("paused", String::new())
            } else if let Some(g) = &game {
                ("game", g.clone())
            } else if held.is_some() {
                ("setup", String::new())
            } else {
                ("idle", String::new())
            };
            let book = held.as_ref().filter(|_| phase == "setup").map(|h| h.id.clone()).unwrap_or_default();
            set_now(&app, &s, Now { book, phase: phase.into(), note });
            // free the graphics memory for the game, or after a minute with nothing to do
            if game.is_some() || updating || idle_since.elapsed() > Duration::from_secs(60) {
                worker = None;
                speaker = None;
            }
            if updating {
                PARKED.store(true, Ordering::SeqCst);
            }
            std::thread::sleep(Duration::from_secs(if game.is_some() { 10 } else { 1 }));
            continue;
        };
        idle_since = Instant::now();

        let r = if b.status == "downloading" {
            let got = if crate::aloud::is_voice(&b) { crate::aloud::step(&app, &s, &b, &settings, &script, &mut worker, &mut speaker) } else { fetch(&app, &s, &b) };
            got.map(|whole| {
                if whole {
                    crate::log::book(&b, "audio is here");
                }
            })
        } else {
            speaker = None;
            if worker.is_none() {
                set_now(&app, &s, Now { book: b.id.clone(), phase: "loading".into(), note: String::new() });
                worker = match start_worker(&settings, &script) {
                    Ok(w) => Some(w),
                    Err(e) => {
                        crate::log::book(&b, &format!("the engine didn't start: {e}"));
                        if b.status == "ready" {
                            skip_gaps.push(b.id.clone());
                            continue;
                        }
                        let _ = update_book(&app, &s, &b.id, |x| {
                            x.status = "failed".into();
                            x.error = e.clone();
                        });
                        continue;
                    }
                };
            }
            let gaps = b.status == "ready";
            set_now(&app, &s, Now { book: b.id.clone(), phase: if gaps { "gaps" } else { "transcribing" }.into(), note: String::new() });
            let r = if gaps { hear_gaps(&app, &s, &b, worker.as_mut().unwrap()) } else { transcribe_piece(&app, &s, &b, worker.as_mut().unwrap()) };
            if r.is_err() {
                worker = None;
            }
            r
        };
        match r {
            Ok(()) => fails = 0,
            Err(e) => {
                fails += 1;
                crate::log::book(&b, &format!("{} failed (try {fails}): {e}", b.status));
                if b.status == "ready" {
                    // the book itself is fine: leave it alone until the next start
                    if fails >= 2 {
                        fails = 0;
                        skip_gaps.push(b.id.clone());
                    }
                } else if fails >= 2 || b.status == "downloading" {
                    fails = 0;
                    let _ = update_book(&app, &s, &b.id, |x| {
                        x.status = "failed".into();
                        x.error = e.clone();
                    });
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_book_read_aloud_waits_for_the_others_and_for_setup() {
        let b = |id: &str, created_at, status: &str, source: &str| Book { id: id.into(), created_at, status: status.into(), source: source.into(), ..Default::default() };
        let aloud = b("aloud", 1, "downloading", "voice:own-1-0");
        let next = |all: &[Book], ready| next_of(all.to_vec(), ready).map(|b| b.id).unwrap_or_default();
        let link = b("link", 2, "downloading", "https://a.example");
        assert_eq!(next(&[aloud.clone(), link.clone()], true), "link");
        assert_eq!(next(&[aloud.clone(), b("heard", 3, "transcribing", "a.mp3")], true), "heard");
        assert_eq!(next(&[aloud.clone()], true), "aloud");
        assert_eq!(next(&[aloud.clone()], false), "");
        assert_eq!(next(&[aloud, link], false), "link");
        // once its audio is whole it is a book like any other
        assert_eq!(next(&[b("made", 1, "transcribing", "voice:own-1-0"), b("heard", 3, "transcribing", "a.mp3")], true), "made");
    }
}
