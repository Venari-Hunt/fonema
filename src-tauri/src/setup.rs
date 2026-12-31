//! Everything Fonema needs on a new PC, fetched into its own folder on first start (docs/setup.md).

use crate::media::{self, cmd};
use serde::Serialize;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

static ROOT: OnceLock<PathBuf> = OnceLock::new();
static RUNNING: AtomicBool = AtomicBool::new(false);

const FFMPEG_URL: &str = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
const DENO_URL: &str = "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip";
const UV_URL: &str = "https://github.com/astral-sh/uv/releases/download/0.13.5/uv-x86_64-pc-windows-msvc.zip";
const PYTHON: &str = "3.12";
/// The versions tested on the owner's PC (docs/transcription.md).
const ENGINE: &[&str] = &[
    "dialogrs==0.1.1",
    "numpy==2.5.5",
    "soundfile==0.14.0",
    "nvidia-cublas-cu12==12.9.2.10",
    "nvidia-cuda-nvrtc-cu12==12.9.86",
    "nvidia-cuda-runtime-cu12==12.9.79",
    "nvidia-cudnn-cu12==9.29.0.40",
];
/// Written last, so a half-done install never counts as ready.
const DONE: &str = ".fonema-ready";

/// Fonema's folder: app local data, or FONEMA_HOME for a fresh-PC check.
pub fn init(root: PathBuf) {
    media::set_tools_dir(root.join("tools"));
    let _ = ROOT.set(root);
}

pub fn root() -> &'static Path {
    ROOT.get().expect("setup::init runs at start")
}

/// None before init, for code that may run without it (log.rs).
pub fn try_root() -> Option<&'static Path> {
    ROOT.get().map(PathBuf::as_path)
}

/// The engine's Python: the one chosen in Settings, else Fonema's own.
pub fn python(chosen: &str) -> PathBuf {
    if chosen.is_empty() {
        root().join("engine").join("Scripts").join("python.exe")
    } else {
        PathBuf::from(chosen)
    }
}

/// Where the voice models live (HF_HOME): the folder chosen in Settings, else the PC's own HF_HOME, else Fonema's.
pub fn models(chosen: &str) -> PathBuf {
    if !chosen.is_empty() {
        return PathBuf::from(chosen);
    }
    match std::env::var_os("HF_HOME") {
        Some(h) if std::env::var_os("FONEMA_HOME").is_none() => PathBuf::from(h),
        _ => root().join("models"),
    }
}

pub fn engine_ready(chosen: &str) -> bool {
    if chosen.is_empty() {
        root().join("engine").join(DONE).exists()
    } else {
        Path::new(chosen).exists()
    }
}

fn models_ready(dir: &Path) -> bool {
    dir.join(DONE).exists() || std::fs::read_dir(dir.join("hub")).map(|d| d.flatten().any(|e| e.file_name().to_string_lossy().starts_with("models--"))).unwrap_or(false)
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// the NVIDIA card's name, empty when the PC has none
    pub gpu: String,
    pub ytdlp: bool,
    pub ffmpeg: bool,
    pub engine: bool,
    pub models: bool,
    pub running: bool,
}

pub fn status(python: &str, models_dir: &str) -> Status {
    Status {
        gpu: media::gpu_name(),
        // without Deno yt-dlp loses most of YouTube's formats, so a PC without it is not set up
        ytdlp: media::has_tool("yt-dlp", "--version") && has_deno(),
        ffmpeg: media::has_tool("ffmpeg", "-version") && media::has_tool("ffprobe", "-version"),
        engine: engine_ready(python),
        models: models_ready(&models(models_dir)),
        running: RUNNING.load(Ordering::SeqCst),
    }
}

/// True while setup runs: the job queue waits instead of failing books.
pub fn running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    /// ytdlp | ffmpeg | engine | models
    pub part: &'static str,
    /// working | done | failed | skipped
    pub state: &'static str,
    pub note: String,
}

/// Gets every missing part, one after another; a failed part doesn't stop the others.
/// `load_models` starts the engine once, which downloads the voice models.
pub fn run(python: &str, models_dir: &str, on: &(dyn Fn(Step) + Sync), load_models: &dyn Fn(&Path, &Path) -> Result<(), String>) -> Status {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return status(python, models_dir);
    }
    let st = status(python, models_dir);
    let say = |part, state, note: String| on(Step { part, state, note });

    if st.ytdlp {
        say("ytdlp", "done", String::new());
    } else {
        part(on, "ytdlp", None, || crate::ytdlp::get_ytdlp().map(|_| ()));
    }
    if st.ffmpeg {
        say("ffmpeg", "done", String::new());
    } else {
        part(on, "ffmpeg", Some((root().join("tools").join("ffmpeg.zip"), 0.1)), get_ffmpeg);
    }
    let no_gpu = "Transcribing needs an NVIDIA graphics card, and this PC has none".to_string();
    if st.gpu.is_empty() {
        say("engine", "skipped", no_gpu.clone());
        say("models", "skipped", no_gpu);
    } else {
        let engine_ok = st.engine || part(on, "engine", Some((root().join("engine"), 2.1)), get_engine);
        if st.engine {
            say("engine", "done", String::new());
        }
        if st.models {
            say("models", "done", String::new());
        } else if !engine_ok {
            say("models", "skipped", "Waits for the engine".into());
        } else {
            let dir = models(models_dir);
            part(on, "models", Some((dir.clone(), 4.8)), || {
                std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                load_models(&self::python(python), &dir)?;
                std::fs::write(dir.join(DONE), "").map_err(|e| e.to_string())
            });
        }
    }
    RUNNING.store(false, Ordering::SeqCst);
    status(python, models_dir)
}

/// Runs one part, telling how much of it has arrived while it downloads.
fn part(on: &(dyn Fn(Step) + Sync), name: &'static str, watch: Option<(PathBuf, f64)>, f: impl FnOnce() -> Result<(), String>) -> bool {
    on(Step { part: name, state: "working", note: String::new() });
    let stop = Arc::new(AtomicBool::new(false));
    let r = std::thread::scope(|sc| {
        if let Some((path, total)) = &watch {
            let stop = stop.clone();
            sc.spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    let gb = size(path) as f64 / 1e9;
                    if gb > 0.0 {
                        on(Step { part: name, state: "working", note: format!("{gb:.1} of about {total} GB") });
                    }
                    for _ in 0..10 {
                        if stop.load(Ordering::SeqCst) {
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                }
            });
        }
        let r = f();
        stop.store(true, Ordering::SeqCst);
        r
    });
    match r {
        Ok(()) => {
            on(Step { part: name, state: "done", note: String::new() });
            true
        }
        Err(e) => {
            on(Step { part: name, state: "failed", note: e });
            false
        }
    }
}

pub fn size(p: &Path) -> u64 {
    match std::fs::metadata(p) {
        Ok(m) if m.is_dir() => std::fs::read_dir(p).map(|d| d.flatten().map(|e| size(&e.path())).sum()).unwrap_or(0),
        Ok(m) => m.len(),
        Err(_) => 0,
    }
}

fn tools() -> Result<PathBuf, String> {
    let dir = root().join("tools");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn get_ffmpeg() -> Result<(), String> {
    get_zip(FFMPEG_URL, "ffmpeg.zip", &["ffmpeg.exe", "ffprobe.exe"])
}

/// The JavaScript runtime yt-dlp solves YouTube's player with. Deno, as yt-dlp advises: QuickJS is 2 MB instead of 44, but
/// took 17 s a link against Deno's 5 (2026-12-24).
pub fn get_deno() -> Result<(), String> {
    get_zip(DENO_URL, "deno.zip", &["deno.exe"])
}

pub fn has_deno() -> bool {
    media::has_tool("deno", "--version")
}

fn get_zip(url: &str, zip: &str, names: &[&str]) -> Result<(), String> {
    let dir = tools()?;
    let zip = dir.join(zip);
    media::download_file(url, &zip)?;
    let r = unzip(&zip, &dir, names);
    let _ = std::fs::remove_file(&zip);
    r
}

/// Takes the named files out of a zip, wherever they sit in it.
pub fn unzip(zip: &Path, to: &Path, names: &[&str]) -> Result<(), String> {
    let bad = |_| "The download was damaged. Try again.".to_string();
    let mut a = zip::ZipArchive::new(File::open(zip).map_err(|e| e.to_string())?).map_err(bad)?;
    let mut got = 0;
    for i in 0..a.len() {
        let mut e = a.by_index(i).map_err(bad)?;
        let name = e.name().rsplit('/').next().unwrap_or("").to_string();
        if names.contains(&name.as_str()) {
            let part = to.join(format!("{name}.part"));
            std::io::copy(&mut e, &mut File::create(&part).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            std::fs::rename(&part, to.join(&name)).map_err(|_| format!("{name} is in use. Close what uses it and try again."))?;
            got += 1;
        }
    }
    if got < names.len() {
        return Err("The download was missing files. Try again.".into());
    }
    Ok(())
}

fn get_engine() -> Result<(), String> {
    let engine = root().join("engine");
    let _ = std::fs::remove_file(engine.join(DONE));
    python_env(&engine)?;
    install_into(&python(""), ENGINE)?;
    std::fs::write(engine.join(DONE), "").map_err(|e| e.to_string())
}

/// A Python of its own in `dir`; one that is there stays.
pub fn python_env(dir: &Path) -> Result<(), String> {
    uv(&["venv", "--allow-existing", "--python-preference", "only-managed", "--python", PYTHON, &dir.to_string_lossy()])
}

/// Installs packages into the Python `py`; `what` may hold uv's own options.
pub fn install_into(py: &Path, what: &[&str]) -> Result<(), String> {
    let py = py.to_string_lossy();
    uv(&[&["pip", "install", "--python", &py], what].concat())
}

fn uv(args: &[&str]) -> Result<(), String> {
    let dir = tools()?;
    let uv = dir.join("uv.exe");
    if !uv.exists() {
        let zip = dir.join("uv.zip");
        media::download_file(UV_URL, &zip)?;
        let r = unzip(&zip, &dir, &["uv.exe"]);
        let _ = std::fs::remove_file(&zip);
        r?;
    }
    let out = cmd(&uv)
        .args(args)
        .env("UV_PYTHON_INSTALL_DIR", root().join("python"))
        .env("UV_NO_CACHE", "1")
        .output()
        .map_err(|e| format!("uv didn’t start: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    let last: Vec<&str> = err.lines().filter(|l| !l.trim().is_empty()).collect();
    Err(format!("The engine didn’t install. {}", last[last.len().saturating_sub(2)..].join(" ")).trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unzip_takes_files_from_any_folder() {
        let dir = std::env::temp_dir().join(format!("fonema-unzip-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let zip = dir.join("t.zip");
        let mut w = zip::ZipWriter::new(File::create(&zip).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        w.start_file("ffmpeg-8.0-essentials_build/bin/ffmpeg.exe", o).unwrap();
        std::io::Write::write_all(&mut w, b"one").unwrap();
        w.start_file("ffmpeg-8.0-essentials_build/bin/ffprobe.exe", o).unwrap();
        std::io::Write::write_all(&mut w, b"two").unwrap();
        w.start_file("ffmpeg-8.0-essentials_build/README.txt", o).unwrap();
        w.finish().unwrap();
        unzip(&zip, &dir, &["ffmpeg.exe", "ffprobe.exe"]).unwrap();
        assert_eq!(std::fs::read(dir.join("ffmpeg.exe")).unwrap(), b"one");
        assert_eq!(std::fs::read(dir.join("ffprobe.exe")).unwrap(), b"two");
        assert!(!dir.join("README.txt").exists());
        assert!(unzip(&zip, &dir, &["missing.exe"]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The whole setup on a "new PC": an empty folder and no tools on PATH. About 5 GB; run by hand (docs/setup.md).
    #[test]
    #[ignore]
    fn fresh_pc() {
        let dir = std::env::var_os("FONEMA_FRESH_DIR").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("fonema-fresh-pc"));
        let _ = std::fs::remove_dir_all(&dir);
        std::env::set_var("FONEMA_NO_PATH", "1");
        init(dir.clone());
        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("worker").join("worker.py");
        let st = run("", "", &|s: Step| eprintln!("{} {} {}", s.part, s.state, s.note), &|py, models| {
            crate::transcribe::Worker::start(py, &script, models).map(|_| ())
        });
        eprintln!("{st:?}");
        assert!(st.ytdlp && st.ffmpeg, "{st:?}");
        if !st.gpu.is_empty() {
            assert!(st.engine && st.models, "{st:?}");
        }
    }
}
