use crate::library::Chapter;
use serde::Serialize;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// A command that never flashes a console window over the app.
pub fn cmd(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000);
    c
}

/// Fonema's own tools folder (app local data): yt-dlp, FFmpeg and uv land here (setup.rs).
static TOOLS: OnceLock<PathBuf> = OnceLock::new();
pub const NO_CURL: &str = "Windows’ curl is missing, so Fonema can’t download what it needs.";

pub fn set_tools_dir(dir: PathBuf) {
    let _ = TOOLS.set(dir);
}

/// Where Fonema's own tools go; None only before setup named it.
pub fn tools_dir() -> Option<&'static PathBuf> {
    TOOLS.get()
}

pub fn own(name: &str) -> Option<PathBuf> {
    TOOLS.get().map(|d| d.join(format!("{name}.exe"))).filter(|p| p.exists())
}

/// Fonema's own copy when it has one (the one it can update), else the PC's.
/// FONEMA_NO_PATH hides the PC's copies, as on a new PC (docs/setup.md).
pub fn tool(name: &str) -> Command {
    match own(name) {
        Some(p) => cmd(p),
        None if std::env::var_os("FONEMA_NO_PATH").is_some() => cmd(TOOLS.get().map(|d| d.join(format!("{name}.exe"))).unwrap_or_default()),
        None => cmd(name),
    }
}

/// True when the tool runs here, from Fonema's folder or the PC's PATH.
pub fn has_tool(name: &str, arg: &str) -> bool {
    tool(name).arg(arg).output().map(|o| o.status.success()).unwrap_or(false)
}

/// Windows' own curl.exe (Windows 10 and 11 ship it), so no HTTP library is needed; without the user's .curlrc.
pub fn curl() -> Command {
    let own = std::env::var_os("SystemRoot").map(|r| Path::new(&r).join("System32\\curl.exe")).filter(|p| p.exists());
    let mut c = cmd(own.unwrap_or_else(|| "curl.exe".into()));
    c.arg("-q");
    c
}

/// One file from the internet.
pub fn download_file(url: &str, to: &Path) -> Result<(), String> {
    let out = curl()
        .args(["-L", "-f", "-sS", "--retry", "3", "-o"])
        .arg(to)
        .arg(url)
        .output()
        .map_err(|_| NO_CURL.to_string())?;
    if !out.status.success() {
        let _ = std::fs::remove_file(to);
        let why = String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("").trim().to_string();
        return Err(format!("The download didn’t finish. Check the internet and try again.\n{why}").trim().to_string());
    }
    Ok(())
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    /// the link is to a podcast show: its episodes, to pick from
    pub show: Option<crate::feed::Show>,
    pub title: String,
    pub author: String,
    pub site: String,
    pub duration: f64,
    pub chapters: Vec<Chapter>,
}

pub fn chapters_from(v: &serde_json::Value, start_key: &str, title_key: &str) -> Vec<Chapter> {
    v.as_array()
        .map(|a| {
            a.iter()
                .map(|c| Chapter {
                    title: c[title_key].as_str().or_else(|| c["tags"][title_key].as_str()).unwrap_or("").trim().to_string(),
                    start: c[start_key]
                        .as_f64()
                        .or_else(|| c[start_key].as_str().and_then(|s| s.parse().ok()))
                        .unwrap_or(0.0),
                })
                .collect()
        })
        .unwrap_or_default()
}

/// What a local file says about itself.
pub struct Probe(serde_json::Value);

impl Probe {
    fn sound(&self) -> Option<&serde_json::Value> {
        self.0["streams"].as_array()?.iter().find(|s| s["codec_type"] == "audio")
    }

    /// 0 = no sound in it.
    pub fn channels(&self) -> u64 {
        self.sound().map_or(0, |s| s["channels"].as_u64().unwrap_or(1))
    }

    /// Plain AAC of this rate, which joins end to end as it is.
    pub fn is_aac(&self, rate: u32) -> bool {
        self.sound().is_some_and(|s| s["codec_name"] == "aac" && s["profile"] == "LC" && s["sample_rate"] == rate.to_string())
    }

    /// Ogg and Opus keep their tags with the sound, all others with the file.
    pub fn tag(&self, k: &str) -> String {
        let of = |tags: &serde_json::Value| {
            tags.as_object()
                .and_then(|o| o.iter().find(|(key, _)| key.eq_ignore_ascii_case(k)))
                .and_then(|(_, v)| v.as_str())
                .map(|s| s.trim().to_string())
        };
        of(&self.0["format"]["tags"]).or_else(|| of(&self.sound()?["tags"])).unwrap_or_default()
    }
}

/// Reads a local file's tags, chapters and length.
pub fn probe(path: &Path) -> Result<Probe, String> {
    let out = tool("ffprobe")
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_chapters", "-show_streams"])
        .arg(path)
        .output()
        .map_err(|_| "FFmpeg is missing. Settings › Setup gets it.".to_string())?;
    if !out.status.success() {
        return Err("This file has no audio Fonema can read.".into());
    }
    serde_json::from_slice(&out.stdout).map(Probe).map_err(|e| e.to_string())
}

/// Duration, chapters and tags of a local file (M4B chapters included).
pub fn probe_file(path: &Path) -> Result<Found, String> {
    Ok(found_in(&probe(path)?, path))
}

pub fn found_in(probe: &Probe, path: &Path) -> Found {
    let (v, tag) = (&probe.0, |k| probe.tag(k));
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let chapters = chapters_from(&v["chapters"], "start_time", "title");
    let title = tag("title");
    Found {
        title: if title.is_empty() { stem } else { title },
        author: [tag("artist"), tag("album_artist"), tag("author")].into_iter().find(|x| !x.is_empty()).unwrap_or_default(),
        site: "Local file".into(),
        duration: v["format"]["duration"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0),
        chapters,
        show: None,
    }
}

/// Cuts [start, start+len) to a 16 kHz mono WAV for the worker.
pub fn cut_wav(audio: &Path, start: f64, len: f64, out: &Path) -> Result<(), String> {
    let st = tool("ffmpeg")
        .args(["-v", "error", "-y", "-ss", &format!("{start:.3}"), "-t", &format!("{len:.3}"), "-i"])
        .arg(audio)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"])
        .arg(out)
        .status()
        .map_err(|_| "FFmpeg is missing. Settings › Setup gets it.".to_string())?;
    if st.success() {
        Ok(())
    } else {
        Err("FFmpeg could not read this audio.".into())
    }
}

pub fn gpu_name() -> String {
    gpu("name").map(|s| s.replace("NVIDIA ", "")).unwrap_or_default()
}

/// The graphics card's memory in MB; 0 when it doesn't say.
pub fn gpu_memory() -> u64 {
    static KEPT: std::sync::OnceLock<u64> = std::sync::OnceLock::new();
    *KEPT.get_or_init(|| gpu("memory.total").and_then(|s| s.parse().ok()).unwrap_or(0))
}

/// One thing nvidia-smi knows about the first card.
pub fn gpu(what: &str) -> Option<String> {
    let out = cmd("nvidia-smi").args([&format!("--query-gpu={what}"), "--format=csv,noheader,nounits"]).output().ok().filter(|o| o.status.success())?;
    String::from_utf8(out.stdout).ok()?.lines().next().map(|l| l.trim().to_string()).filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chapters_parse_numbers_and_strings() {
        let v = serde_json::json!([{"title": " One ", "start_time": 0.0}, {"title": "Two", "start_time": "12.5"}, {"tags": {"title": "Three"}, "start_time": "20"}]);
        let c = chapters_from(&v, "start_time", "title");
        assert_eq!(c[0].title, "One");
        assert_eq!(c[2].title, "Three");
        assert_eq!(c[1].start, 12.5);
    }
}
