# Setup: Fonema on a new PC

Fonema works on a PC that has never seen it. Nothing to install by hand: on first start it gets everything into its own folder, `%LOCALAPPDATA%\com.venari.fonema\` (`setup.rs`).

| Part | In Fonema's folder | From | Download |
|---|---|---|---|
| yt-dlp | `tools\yt-dlp.exe` | yt-dlp's GitHub, latest (YouTube changes often) | ~18 MB |
| Deno | `tools\deno.exe` | Deno's GitHub, latest; only when the PC has none. yt-dlp needs a JavaScript runtime for most of YouTube's formats | ~44 MB |
| FFmpeg, ffprobe | `tools\ffmpeg.exe`, `tools\ffprobe.exe` | gyan.dev release essentials | ~100 MB |
| uv | `tools\uv.exe` | astral-sh/uv GitHub, pinned | ~20 MB |
| Python 3.12 | `python\` | uv | ~40 MB |
| Engine | `engine\` (a Python environment) | dialogrs + NVIDIA CUDA libraries, pinned to the versions tested in `transcription.md` | ~2.1 GB |
| Voice models | `models\` (`HF_HOME`) | Hugging Face, on the engine's first load | ~4.8 GB |

- One part waits until it is asked for: the engine that reads books aloud, about 10 GB on the disk ([aloud.md](aloud.md)).
- Fonema's own copy of a tool comes first, then one on the PC's PATH.
- Settings › Transcribing can point the engine program and the models folder somewhere else (the owner's are on `G:\AI`). Empty means Fonema's own.
- Transcribing needs an NVIDIA graphics card. Without one, setup says so and skips the engine; books can't be transcribed on that PC.
- The Visual C++ runtime is built into fonema.exe (`.cargo/config.toml`, `crt-static`), so a clean Windows needs no redistributable. The installer fetches WebView2 if Windows lacks it.
- Downloads use Windows' own `curl.exe` (Windows 10 1803 and later).

## When YouTube changes

An old yt-dlp fails with "Requested format is not available" or the like (`stale` in `ytdlp.rs`). Fonema then gets the newest one into its own folder, Deno too if missing, and tries the link again by itself, at most every 6 hours; its own copy wins over the PC's from then on. Settings › Setup › Update does the same by hand. Each failure is in the log with yt-dlp's version. Check it with an old copy: `FONEMA_OLD_YTDLP=<yt-dlp.exe before 2026.11.23> cargo test --manifest-path src-tauri/Cargo.toml -- --ignored an_old_ytdlp`.

## Flow

1. First start, or any part missing: setup starts by itself, under the first-run intro (its footer shows the progress) and then as a note in the library. Settings › Setup finishes it later.
2. Settings › Setup lists every part with its state and a Repair button.
3. Books added before setup finishes wait ("Waiting for setup"); they never fail for it.

## Checking it

- Quick fresh-PC check (seconds, no downloads): `npm run tauri dev` with `FONEMA_HOME` set to an empty folder. Fonema then uses that folder for settings, tools, engine and models, as on a new PC, and for the books (`Fonema\` in it). Hide PATH tools by also setting `FONEMA_NO_PATH=1`.
- Full install check (about 7 GB on disk, about 2-3 min on a fast line; 136 s on 2026-12-22): `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored fresh_pc` runs the whole setup into a temp folder (or `FONEMA_FRESH_DIR`) with no PATH tools.
- Before a release that touches setup: Windows Sandbox (a clean Windows, no NVIDIA GPU) runs the installer; setup must get yt-dlp and FFmpeg and say plainly that transcribing needs an NVIDIA card.
