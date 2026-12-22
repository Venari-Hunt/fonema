# Updates

Installed Fonema updates itself from GitHub releases (the repo is public since 2026-12-22, so no token).

## How it works

- `.github/workflows/release.yml`: every push to master (docs, `*.md` and `proto/` skipped; or run it by hand) builds on `windows-latest`, version `0.1.<commit count>`, signs the updater artifact and publishes release `v<version>` with the NSIS installer and `latest.json`.
- The app (`src/shared/updates.ts`, Tauri updater plugin) reads `releases/latest/download/latest.json`, checks the signature against the public key in `tauri.conf.json`, and installs in passive mode (a small progress window), then reopens.
- At start: a new version installs at once. While open: checked every hour; a new one downloads and waits for **Restart to update** in Settings › Updates, or the next start.
- Settings › Updates: version, **Update by itself** (`autoUpdate` in settings.json; off = no automatic checks), **Check now**.
- Hand builds (`npm run tauri dev`) never check.

## Signing key

- Private key: `~/.tauri/fonema.key` on the owner's PC (no password) and the repo secret `TAURI_SIGNING_PRIVATE_KEY`. Lose both and installed apps can't take updates: reinstall by hand from the release page with a new key.

## Settings and books

`%APPDATA%\com.venari.fonema\settings.json` and the books folder are outside the install folder, so updates and uninstalls keep them.

## Install on a new PC

Download the latest `Fonema_<version>_x64-setup.exe` from https://github.com/Venari-Hunt/fonema/releases/latest and run it. Uninstall from Windows' Apps list.
