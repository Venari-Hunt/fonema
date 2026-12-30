use tauri_build::{Attributes, DefaultPermissionRule, InlinedPlugin};

/// What the page may ask of PhonePlugin.kt; Kotlin has the same names in camelCase.
const PHONE: &[&str] = &[
    "load", "play", "pause", "state", "seek", "speed", "volume", "close", "sleep", "keep_screen", "bars", "turn", "hush", "leave", "files", "ask_files", "browse",
    "update_look", "update_get", "update_put", "update_may", "update_ask", "update_alone",
    "register_listener", "remove_listener",
];

fn main() {
    let phone = InlinedPlugin::new().commands(PHONE).default_permission(DefaultPermissionRule::AllowAllCommands);
    tauri_build::try_build(Attributes::new().plugin("phone", phone)).expect("failed to run tauri-build");
}
