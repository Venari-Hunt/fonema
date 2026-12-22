use crate::media::cmd;
use crate::S;
use serde::Serialize;
use std::path::PathBuf;
use tauri::AppHandle;

/// Set by scripts/update.ps1 when it builds; a hand build falls back to the PC's build copy.
const BUILD_DIR: &str = match option_env!("FONEMA_BUILD_DIR") {
    Some(d) => d,
    None => "G:\\AI\\fonema-build",
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    /// Empty for a hand build (npm run tauri dev/build).
    commit: String,
    /// What scripts/update.ps1 last wrote: phase, note, version, checkedAt…
    state: serde_json::Value,
}

fn script() -> Result<PathBuf, String> {
    let p = PathBuf::from(BUILD_DIR).join("scripts").join("update.ps1");
    if p.exists() { Ok(p) } else { Err(format!("Updates aren’t set up on this PC ({} is missing).", p.display())) }
}

fn run_script(args: &[&str]) -> Result<(), String> {
    let p = script()?;
    cmd("powershell.exe")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(p)
        .args(args)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Couldn’t start the updater: {e}"))
}

#[tauri::command]
pub fn update_info(app: AppHandle, s: S) -> UpdateInfo {
    let state = std::fs::read_to_string(s.config_dir.join("update.json"))
        .ok()
        .and_then(|t| serde_json::from_str(t.trim_start_matches('\u{feff}')).ok())
        .unwrap_or(serde_json::Value::Null);
    UpdateInfo {
        version: app.package_info().version.to_string(),
        commit: option_env!("FONEMA_COMMIT").unwrap_or("").into(),
        state,
    }
}

#[tauri::command]
pub fn check_update() -> Result<(), String> {
    run_script(&["-Force"])
}

/// The installer replaces this program, so the app closes and the updater opens it again.
#[tauri::command]
pub fn install_update(app: AppHandle) -> Result<(), String> {
    let pid = std::process::id().to_string();
    run_script(&["-Install", "-WaitPid", &pid])?;
    app.exit(0);
    Ok(())
}
