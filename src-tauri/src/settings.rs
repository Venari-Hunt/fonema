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
    /// The voice engine that reads books aloud (aloud.rs); empty = Fonema's own.
    pub aloud_dir: String,
    /// Its model: full | light, empty = what fits the graphics card.
    pub aloud_model: String,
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
    /// Make each book's audio smaller once it is transcribed (owner, 2026-12-22: on by default; Dune was 1.2 GB).
    pub compress_audio: bool,
    /// Opus bitrate for that, in kbit/s: 64 best, 48 balanced, 32 small, 24 smallest (mono). Owner, 2026-12-22: heard no
    /// difference between the samples, "use the lightest": 24.
    pub compress_kbps: u32,
    /// The first-run intro was finished or skipped (or books were already here).
    pub intro_done: bool,
    /// Reading look: owned by the UI, stored as is.
    pub look: serde_json::Value,
    /// The reader's labels for marks: owned by the UI, stored as is; null until one changes (src/shared/labels.ts).
    pub labels: serde_json::Value,
}

/// Where the books folder is made. A check with FONEMA_HOME (docs/setup.md) must never open the real library.
fn home_of(test: Option<String>, user: Option<String>) -> String {
    test.filter(|h| !h.is_empty()).or(user).unwrap_or_else(|| ".".into())
}

impl Default for Settings {
    fn default() -> Self {
        // on the phone, the folder other apps see too: Syncthing keeps it in step with the PC's
        let home = if cfg!(target_os = "android") { "/storage/emulated/0".into() } else { home_of(std::env::var("FONEMA_HOME").ok(), std::env::var("USERPROFILE").ok()) };
        Settings {
            books_dir: PathBuf::from(home).join("Fonema").to_string_lossy().into_owned(),
            python: String::new(),
            models_dir: String::new(),
            aloud_dir: String::new(),
            aloud_model: String::new(),
            engine: "auto".into(),
            pause_for_games: true,
            start_default: "stream".into(),
            wifi_sync: false,
            cookies_from: String::new(),
            auto_update: true,
            remember_window: true,
            compress_audio: true,
            compress_kbps: 24,
            intro_done: false,
            look: serde_json::Value::Object(Default::default()),
            labels: serde_json::Value::Null,
        }
    }
}

impl Settings {
    /// Every choice back to the default, except where things are on this PC: losing those would hide the books folder
    /// or download the engine and models again (about 7 GB).
    pub fn cleared(&self) -> Settings {
        Settings {
            books_dir: self.books_dir.clone(),
            python: self.python.clone(),
            models_dir: self.models_dir.clone(),
            aloud_dir: self.aloud_dir.clone(),
            ..Default::default()
        }
    }
}

pub fn path(config_dir: &std::path::Path) -> PathBuf {
    config_dir.join("settings.json")
}

pub fn load(config_dir: &std::path::Path) -> Settings {
    let mut s: Settings = crate::library::read_kept(&path(config_dir)).unwrap_or_else(|e| {
        // the next change saves over the file: what it holds (where the books are, for one) stays beside it
        crate::log::line(&format!("settings not read, starting with new ones: {e}"));
        let _ = std::fs::copy(path(config_dir), config_dir.join("settings.unread.json"));
        Settings::default()
    });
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

/// The labels of marks, beside the books, so the phone shows them in the same colors and names (docs/phone.md).
fn labels_file(books_dir: &str) -> PathBuf {
    PathBuf::from(books_dir).join("labels.json")
}

/// The PC leaves its labels there; written only when they changed, since every write is sent to the phone.
pub fn share_labels(s: &Settings) {
    let file = labels_file(&s.books_dir);
    if s.labels.is_null() {
        let _ = std::fs::remove_file(file);
        return;
    }
    let json = s.labels.to_string();
    if std::fs::read_to_string(&file).ok().as_deref() != Some(json.as_str()) {
        let _ = crate::library::write_atomic(&file, &json);
    }
}

pub fn with_shared_labels(mut s: Settings) -> Settings {
    if let Some(l) = std::fs::read_to_string(labels_file(&s.books_dir)).ok().and_then(|t| serde_json::from_str(&t).ok()) {
        s.labels = l;
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_test_home_keeps_the_real_books_out() {
        let s = |t: &str| Some(t.to_string());
        assert_eq!(home_of(s("E:/test"), s("C:/Users/me")), "E:/test");
        assert_eq!(home_of(None, s("C:/Users/me")), "C:/Users/me");
        assert_eq!(home_of(s(""), None), ".");
    }

    #[test]
    fn cleared_keeps_only_the_folders() {
        let s = Settings {
            books_dir: "D:/Books".into(),
            python: "p".into(),
            models_dir: "m".into(),
            aloud_dir: "a".into(),
            cookies_from: "firefox".into(),
            look: serde_json::json!({ "size": 40 }),
            ..Default::default()
        };
        let c = s.cleared();
        assert_eq!((c.books_dir.as_str(), c.python.as_str(), c.models_dir.as_str(), c.aloud_dir.as_str()), ("D:/Books", "p", "m", "a"));
        assert_eq!(c.cookies_from, "");
        assert_eq!(c.look, serde_json::json!({}));
    }

    #[test]
    fn labels_reach_the_phone() {
        let dir = std::env::temp_dir().join(format!("fonema-labels-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = |labels| Settings { books_dir: dir.to_string_lossy().into(), labels, ..Default::default() };
        let pc = at(serde_json::json!({ "list": [{ "id": "l1", "name": "Doubt", "color": "#aabbcc" }], "last": "l1" }));
        share_labels(&pc);
        assert_eq!(with_shared_labels(at(serde_json::Value::Null)).labels, pc.labels);
        // the PC's go back to none: the phone's too
        share_labels(&at(serde_json::Value::Null));
        assert!(with_shared_labels(at(serde_json::Value::Null)).labels.is_null());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn broken_settings_are_kept_beside_the_new_ones() {
        let dir = std::env::temp_dir().join(format!("fonema-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(load(&dir).compress_kbps, 24);
        assert!(!dir.join("settings.unread.json").exists());
        std::fs::write(path(&dir), r#"{"booksDir":"D:\\Books","#).unwrap();
        save(&dir, &load(&dir)).unwrap();
        assert!(std::fs::read_to_string(dir.join("settings.unread.json")).unwrap().contains("Books"));
        std::fs::remove_dir_all(dir).ok();
    }
}
