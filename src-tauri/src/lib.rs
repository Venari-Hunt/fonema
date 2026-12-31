// transcribing, setup and the rest of the PC's work are never called on the phone
#![cfg_attr(mobile, allow(dead_code))]

mod align;
mod aloud;
mod awake;
mod sync;
mod busy;
mod compress;
mod data;
mod details;
mod diary;
mod dictionary;
mod direct;
mod editions;
mod epub;
mod feed;
mod formats;
mod jobs;
mod joining;
mod library;
mod links;
mod log;
mod many;
mod mark_files;
mod marks;
mod notes;
mod parts;
mod reading;
#[cfg(target_os = "android")]
mod phone;
mod picture;
mod place;
mod said;
mod scrambled;
mod media;
mod more;
mod settings;
mod setup;
mod transcribe;
mod verses;
mod voices;
mod xhtml;
mod ytdlp;

use library::{Book, Chapter, Word};
use serde::Deserialize;
use settings::Settings;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};

pub struct Shared {
    pub config_dir: PathBuf,
    pub worker_script: PathBuf,
    pub settings: Mutex<Settings>,
    pub paused: AtomicBool,
    /// "Start anyway" while a game runs: ignore games until none is running.
    pub game_ok: AtomicBool,
    pub now: Mutex<jobs::Now>,
    pub book_lock: Mutex<()>,
    pub gpu: Mutex<Option<String>>,
    /// Re-time from audio: one stretch for the job loop to hear again (it owns the loaded worker).
    pub retime: Mutex<Option<jobs::RetimeAsk>>,
    /// A voice to try, for the same loop (it owns the voice engine too).
    pub sample: Mutex<Option<aloud::Sample>>,
}

impl Shared {
    pub fn books_dir(&self) -> PathBuf {
        PathBuf::from(&self.settings.lock().unwrap().books_dir)
    }
}

type S<'a> = State<'a, Arc<Shared>>;

/// For a bug report: raw bytes, so the picture is not turned into text on its way to the form.
#[tauri::command]
async fn window_picture(window: tauri::WebviewWindow) -> Result<tauri::ipc::Response, String> {
    picture::take(window).await.map(tauri::ipc::Response::new)
}

#[tauri::command]
fn get_settings(s: S) -> Settings {
    let own = s.settings.lock().unwrap().clone();
    if place::PHONE { settings::with_shared_labels(own) } else { own }
}

#[tauri::command]
fn set_settings(s: S, mut settings: Settings) -> Result<(), String> {
    let folder = std::fs::create_dir_all(&settings.books_dir);
    // the phone may not have been let into the folder yet, and its look is saved all the same
    if !place::PHONE {
        folder.map_err(|e| format!("Couldn’t use that folder: {e}"))?;
    }
    let mut cur = s.settings.lock().unwrap();
    // a screen may still hold the labels from when Fonema started: only set_labels changes them
    settings.labels = cur.labels.clone();
    settings::save(&s.config_dir, &settings)?;
    *cur = settings;
    Ok(())
}

/// The reader's labels for marks, on their own: they change while reading, when no screen holds fresh settings.
#[tauri::command]
fn set_labels(s: S, labels: serde_json::Value) -> Result<(), String> {
    let mut cur = s.settings.lock().unwrap();
    let next = Settings { labels, ..cur.clone() };
    settings::save(&s.config_dir, &next)?;
    settings::share_labels(&next);
    *cur = next;
    Ok(())
}

#[tauri::command]
fn list_books(s: S) -> Vec<Book> {
    library::list_books(&s.books_dir())
}

/// False when the folder with the books can't be reached (its drive is unplugged, say): an empty list then doesn't mean
/// there are no books.
#[tauri::command]
fn books_folder_there(s: S) -> bool {
    s.books_dir().is_dir()
}

#[tauri::command]
fn get_book(s: S, id: String) -> Result<Book, String> {
    library::load_book(&s.books_dir(), &id)
}

/// Settings › Storage: the book being made smaller now, and the space every book's smaller audio saved.
#[tauri::command]
fn compress_status(s: S) -> serde_json::Value {
    let saved: u64 = library::list_books(&s.books_dir()).iter().map(|b| b.audio_saved).sum();
    serde_json::json!({ "now": compress::NOW.lock().unwrap().clone(), "saved": saved })
}

#[tauri::command]
fn audio_path(s: S, id: String) -> Result<String, String> {
    let b = library::load_book(&s.books_dir(), &id)?;
    Ok(library::book_dir(&s.books_dir(), &id).join(b.audio).to_string_lossy().into_owned())
}

/// Where the phone's player writes the place it is at, and the time the first one has to be later than (place.rs).
#[tauri::command]
fn player_file(s: S, id: String) -> (String, u64) {
    let (file, after) = place::player_file(&library::book_dir(&s.books_dir(), &id));
    (file.to_string_lossy().into_owned(), after)
}

/// The newest place in a book when another device wrote it, or null.
#[tauri::command]
fn place_elsewhere(s: S, id: String) -> Option<place::Elsewhere> {
    let books = s.books_dir();
    place::elsewhere(&library::book_dir(&books, &id), library::load_book(&books, &id).ok()?.text_only)
}

#[tauri::command]
fn get_words(s: S, id: String, from: usize) -> Vec<Word> {
    let w = library::load_words(&s.books_dir(), &id).unwrap_or_default();
    w.into_iter().skip(from).collect()
}

/// Before an update installs (true): stop the queue at the next piece boundary and wait for it, up to 60 s; true when
/// it stopped in time. After a failed install (false): the queue goes on.
#[tauri::command]
async fn prepare_update(on: bool) -> Result<bool, String> {
    jobs::UPDATING.store(on, Ordering::SeqCst);
    log::line(if on { "update: installing" } else { "update: didn't install" });
    if !on {
        return Ok(true);
    }
    tauri::async_runtime::spawn_blocking(|| {
        let until = std::time::Instant::now() + std::time::Duration::from_secs(60);
        while !jobs::PARKED.load(Ordering::SeqCst) && std::time::Instant::now() < until {
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        jobs::PARKED.load(Ordering::SeqCst)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Where the reader was when an update closed the app (screen, book, place, playing), for the next start.
#[tauri::command]
fn save_restore(s: S, state: serde_json::Value) -> Result<(), String> {
    library::write_atomic(&s.config_dir.join("restore.json"), &state.to_string())
}

/// The saved place, once: the file is removed as it is read, so a normal start never jumps anywhere.
#[tauri::command]
fn take_restore(s: S) -> Option<serde_json::Value> {
    let f = s.config_dir.join("restore.json");
    let t = std::fs::read_to_string(&f).ok()?;
    let _ = std::fs::remove_file(&f);
    serde_json::from_str(&t).ok()
}

/// Seconds since the last keyboard or mouse input anywhere on the PC.
#[tauri::command]
fn idle_seconds() -> u64 {
    awake::idle_seconds()
}

/// The sleep timer's end: screen off, sleep or shut down the PC.
#[tauri::command]
fn power_action(kind: String) -> Result<(), String> {
    awake::power(&kind)
}

/// Fixes the sync of one stretch (sync.rs): applied now, kept across re-matches. Returns how many fixes the book has.
#[tauri::command]
fn sync_fix(app: AppHandle, s: S, id: String, fix: sync::Fix) -> Result<usize, String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &id);
    let n = {
        let _g = s.book_lock.lock().unwrap();
        let mut words = library::load_words(&books, &id)?;
        let heard: Vec<Word> = std::fs::read_to_string(dir.join("words.heard.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        let mut fix = fix;
        sync::apply(&mut words, &heard, &mut fix).ok_or("Nothing to fix there: no words in that stretch, or nothing was heard in it.")?;
        let mut fixes = sync::load(&dir)?;
        fixes.push(fix);
        sync::save(&dir, &fixes)?;
        library::save_words(&books, &id, &words)?;
        fixes.len()
    };
    let _ = tauri::Emitter::emit(&app, "words-reset", id.clone());
    Ok(n)
}

/// Re-time from audio: hears the stretch again with the loaded engine (about 2 s, plus 5 s if it has to load) and
/// moves its book words onto what was heard. Saved as a sync fix like the others. Returns how many fixes there are.
#[tauri::command]
async fn sync_retime(app: AppHandle, s: State<'_, Arc<Shared>>, id: String, t0: f64, t1: f64) -> Result<usize, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    let from = (t0 - 5.0).max(0.0);
    {
        let mut q = s.retime.lock().unwrap();
        if q.is_some() {
            return Err("Another stretch is being heard again. Try in a moment.".into());
        }
        *q = Some(jobs::RetimeAsk { id: id.clone(), from, len: t1 + 5.0 - from, reply: tx });
    }
    let heard = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(300)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| {
            s.retime.lock().unwrap().take();
            "The engine is busy with a long piece. Try again when it finishes.".to_string()
        })??;
    let books = s.books_dir();
    let dir = library::book_dir(&books, &id);
    let n = {
        let _g = s.book_lock.lock().unwrap();
        let mut words = library::load_words(&books, &id)?;
        let a = words.iter().position(|w| w.1 >= t0 - 0.005).ok_or("No words there.")?;
        let b = words.iter().rposition(|w| w.1 <= t1 + 0.005).ok_or("No words there.")?;
        if a > b {
            return Err("No words there.".into());
        }
        let times = sync::retime(&words[a..=b], &heard).ok_or("What the engine heard there doesn't match the book's words, so the timing was left as it was. Try Tap to sync.")?;
        let mut fix = sync::Fix { t0, t1, kind: sync::Kind::Retime { times }, at: 0, len: 0, before: vec![] };
        sync::apply(&mut words, &[], &mut fix).ok_or("Nothing to fix there.")?;
        let mut fixes = sync::load(&dir)?;
        fixes.push(fix);
        sync::save(&dir, &fixes)?;
        library::save_words(&books, &id, &words)?;
        fixes.len()
    };
    let _ = tauri::Emitter::emit(&app, "words-reset", id.clone());
    Ok(n)
}

/// Takes the last sync fix back out. Returns how many are left.
#[tauri::command]
fn sync_undo(app: AppHandle, s: S, id: String) -> Result<usize, String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &id);
    let n = {
        let _g = s.book_lock.lock().unwrap();
        let mut fixes = sync::load(&dir)?;
        let Some(last) = fixes.pop() else { return Ok(0) };
        let mut words = library::load_words(&books, &id)?;
        if !sync::undo(&mut words, &last, &library::load_book(&books, &id)?.voices) {
            return Err("The words changed since that fix, so it can't be taken back.".into());
        }
        library::save_words(&books, &id, &words)?;
        sync::save(&dir, &fixes)?;
        fixes.len()
    };
    let _ = tauri::Emitter::emit(&app, "words-reset", id.clone());
    Ok(n)
}

/// How many sync fixes the book has, and whether "Use what was heard" can work (a book text was matched).
#[tauri::command]
fn sync_info(s: S, id: String) -> (usize, bool) {
    let dir = library::book_dir(&s.books_dir(), &id);
    (sync::load(&dir).unwrap_or_default().len(), dir.join("words.heard.json").exists())
}

/// Keep screen on while the reader plays (the SCREEN key).
#[tauri::command]
fn keep_awake(on: bool) {
    awake::keep(on);
}

/// What the book text match knows about its words (align.rs, `known`), or null before a match.
#[tauri::command]
fn get_guessed(s: S, id: String) -> Option<serde_json::Value> {
    let file = library::book_dir(&s.books_dir(), &id).join("words.guessed.json");
    serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()
}

/// The EPUB's own pages for the reader's Book page (epub.rs), as saved, or null without an EPUB.
#[tauri::command]
async fn get_book_page(s: State<'_, Arc<Shared>>, id: String) -> Result<tauri::ipc::Response, String> {
    let file = library::book_dir(&s.books_dir(), &id).join(epub::FOLDER).join("doc.json");
    // the file is JSON already: it goes over as it is, and the page gets it parsed
    Ok(tauri::ipc::Response::new(std::fs::read_to_string(file).unwrap_or_else(|_| "null".into())))
}

#[tauri::command]
async fn probe_link(s: State<'_, Arc<Shared>>, url: String) -> Result<media::Found, String> {
    let cookies = s.settings.lock().unwrap().cookies_from.clone();
    tauri::async_runtime::spawn_blocking(move || links::probe(&url, &links::Opts { cookies, ..Default::default() }))
        .await
        .map_err(|e| e.to_string())?
}

/// Podcast shows with this name, from Apple's directory.
#[tauri::command]
async fn find_shows(name: String) -> Result<Vec<feed::Hit>, String> {
    tauri::async_runtime::spawn_blocking(move || feed::find_shows(&name)).await.map_err(|e| e.to_string())?
}

/// A show's picture as a data: address, or empty.
#[tauri::command]
async fn show_picture(url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || feed::thumb(&url)).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn setup_status(s: State<'_, Arc<Shared>>) -> Result<setup::Status, String> {
    let st = s.settings.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || setup::status(&st.python, &st.models_dir)).await.map_err(|e| e.to_string())
}

/// Gets every missing part; progress comes as "setup" events.
#[tauri::command]
async fn run_setup(app: AppHandle, s: State<'_, Arc<Shared>>) -> Result<setup::Status, String> {
    let st = s.settings.lock().unwrap().clone();
    let script = s.worker_script.clone();
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Emitter;
        let on = |step: setup::Step| {
            if step.state != "working" {
                log::line(&format!("setup: {} {} {}", step.part, step.state, step.note));
            }
            let _ = app.emit("setup", step);
        };
        setup::run(&st.python, &st.models_dir, &on, &|py, models| {
            transcribe::Worker::start(py, &script, models).map(|_| ())
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ytdlp_status() -> Result<ytdlp::Tool, String> {
    tauri::async_runtime::spawn_blocking(ytdlp::ytdlp_status).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_ytdlp() -> Result<ytdlp::Tool, String> {
    tauri::async_runtime::spawn_blocking(ytdlp::get_ytdlp).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn probe_file(path: String) -> Result<media::Found, String> {
    tauri::async_runtime::spawn_blocking(move || media::probe_file(&PathBuf::from(path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn gpu_name(s: State<'_, Arc<Shared>>) -> Result<String, String> {
    if let Some(g) = s.gpu.lock().unwrap().clone() {
        return Ok(g);
    }
    let g = tauri::async_runtime::spawn_blocking(media::gpu_name).await.map_err(|e| e.to_string())?;
    *s.gpu.lock().unwrap() = Some(g.clone());
    Ok(g)
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct NewBook {
    source: String,
    title: String,
    author: String,
    site: String,
    duration: f64,
    chapters: Vec<Chapter>,
    text_file: String,
    language: String,
    find_speakers: bool,
    wait_all: bool,
    /// a podcast episode's, from its feed
    #[serde(default)]
    ext: String,
    #[serde(default)]
    art: String,
    /// a book in many files: `source` is then its feed
    #[serde(default)]
    parts: Vec<parts::Part>,
    /// a book without audio this is the audio of (joining.rs): the title and the text are that one's
    #[serde(default)]
    joins: String,
}

/// Title, author and cover from a book file (an EPUB has them), read as soon as it is added; its chapters come once it
/// is matched to the transcript. The cover is saved beside the book as cover.<ext>.
struct TextMeta {
    title: String,
    author: String,
    cover: String,
}

impl TextMeta {
    fn apply(&self, b: &mut Book) {
        details::from_text(b, &self.title, &self.author, &self.cover);
    }
}

fn text_meta(dir: &std::path::Path, name: &str) -> TextMeta {
    let t = align::book_text(&dir.join(name)).unwrap_or_default();
    TextMeta { cover: reading::save_cover(dir, &t), title: t.title, author: t.author }
}

#[tauri::command]
fn add_book(app: AppHandle, s: S, book: NewBook) -> Result<Book, String> {
    add_to(&app, &s, book)
}

fn add_to(app: &AppHandle, s: &Shared, mut book: NewBook) -> Result<Book, String> {
    let books = s.books_dir();
    std::fs::create_dir_all(&books).map_err(|e| e.to_string())?;
    let _g = s.book_lock.lock().unwrap();
    if !book.joins.is_empty() {
        let t = library::load_book(&books, &book.joins)?;
        if t.text_only {
            if !joining::coming(&books, &t.id).is_empty() {
                return Err("This book’s audio is on its way. Add more once it is in.".into());
            }
            book.text_file = library::book_dir(&books, &t.id).join(&t.text_file).to_string_lossy().into_owned();
            (book.title, book.author) = (t.title, t.author);
        } else {
            // its next part (more.rs), heard the way the book was
            book.text_file.clear();
            (book.language, book.find_speakers, book.wait_all) = (t.language, t.find_speakers, true);
        }
    }
    let id = library::new_id(&books, &book.title);
    let dir = library::book_dir(&books, &id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut text_file = String::new();
    if !book.text_file.is_empty() {
        text_file = formats::bring(std::path::Path::new(&book.text_file), &dir).inspect_err(|_| {
            // made just now, for this book only
            let _ = std::fs::remove_dir_all(&dir);
        })?;
    }
    let (created_at, tone) = library::next_place(&books);
    let mut b = Book {
        id,
        title: book.title,
        author: book.author,
        site: book.site,
        source: book.source,
        ext: book.ext,
        art: book.art,
        parts: book.parts,
        text_file,
        joins: book.joins,
        duration: book.duration,
        chapters: book.chapters,
        language: book.language,
        find_speakers: book.find_speakers,
        wait_all: book.wait_all,
        created_at,
        tone,
        ..Default::default()
    };
    if !b.text_file.is_empty() && b.joins.is_empty() {
        text_meta(&dir, &b.text_file).apply(&mut b);
    }
    library::save_book(&books, &b)?;
    drop(_g);
    let from = if aloud::is_voice(&b) { "to be read aloud" } else if b.source.starts_with("http") { "added from a link" } else { "added from a file" };
    log::book(&b, from);
    let _ = tauri::Emitter::emit(app, "book", b.clone());
    Ok(b)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BookPatch {
    voices: Option<Vec<library::Voice>>,
    show_names: Option<String>,
    layout: Option<String>,
    first_opened: Option<bool>,
    start_at: Option<f64>,
    position: Option<f64>,
    read_at: Option<f64>,
    rate: Option<f64>,
    /// the page these times are from shows a book without audio: they are on its made-up clock
    text_clock: Option<bool>,
    /// one mark to add or change, and the id of one to remove
    mark: Option<marks::Mark>,
    unmark: Option<String>,
    /// the collection to keep it in; empty takes it out
    collection: Option<String>,
    tags: Option<Vec<String>>,
    /// finished or not, the stars, the heart and the diary
    #[serde(flatten)]
    said: said::Said,
    opened: Option<bool>,
    retry: Option<bool>,
}

impl BookPatch {
    /// The audio came in after the page was drawn: its times say nothing now, and joining.rs moved the place already.
    fn stale(&self, b: &Book) -> bool {
        self.text_clock.is_some_and(|t| t != b.text_only)
    }

    /// Puts the patch's mark in the book, or takes one out, and says which it was.
    fn change_marks(&self, b: &mut Book) -> Result<String, String> {
        if let Some(id) = &self.unmark {
            mark_files::remove(b, id);
            return Ok(id.clone());
        }
        let m = self.mark.clone().filter(|_| !self.stale(b)).ok_or("This mark couldn't be saved.")?;
        let id = m.id.clone();
        mark_files::put(b, m).map(|_| id)
    }

    /// Only what every device may say, each in files of its own: where the reader is, how fast, the marks, and what is said of the book.
    fn for_any_device(&self) -> bool {
        self.voices.is_none()
            && self.show_names.is_none()
            && self.layout.is_none()
            && self.first_opened.is_none()
            && self.start_at.is_none()
            && self.collection.is_none()
            && self.tags.is_none()
            && self.retry.is_none()
    }
}

#[tauri::command]
fn update_book(app: AppHandle, s: S, id: String, patch: BookPatch) -> Result<Book, String> {
    let (opened, retry) = (patch.opened == Some(true), patch.retry == Some(true));
    {
        let _g = s.book_lock.lock().unwrap();
        let books = s.books_dir();
        let dir = library::book_dir(&books, &id);
        if place::PHONE && !patch.for_any_device() {
            return Err("This can be changed on the PC only.".into());
        }
        if dir.join("book.json").exists() {
            let b = library::load_book(&books, &id)?;
            // before and after the place moves: it may leave the end now, or get there
            if place::PHONE {
                let _ = said::keep_end(&books, &b);
            }
            let (position, read_at) = match patch.stale(&b) {
                // written as a place too: the old one, at the end, would finish the book again
                _ if patch.said.read_again == Some(true) => (Some(0.0), Some(0.0)),
                true => (None, None),
                false => (patch.position, patch.read_at),
            };
            place::note(&dir, b.text_only, position, read_at, patch.rate, opened)?;
        }
        if place::PHONE {
            let mut b = library::load_book(&books, &id)?;
            let _ = said::keep_end(&books, &b);
            said::note(&books, &mut b, patch.said.clone())?;
            if patch.mark.is_some() || patch.unmark.is_some() {
                let of = patch.change_marks(&mut b)?;
                mark_files::note(&books, &b, &of)?;
            }
            let _ = tauri::Emitter::emit(&app, "book", b.clone());
            return Ok(b);
        }
    }
    let mut unsaved = Ok(());
    let b = jobs::update_book(&app, &s, &id, |b| {
        let stale = patch.stale(b);
        if patch.mark.is_some() || patch.unmark.is_some() {
            unsaved = patch.change_marks(b).map(|_| ());
        }
        // names and colors only: merges and times are the app’s, and a stale page must not undo a join made meanwhile
        if let Some(v) = patch.voices {
            for (cur, new) in b.voices.iter_mut().zip(v) {
                cur.name = new.name;
                cur.color = new.color;
            }
        }
        if let Some(v) = patch.show_names {
            b.show_names = v;
        }
        if let Some(v) = patch.layout {
            b.layout = v;
        }
        if let Some(v) = patch.first_opened {
            b.first_opened = v;
        }
        if let Some(v) = patch.start_at {
            b.start_at = v;
        }
        if let Some(v) = patch.position.filter(|_| !stale) {
            b.position = v;
        }
        if let Some(v) = patch.read_at.filter(|_| !stale) {
            b.read_at = v;
        }
        if let Some(v) = patch.collection {
            b.collection = v.trim().chars().take(60).collect();
        }
        if let Some(v) = patch.tags {
            b.tags = library::tidy_tags(v);
        }
        said::say(b, patch.said);
        b.settle_finished(library::now());
        if patch.opened == Some(true) {
            b.opened_at = library::now();
        }
        if patch.retry == Some(true) && b.status == "failed" {
            b.error.clear();
            b.status = if b.audio.is_empty() { "downloading".into() } else { "transcribing".into() };
        }
    })?;
    unsaved?;
    if opened || retry {
        log::book(&b, if opened { "opened" } else { "try again" });
    }
    Ok(b)
}

/// Voices of a book that sound alike (likely one reader split in two): [smaller, larger, likeness 0-1], merged ones and
/// ones the owner called different left out. The bar drops to what the owner taught by merging.
#[tauri::command]
fn alike_voices(s: S, id: String) -> Result<Vec<(usize, usize, f32)>, String> {
    let books = s.books_dir();
    let b = library::load_book(&books, &id)?;
    let dir = library::book_dir(&books, &id);
    let prints = jobs::load_prints(&dir);
    Ok(voices::alike(&prints, &b.voices, &voices::load(&dir)?, transcribe::ALIKE))
}

/// Moves every word of voice `from` to voice `into` (a narrator split in two by mistake), then joins the voices the merge
/// taught the app to treat as the same reader.
#[tauri::command]
fn merge_voices(app: AppHandle, s: S, id: String, from: usize, into: usize) -> Result<Book, String> {
    let b = library::load_book(&s.books_dir(), &id)?;
    let into = voices::root(&b.voices, into);
    if from == into || voices::root(&b.voices, from) == into {
        return Err("Pick two different voices.".into());
    }
    jobs::merge(&app, &s, &id, from, into, false)?;
    jobs::learned_joins(&app, &s, &id)
}

/// Takes a merged voice back out, with its words, and remembers that the two are different people.
#[tauri::command]
fn split_voice(app: AppHandle, s: S, id: String, v: usize) -> Result<Book, String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &id);
    let words = {
        let _g = s.book_lock.lock().unwrap();
        let b = library::load_book(&books, &id)?;
        if b.voices.get(v).and_then(|x| x.merged_into).is_none() {
            return Err("This voice isn’t merged.".into());
        }
        voices::split_files(&books, &id, &b.voices, &jobs::load_prints(&dir), v)?
    };
    let b = jobs::update_book(&app, &s, &id, |b| {
        if let Some(x) = b.voices.get_mut(v) {
            x.merged_into = None;
        }
        jobs::recount(b, &words);
    })?;
    let _ = tauri::Emitter::emit(&app, "words-reset", id.clone());
    Ok(b)
}

/// The owner says two voices that sound alike are different people: never offered or joined again.
#[tauri::command]
fn not_alike(s: S, id: String, a: usize, b: usize) -> Result<(), String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &id);
    let _g = s.book_lock.lock().unwrap();
    let book = library::load_book(&books, &id)?;
    let like = voices::likeness(&jobs::load_prints(&dir), &book.voices, a, b);
    let mut h = voices::load(&dir)?;
    h.different.push(voices::Different { a, b, like });
    voices::save(&dir, &h)
}

/// Adds or swaps a book's text (EPUB, TXT); matched now if the transcript is done, else when it ends.
#[tauri::command]
fn set_book_text(app: AppHandle, s: S, id: String, path: String) -> Result<Book, String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &id);
    let name = formats::bring(std::path::Path::new(&path), &dir)?;
    let meta = text_meta(&dir, &name);
    let b = jobs::update_book(&app, &s, &id, |b| {
        b.text_file = name;
        b.text_share = 0.0;
        b.text_note = String::new();
        meta.apply(b);
    })?;
    if b.status == "ready" {
        let shared = s.inner().clone();
        std::thread::spawn(move || jobs::match_book_text(&app, &shared, &id));
    }
    Ok(b)
}

/// Sends a book to the Recycle Bin. It leaves the list at once; when one of its files is
/// busy (the queue is on it), the folder goes a little later, or at the next start.
#[tauri::command]
fn remove_book(app: AppHandle, s: S, id: String) -> Result<(), String> {
    let books = s.books_dir();
    let mut ids = vec![id.clone()];
    // a part that failed held back the ones after it (more.rs)
    let into = library::load_book(&books, &id).ok().filter(more::is_part).map(|b| b.joins);
    {
        let _g = s.book_lock.lock().unwrap();
        // audio on its way into it goes along
        ids.extend(joining::coming(&books, &id));
        for id in &ids {
            library::mark_removed(&books, id)?;
        }
    }
    log::book(&Book { id, ..Default::default() }, "removed");
    for id in &ids {
        let _ = tauri::Emitter::emit(&app, "book-removed", id.clone());
    }
    data::recycle_later(books, ids);
    if let Some(into) = into {
        let shared = s.inner().clone();
        std::thread::spawn(move || more::go_on(&app, &shared, &into));
    }
    Ok(())
}

#[tauri::command]
fn now(s: S) -> jobs::Now {
    s.now.lock().unwrap().clone()
}

#[tauri::command]
fn set_paused(s: S, paused: bool) {
    s.paused.store(paused, Ordering::SeqCst);
}

#[tauri::command]
fn start_despite_game(s: S) {
    s.game_ok.store(true, Ordering::SeqCst);
}

#[cfg(desktop)]
/// What the window remembers: never full screen (a start in full screen would surprise), never its visibility.
fn window_flags() -> tauri_plugin_window_state::StateFlags {
    use tauri_plugin_window_state::StateFlags;
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

/// What changes a book or its files. The phone reads the same folder through Syncthing, so doing any of it there would undo or
/// delete things on the PC; its screens don't offer them, and this makes sure.
const PC_ONLY: &[&str] = &[
    "add_book", "add_text_book", "keep_apart", "edit_details", "remove_book", "delete_all_data", "set_book_text", "set_edition", "drop_edition", "set_labels", "merge_voices",
    "split_voice", "not_alike", "sync_fix", "sync_retime", "sync_undo", "run_setup", "get_ytdlp", "power_action", "add_voice", "add_recording",
    "rename_voice", "remove_voice", "get_voices", "read_aloud", "look_at_sound", "hear_part", "try_voice", "tune_voice",
];

fn commands(invoke: tauri::ipc::Invoke) -> bool {
    let all: fn(tauri::ipc::Invoke) -> bool = tauri::generate_handler![
        get_settings,
        set_settings,
        set_labels,
        data::default_settings,
        data::data_info,
        data::open_books_folder,
        data::save_text,
        data::import_settings,
        data::delete_all_data,
        log::recent_log,
        window_picture,
        log::open_logs_folder,
        log::log_screen_error,
        log::windows_version,
        log::open_link,
        aloud::voice_list,
        aloud::add_voice,
        aloud::look_at_sound,
        aloud::stop_looking,
        aloud::hear_part,
        aloud::try_voice,
        aloud::tune_voice,
        aloud::engine_folder,
        aloud::add_recording,
        aloud::rename_voice,
        aloud::remove_voice,
        aloud::get_voices,
        aloud::aloud_status,
        aloud::read_aloud,
        dictionary::dictionaries,
        dictionary::get_dictionary,
        dictionary::drop_dictionary,
        dictionary::look_up,
        editions::set_edition,
        editions::drop_edition,
        editions::get_edition,
        editions::get_edition_pairs,
        editions::save_edition_pairs,
        list_books,
        books_folder_there,
        get_book,
        audio_path,
        player_file,
        place_elsewhere,
        compress_status,
        get_words,
        get_guessed,
        get_book_page,
        keep_awake,
        idle_seconds,
        power_action,
        sync_fix, sync_retime,
        sync_undo,
        sync_info,
        prepare_update,
        save_restore,
        take_restore,
        probe_link,
        find_shows,
        show_picture,
        probe_file,
        ytdlp_status,
        get_ytdlp,
        setup_status,
        run_setup,
        gpu_name,
        add_book,
        reading::probe_text,
        many::look_into,
        reading::add_text_book,
        details::edit_details,
        joining::keep_apart,
        update_book,
        merge_voices,
        split_voice,
        not_alike,
        alike_voices,
        remove_book,
        set_book_text,
        now,
        set_paused,
        start_despite_game
    ];
    all(invoke)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(phone::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // remembers size, place and maximized on close; restored below only when Settings › Window says so
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_flags())
                .skip_initial_state("main")
                .build(),
        );
    builder
        .setup(|app| {
            // FONEMA_HOME: one empty folder for everything, to check Fonema as on a new PC (docs/setup.md)
            let home = std::env::var_os("FONEMA_HOME").map(PathBuf::from);
            let config_dir = match &home { Some(h) => h.join("config"), None => app.path().app_config_dir()? };
            setup::init(match &home { Some(h) => h.clone(), None => app.path().app_local_data_dir()? });
            place::init(&config_dir);
            log::catch_panics();
            log::line(&format!("start {}", app.package_info().version));
            let dev_script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("worker").join("worker.py");
            let worker_script = app
                .path()
                .resolve("worker/worker.py", tauri::path::BaseDirectory::Resource)
                .ok()
                .filter(|p| p.exists())
                .unwrap_or(dev_script);
            let settings = settings::load(&config_dir);
            // none here says nothing: they may have been made on another PC with this folder
            if !place::PHONE && !settings.labels.is_null() {
                settings::share_labels(&settings);
            }
            #[cfg(desktop)]
            if settings.remember_window {
                if let Some(w) = app.get_webview_window("main") {
                    use tauri_plugin_window_state::WindowExt;
                    let _ = w.restore_state(window_flags());
                }
            }
            let _ = std::fs::create_dir_all(&settings.books_dir);
            let shared = Arc::new(Shared {
                config_dir,
                worker_script,
                settings: Mutex::new(settings),
                paused: AtomicBool::new(false),
                game_ok: AtomicBool::new(false),
                now: Mutex::new(jobs::Now { phase: "idle".into(), ..Default::default() }),
                book_lock: Mutex::new(()),
                gpu: Mutex::new(None),
                retime: Mutex::new(None),
                sample: Mutex::new(None),
            });
            app.manage(shared.clone());
            // the phone only plays and reads: the PC does all the work on a book
            if place::PHONE {
                return Ok(());
            }
            let (books, cleaning) = (shared.books_dir(), shared.clone());
            std::thread::spawn(move || {
                for id in library::removed_books(&books) {
                    let _ = library::recycle_book(&books, &id);
                }
                // not while a part's sound is in its book's folder and the book doesn't name it yet (more.rs)
                let _g = cleaning.book_lock.lock().unwrap();
                compress::clean_leftovers(&books);
            });
            let handle = app.handle().clone();
            let (h2, s2) = (app.handle().clone(), shared.clone());
            std::thread::spawn(move || compress::run(h2, s2));
            std::thread::spawn(move || jobs::run(handle, shared));
            Ok(())
        })
        .invoke_handler(move |invoke| {
            if place::PHONE && PC_ONLY.contains(&invoke.message.command()) {
                invoke.resolver.reject("This can be changed on the PC only.");
                return true;
            }
            commands(invoke)
        })
        .run(tauri::generate_context!())
        .expect("error while running Fonema");
}
