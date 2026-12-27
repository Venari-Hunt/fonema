//! Many files at once: looks into each file, and each folder, before anything is added. What belongs together is sorted by
//! the window (src/add/domain/many.ts); this only says what each file is and what it calls itself.
use crate::{formats, media, reading};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

/// The kinds in src/shared/files.ts.
const AUDIO: [&str; 11] = ["mp3", "m4a", "m4b", "aac", "wav", "flac", "ogg", "opus", "webm", "mp4", "mkv"];
const PICTURES: [&str; 8] = ["jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff"];
/// What Windows and macOS leave in folders: no one put them there, so no one is told about them.
const LITTER: [&str; 3] = ["desktop.ini", "thumbs.db", ".ds_store"];
/// More than this is a whole disk dropped by mistake.
const MOST: usize = 2000;
const DEEP: usize = 8;
/// Files looked into at a time; each one is a short program or a book unpacked in memory.
const AT_ONCE: usize = 4;

#[derive(Serialize, Default, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SeenFile {
    path: String,
    name: String,
    ext: String,
    kind: &'static str,
    title: String,
    author: String,
    album: String,
    track: u32,
    disc: u32,
    duration: f64,
    words: usize,
}

#[derive(Serialize, Default, Debug, Clone, PartialEq)]
pub struct LeftOut {
    name: String,
    why: &'static str,
    text: String,
}

#[derive(Serialize, Default, Debug)]
pub struct Looked {
    files: Vec<SeenFile>,
    left: Vec<LeftOut>,
}

/// Counts the looks: only the newest goes on.
static NEWEST: AtomicUsize = AtomicUsize::new(0);

/// How far it is goes out as `looking` events. A new look ends the one before, so an empty one only does that (the window was closed).
#[tauri::command]
pub async fn look_into(app: AppHandle, paths: Vec<String>) -> Result<Looked, String> {
    let mine = NEWEST.fetch_add(1, Ordering::SeqCst) + 1;
    let paths: Vec<_> = paths.iter().map(PathBuf::from).collect();
    let step = move |done: usize, of: usize| {
        let on = NEWEST.load(Ordering::SeqCst) == mine;
        if on {
            let _ = app.emit("looking", (done, of));
        }
        on
    };
    tauri::async_runtime::spawn_blocking(move || look(&paths, &step)).await.map_err(|e| e.to_string())?
}

fn name_of(path: &Path) -> String {
    path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned()
}

fn too_many() -> String {
    format!("These are more than {MOST} files. Pick fewer, or a folder with only your books.")
}

/// Every file in what was picked, each once. A link to another folder is not followed: it can lead back to where it is.
fn walk(path: &Path, deep: usize, seen: &mut HashSet<PathBuf>, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let Ok(meta) = fs::symlink_metadata(path) else {
        // it went away since: looking into it says so
        out.push(path.to_path_buf());
        return Ok(());
    };
    if meta.is_dir() {
        if deep == DEEP {
            return Ok(());
        }
        let mut all: Vec<PathBuf> = fs::read_dir(path).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        all.sort();
        return all.iter().try_for_each(|p| walk(p, deep + 1, seen, out));
    }
    let is_file = meta.is_file() || (deep == 0 && path.is_file());
    if is_file && !LITTER.contains(&name_of(path).to_lowercase().as_str()) && seen.insert(path.to_path_buf()) {
        out.push(path.to_path_buf());
    }
    if out.len() > MOST {
        return Err(too_many());
    }
    Ok(())
}

/// `step` hears how many files are done, of how many, and says whether to go on.
fn look(paths: &[PathBuf], step: &(dyn Fn(usize, usize) -> bool + Sync)) -> Result<Looked, String> {
    let (mut all, mut seen) = (vec![], HashSet::new());
    paths.iter().try_for_each(|p| walk(p, 0, &mut seen, &mut all))?;
    if all.is_empty() {
        return Ok(Looked::default());
    }
    let (next, found) = (AtomicUsize::new(0), Mutex::new(vec![]));
    step(0, all.len());
    std::thread::scope(|s| {
        for _ in 0..AT_ONCE.min(all.len()) {
            s.spawn(|| {
                while let Some(path) = all.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let one = into(path);
                    let mut found = found.lock().unwrap();
                    found.push((path, one));
                    if !step(found.len(), all.len()) {
                        break;
                    }
                }
            });
        }
    });
    let mut found = found.into_inner().unwrap();
    // some are not looked into: never to be taken for all there is
    if found.len() < all.len() {
        return Err("The look into the files was stopped. Try again.".into());
    }
    found.sort_by(|a, b| a.0.cmp(b.0));
    let mut l = Looked::default();
    for (_, one) in found {
        match one {
            Ok(f) => l.files.push(f),
            Err(x) => l.left.push(x),
        }
    }
    Ok(l)
}

/// "3" of "3/12".
fn number(tag: &str) -> u32 {
    tag.split('/').next().and_then(|n| n.trim().parse().ok()).unwrap_or(0)
}

fn into(path: &Path) -> Result<SeenFile, LeftOut> {
    let name = name_of(path);
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let left = |why, text| LeftOut { name: name.clone(), why, text };
    let f = SeenFile { path: path.to_string_lossy().into_owned(), name: name.clone(), ext: ext.clone(), ..Default::default() };
    if AUDIO.contains(&ext.as_str()) {
        let p = media::probe(path).map_err(|e| left("error", e))?;
        if p.channels() == 0 {
            return Err(left("error", "This file has no audio Fonema can read.".into()));
        }
        let found = media::found_in(&p, path);
        return Ok(SeenFile { kind: "audio", title: p.tag("title"), author: found.author, album: p.tag("album"), track: number(&p.tag("track")), disc: number(&p.tag("disc")), duration: found.duration, ..f });
    }
    if formats::known(&ext) || ["epub", "pdf", "txt"].contains(&ext.as_str()) {
        let text = reading::text_of(path).map_err(|e| left("error", e))?;
        // its own title only: a file's name is weighed apart
        return Ok(SeenFile { kind: "text", title: text.title.trim().chars().take(200).collect(), author: text.author.trim().chars().take(200).collect(), words: text.words.len(), ..f });
    }
    Err(left(if PICTURES.contains(&ext.as_str()) { "picture" } else { "kind" }, String::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Folder {
            let d = std::env::temp_dir().join(format!("fonema-many-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&d);
            fs::create_dir_all(&d).unwrap();
            Folder(d)
        }
        fn file(&self, name: &str, text: &str) -> PathBuf {
            let p = self.0.join(name);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, text).unwrap();
            p
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn says_what_each_file_is_and_leaves_none_out_in_silence() {
        let d = Folder::new("kinds");
        let one = d.file("b/Dune.txt", "In the week before their departure");
        d.file("b/cover.JPG", "x");
        d.file("b/list.xlsx", "x");
        d.file("b/Thumbs.db", "x");
        d.file("a.html", "<title>Emma</title><p>Emma Woodhouse, handsome, clever, and rich");
        // the folder, and a file of it again
        let steps = Mutex::new(vec![]);
        let l = look(&[d.0.clone(), one, d.0.join("gone.txt")], &|done, of| {
            steps.lock().unwrap().push((done, of));
            true
        })
        .unwrap();
        assert_eq!(steps.into_inner().unwrap(), (0..=5).map(|n| (n, 5)).collect::<Vec<_>>());
        let files: Vec<_> = l.files.iter().map(|f| (f.name.as_str(), f.kind, f.title.as_str(), f.words)).collect();
        assert_eq!(files, [("a.html", "text", "Emma", 6), ("Dune.txt", "text", "", 6)]);
        let left: Vec<_> = l.left.iter().map(|f| (f.name.as_str(), f.why)).collect();
        assert_eq!(left, [("cover.JPG", "picture"), ("list.xlsx", "kind"), ("gone.txt", "error")]);
        assert!(!l.left[2].text.is_empty());
    }

    #[test]
    fn ends_when_nobody_waits_for_it() {
        let d = Folder::new("ends");
        for i in 0..40 {
            d.file(&format!("{i}.xlsx"), "x");
        }
        let looked = AtomicUsize::new(0);
        let l = look(&[d.0.clone()], &|done, _| {
            looked.fetch_max(done, Ordering::Relaxed);
            done < 3
        });
        assert!(looked.into_inner() < 3 + AT_ONCE);
        assert!(l.unwrap_err().contains("stopped"));
    }

    #[test]
    fn reads_the_number_of_a_track() {
        assert_eq!([number("3/12"), number("07"), number(""), number("A1")], [3, 7, 0, 0]);
    }

    #[test]
    #[ignore = "needs FFmpeg"]
    fn reads_the_tags_of_audio() {
        let d = Folder::new("tags");
        for name in ["1.mp3", "2.opus", "3.m4b"] {
            let ok = media::tool("ffmpeg")
                .args(["-v", "error", "-f", "lavfi", "-i", "sine=duration=2", "-metadata", "title=The Boy", "-metadata", "album=Dune", "-metadata", "artist=Frank Herbert", "-metadata", "track=2/9", "-metadata", "disc=1"])
                .args(if name.ends_with("m4b") { vec!["-f", "mp4"] } else { vec![] })
                .arg(d.0.join(name))
                .status()
                .unwrap();
            assert!(ok.success());
        }
        d.file("4.mp3", "not audio");
        let l = look(&[d.0.clone()], &|_, _| true).unwrap();
        assert_eq!(l.files.len(), 3);
        for f in &l.files {
            assert_eq!((f.title.as_str(), f.album.as_str(), f.author.as_str(), f.track, f.disc), ("The Boy", "Dune", "Frank Herbert", 2, 1), "{}", f.name);
            assert!((f.duration - 2.0).abs() < 0.1);
        }
        assert_eq!((l.left.len(), l.left[0].why), (1, "error"));
    }

    /// FONEMA_LOOK=<folder>: what is found in a real one, as the window gets it.
    #[test]
    #[ignore = "needs a folder"]
    fn a_real_folder() {
        let t = std::time::Instant::now();
        let l = look(&[PathBuf::from(std::env::var("FONEMA_LOOK").unwrap())], &|_, _| true).unwrap();
        eprintln!("{} files, {} left out, {:?}", l.files.len(), l.left.len(), t.elapsed());
        println!("{}", serde_json::to_string(&l).unwrap());
    }
}
