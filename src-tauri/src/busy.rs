use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System};

/// In-match game processes, lowercase without ".exe" (same list as Global Management tools/busy.mjs).
const GAMES: [(&str, &str); 15] = [
    ("league of legends", "League of Legends"),
    ("valorant-win64-shipping", "VALORANT"),
    ("cs2", "Counter-Strike 2"),
    ("deadlock", "Deadlock"),
    ("dota2", "Dota 2"),
    ("r5apex", "Apex Legends"),
    ("r5apex_dx12", "Apex Legends"),
    ("fortniteclient-win64-shipping", "Fortnite"),
    ("overwatch", "Overwatch 2"),
    ("rocketleague", "Rocket League"),
    ("rainbowsix", "Rainbow Six Siege"),
    ("rainbowsix_vulkan", "Rainbow Six Siege"),
    ("marvel-win64-shipping", "Marvel Rivals"),
    ("control_dx12", "Control"),
    ("control_dx11", "Control"),
];

/// The name of a game that is running, if any.
pub fn game_running() -> Option<String> {
    let mut sys = System::new_with_specifics(RefreshKind::nothing());
    sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    sys.processes().values().find_map(|p| {
        let n = p.name().to_string_lossy().to_lowercase();
        let n = n.trim_end_matches(".exe");
        GAMES.iter().find(|(k, _)| *k == n).map(|(_, v)| v.to_string())
    })
}
