mod align;
mod busy;
mod jobs;
mod library;
mod media;
mod settings;
mod transcribe;
mod update;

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
}

impl Shared {
    pub fn books_dir(&self) -> PathBuf {
        PathBuf::from(&self.settings.lock().unwrap().books_dir)
    }
}

type S<'a> = State<'a, Arc<Shared>>;

#[tauri::command]
fn get_settings(s: S) -> Settings {
    s.settings.lock().unwrap().clone()
}

#[tauri::command]
fn set_settings(s: S, settings: Settings) -> Result<(), String> {
    std::fs::create_dir_all(&settings.books_dir).map_err(|e| format!("Couldn’t use that folder: {e}"))?;
    settings::save(&s.config_dir, &settings)?;
    *s.settings.lock().unwrap() = settings;
    Ok(())
}

#[tauri::command]
fn list_books(s: S) -> Vec<Book> {
    library::list_books(&s.books_dir())
}

#[tauri::command]
fn get_book(s: S, id: String) -> Result<Book, String> {
    library::load_book(&s.books_dir(), &id)
}

#[tauri::command]
fn audio_path(s: S, id: String) -> Result<String, String> {
    let b = library::load_book(&s.books_dir(), &id)?;
    Ok(library::book_dir(&s.books_dir(), &id).join(b.audio).to_string_lossy().into_owned())
}

#[tauri::command]
fn get_words(s: S, id: String, from: usize) -> Vec<Word> {
    let w = library::load_words(&s.books_dir(), &id);
    w.into_iter().skip(from).collect()
}

#[tauri::command]
async fn probe_link(s: State<'_, Arc<Shared>>, url: String) -> Result<media::Found, String> {
    let cookies = s.settings.lock().unwrap().cookies_from.clone();
    tauri::async_runtime::spawn_blocking(move || media::probe_link(&url, &cookies))
        .await
        .map_err(|e| e.to_string())?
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

#[derive(Deserialize)]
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
        if !self.title.is_empty() {
            b.title = self.title.clone();
        }
        if !self.author.is_empty() {
            b.author = self.author.clone();
        }
        if !self.cover.is_empty() {
            b.cover = self.cover.clone();
        }
    }
}

fn text_meta(dir: &std::path::Path, name: &str) -> TextMeta {
    let t = align::book_text(&dir.join(name)).unwrap_or_default();
    let cover = match &t.cover {
        Some((bytes, ext)) => {
            let f = format!("cover.{ext}");
            std::fs::write(dir.join(&f), bytes).map(|_| f).unwrap_or_default()
        }
        None => String::new(),
    };
    TextMeta { title: t.title, author: t.author, cover }
}

#[tauri::command]
fn add_book(app: AppHandle, s: S, book: NewBook) -> Result<Book, String> {
    let books = s.books_dir();
    std::fs::create_dir_all(&books).map_err(|e| e.to_string())?;
    let _g = s.book_lock.lock().unwrap();
    let id = library::new_id(&books, &book.title);
    let dir = library::book_dir(&books, &id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut text_file = String::new();
    if !book.text_file.is_empty() {
        let src = PathBuf::from(&book.text_file);
        let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_else(|| "txt".into());
        text_file = format!("book.{ext}");
        std::fs::copy(&src, dir.join(&text_file)).map_err(|e| format!("Couldn’t copy the book text: {e}"))?;
    }
    let n = library::list_books(&books).len();
    let mut b = Book {
        id,
        title: book.title,
        author: book.author,
        site: book.site,
        source: book.source,
        text_file,
        duration: book.duration,
        chapters: book.chapters,
        language: book.language,
        find_speakers: book.find_speakers,
        wait_all: book.wait_all,
        created_at: library::now(),
        tone: library::tone_for(n),
        ..Default::default()
    };
    if !b.text_file.is_empty() {
        text_meta(&dir, &b.text_file).apply(&mut b);
    }
    library::save_book(&books, &b)?;
    drop(_g);
    let _ = tauri::Emitter::emit(&app, "book", b.clone());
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
    bookmarks: Option<Vec<library::Bookmark>>,
    opened: Option<bool>,
    retry: Option<bool>,
}

#[tauri::command]
fn update_book(app: AppHandle, s: S, id: String, patch: BookPatch) -> Result<Book, String> {
    jobs::update_book(&app, &s, &id, |b| {
        if let Some(v) = patch.voices {
            b.voices = v;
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
        if let Some(v) = patch.position {
            b.position = v;
        }
        if let Some(v) = patch.bookmarks {
            b.bookmarks = v;
        }
        if patch.opened == Some(true) {
            b.opened_at = library::now();
        }
        if patch.retry == Some(true) && b.status == "failed" {
            b.error.clear();
            b.status = if b.audio.is_empty() { "downloading".into() } else { "transcribing".into() };
        }
    })
}

/// Voices of a book that sound alike (likely one reader split in two): [smaller, larger, likeness 0-1], merged ones left out.
#[tauri::command]
fn alike_voices(s: S, id: String) -> Result<Vec<(usize, usize, f32)>, String> {
    let books = s.books_dir();
    let b = library::load_book(&books, &id)?;
    let prints = jobs::load_prints(&library::book_dir(&books, &id));
    let live = |i: usize| b.voices.get(i).is_some_and(|v| v.merged_into.is_none() && v.secs > 0.0);
    Ok(transcribe::alike_voices(&prints).into_iter().filter(|&(a, c, _)| live(a) && live(c)).collect())
}

/// Moves every word of voice `from` to voice `into` (a narrator split in two by mistake).
#[tauri::command]
fn merge_voices(app: AppHandle, s: S, id: String, from: usize, into: usize) -> Result<Book, String> {
    if from == into {
        return Err("Pick two different voices.".into());
    }
    let books = s.books_dir();
    let mut words = library::load_words(&books, &id);
    let _g = s.book_lock.lock().unwrap();
    for w in words.iter_mut().filter(|w| w.3 == from) {
        w.3 = into;
    }
    library::save_words(&books, &id, &words)?;
    // the transcript kept beside matched book text follows the merge too
    let heard_file = library::book_dir(&books, &id).join("words.heard.json");
    if let Ok(t) = std::fs::read_to_string(&heard_file) {
        let mut heard: Vec<Word> = serde_json::from_str(&t).unwrap_or_default();
        for w in heard.iter_mut().filter(|w| w.3 == from) {
            w.3 = into;
        }
        let json = serde_json::to_string(&heard).map_err(|e| e.to_string())?;
        library::write_atomic(&heard_file, &json)?;
    }
    drop(_g);
    let secs: f64 = words.iter().filter(|w| w.3 == into).map(|w| w.2 - w.1).sum();
    let b = jobs::update_book(&app, &s, &id, |b| {
        if let Some(v) = b.voices.get_mut(from) {
            v.merged_into = Some(into);
            v.secs = 0.0;
        }
        if let Some(v) = b.voices.get_mut(into) {
            v.secs = secs;
        }
    })?;
    let _ = tauri::Emitter::emit(&app, "words-reset", id.clone());
    Ok(b)
}

/// Adds or swaps a book's text (EPUB, TXT); matched now if the transcript is done, else when it ends.
#[tauri::command]
fn set_book_text(app: AppHandle, s: S, id: String, path: String) -> Result<Book, String> {
    let books = s.books_dir();
    let dir = library::book_dir(&books, &id);
    let src = PathBuf::from(&path);
    let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_else(|| "txt".into());
    let name = format!("book.{ext}");
    // the same file picked again (to match it again) is not copied onto itself
    let same = std::fs::canonicalize(&src).ok() == std::fs::canonicalize(dir.join(&name)).ok();
    if !same {
        std::fs::copy(&src, dir.join(&name)).map_err(|e| format!("Couldn’t copy the book text: {e}"))?;
    }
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
    {
        let _g = s.book_lock.lock().unwrap();
        let mut b = library::load_book(&books, &id)?;
        b.status = "removed".into();
        library::save_book(&books, &b)?;
    }
    let _ = tauri::Emitter::emit(&app, "book-removed", id.clone());
    let dir = library::book_dir(&books, &id);
    std::thread::spawn(move || {
        for _ in 0..120 {
            if library::recycle(&dir).is_ok() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_secs(5));
        }
    });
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let dev_script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("worker").join("worker.py");
            let worker_script = app
                .path()
                .resolve("worker/worker.py", tauri::path::BaseDirectory::Resource)
                .ok()
                .filter(|p| p.exists())
                .unwrap_or(dev_script);
            let settings = settings::load(&config_dir);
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
            });
            app.manage(shared.clone());
            let books = shared.books_dir();
            std::thread::spawn(move || {
                for id in library::removed_books(&books) {
                    let _ = library::recycle(&library::book_dir(&books, &id));
                }
            });
            let handle = app.handle().clone();
            std::thread::spawn(move || jobs::run(handle, shared));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            set_settings,
            list_books,
            get_book,
            audio_path,
            get_words,
            probe_link,
            probe_file,
            gpu_name,
            add_book,
            update_book,
            merge_voices,
            alike_voices,
            remove_book,
            set_book_text,
            now,
            set_paused,
            start_despite_game,
            update::update_info,
            update::check_update,
            update::install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fonema");
}
