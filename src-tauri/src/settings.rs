use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub books_dir: String,
    /// The engine's Python; empty = Fonema's own (setup.rs).
    pub python: String,
    /// Where the voice models live (HF_HOME); empty = Fonema's own folder.
    pub models_dir: String,
    pub engine: String,
    pub pause_for_games: bool,
    pub start_default: String,
    pub wifi_sync: bool,
    /// Browser whose YouTube login yt-dlp may use ("" = none); the owner turns it on.
    pub cookies_from: String,
    /// Install new GitHub releases by themselves (src/shared/updates.ts).
    pub auto_update: bool,
    /// Open the window where and as big as it was last time (owner, 2026-12-22).
    pub remember_window: bool,
    /// Reading look: owned by the UI, stored as is.
    pub look: serde_json::Value,
}

impl Default for Settings {
    fn default() -> Self {
        let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".into());
        Settings {
            books_dir: PathBuf::from(home).join("Fonema").to_string_lossy().into_owned(),
            python: String::new(),
            models_dir: String::new(),
            engine: "auto".into(),
            pause_for_games: true,
            start_default: "stream".into(),
            wifi_sync: false,
            cookies_from: String::new(),
            auto_update: true,
            remember_window: true,
            look: serde_json::Value::Object(Default::default()),
        }
    }
}

pub fn path(config_dir: &std::path::Path) -> PathBuf {
    config_dir.join("settings.json")
}

pub fn load(config_dir: &std::path::Path) -> Settings {
    let mut s: Settings = std::fs::read_to_string(path(config_dir))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    // builds before 2026-12-22 stored the owner's engine path on every PC; one that isn't there means Fonema's own
    if !s.python.is_empty() && !std::path::Path::new(&s.python).exists() {
        s.python.clear();
    }
    s
}

pub fn save(config_dir: &std::path::Path, s: &Settings) -> Result<(), String> {
    std::fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    crate::library::write_atomic(&path(config_dir), &json)
}
