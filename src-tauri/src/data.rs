//! Settings › Privacy: where the owner's data is, settings to and from a file, and deleting all of it.

use crate::settings::{self, Settings};
use crate::{library, setup, Shared};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

/// A settings file is a few KB; anything bigger is some other file picked by mistake.
const MAX_IMPORT: u64 = 1_000_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    books: usize,
    book_bytes: u64,
    books_dir: String,
    settings_dir: String,
    engine_dir: String,
}

#[tauri::command]
pub fn default_settings() -> Settings {
    Settings::default()
}

#[tauri::command]
pub async fn data_info(s: State<'_, Arc<Shared>>) -> Result<Info, String> {
    let s = s.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = s.books_dir();
        let books = library::list_books(&dir);
        Info {
            books: books.len(),
            book_bytes: books.iter().map(|b| setup::size(&library::book_dir(&dir, &b.id))).sum(),
            books_dir: dir.to_string_lossy().into_owned(),
            settings_dir: s.config_dir.to_string_lossy().into_owned(),
            engine_dir: setup::root().to_string_lossy().into_owned(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Opens the books folder in Explorer, making it first: on a new PC no book has made it yet.
#[tauri::command]
pub fn open_books_folder(s: State<'_, Arc<Shared>>) -> Result<(), String> {
    let dir = s.books_dir();
    std::fs::create_dir_all(&dir).map_err(|_| "Couldn’t open the books folder. Check it in Settings › Sync.".to_string())?;
    std::process::Command::new("explorer").arg(&dir).spawn().map(|_| ()).map_err(|_| "Couldn’t open Explorer.".to_string())
}

/// Writes a file the owner picked a place for: its content is made by the UI (the settings file, a book's marks).
#[tauri::command]
pub fn save_text(path: PathBuf, text: String) -> Result<(), String> {
    std::fs::write(&path, text).map_err(|_| "Couldn’t save the file there. Pick another folder.".to_string())
}

#[tauri::command]
pub fn import_settings(path: PathBuf) -> Result<String, String> {
    let len = std::fs::metadata(&path).map_err(|_| "Couldn’t open that file.".to_string())?.len();
    if len > MAX_IMPORT {
        return Err("This isn’t a Fonema settings file.".into());
    }
    let bytes = std::fs::read(&path).map_err(|_| "Couldn’t open that file.".to_string())?;
    String::from_utf8(bytes).map_err(|_| "This isn’t a Fonema settings file.".into())
}

/// Sends removed books to the Recycle Bin, trying again for 10 min while a file is busy (the queue or FFmpeg is on it);
/// what is left goes at the next start.
pub fn recycle_later(books: PathBuf, mut ids: Vec<String>) {
    std::thread::spawn(move || {
        for _ in 0..120 {
            ids.retain(|id| library::recycle_book(&books, id).is_err());
            if ids.is_empty() {
                return;
            }
            std::thread::sleep(Duration::from_secs(5));
        }
    });
}

/// Every book and every setting to the Recycle Bin; a failure to start leaves both as they were.
/// The engine, the voice models and the folder choices stay (Settings::cleared).
#[tauri::command]
pub async fn delete_all_data(app: AppHandle, s: State<'_, Arc<Shared>>) -> Result<Settings, String> {
    let s = s.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let books = s.books_dir();
        let ids: Vec<String> = {
            let _g = s.book_lock.lock().unwrap();
            let ids: Vec<String> = library::list_books(&books).into_iter().map(|b| b.id).collect();
            let undo = || ids.iter().for_each(|id| library::unmark_removed(&books, id));
            if ids.iter().any(|id| library::mark_removed(&books, id).is_err()) {
                undo();
                return Err("Couldn’t write to the books folder, so nothing was deleted.".to_string());
            }
            if library::recycle(&settings::path(&s.config_dir)).is_err() {
                undo();
                return Err("Windows couldn’t move your settings to the Recycle Bin, so nothing was deleted. Try again.".to_string());
            }
            ids
        };
        let fresh = s.settings.lock().unwrap().cleared();
        *s.settings.lock().unwrap() = fresh.clone();
        crate::settings::share_labels(&fresh);
        let _ = std::fs::remove_file(s.config_dir.join("restore.json"));
        // the recordings are the owner's own voice, or someone's they know
        let _ = library::recycle(&crate::aloud::folder());
        if let Some(logs) = crate::log::dir() {
            let _ = library::recycle(&logs);
        }
        for id in &ids {
            let _ = app.emit("book-removed", id.clone());
        }
        recycle_later(books, ids);
        settings::save(&s.config_dir, &fresh)?;
        Ok(fresh)
    })
    .await
    .map_err(|e| e.to_string())?
}
