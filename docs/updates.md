# Updates (this PC)

The installed Fonema follows `master` by itself. No GitHub releases: the repo is private, so this PC builds its own installer.

## How it works

- `scripts/update.ps1` runs from the build copy `G:\AI\fonema-build` (its own clone of the repo, never a working copy).
- The scheduled task **Fonema update** runs it at sign-in and every hour, hidden (`conhost --headless`).
- Each run: fetch `origin/master`; if it differs from the installed commit, check `busy.mjs` (a game running → wait for the next run), build at below-normal priority (`npm install`, `tauri build`, version `0.1.<commit count>` so every build is newer), then install with the NSIS installer's `/S`.
- Fonema open → no install; Settings › Updates shows "ready" with **Restart to update** (the app closes, the updater installs and opens it again). Otherwise the next hourly run installs it.
- Settings › Updates: version and commit, **Update by itself** (`autoUpdate` in settings.json; the hourly run skips when off), **Check now** (runs even when off).

## Files

- `%APPDATA%\com.venari.fonema\` — `settings.json` (kept across installs; dev and installed builds share it and the books folder), `update.json` (state the app reads), `update.log`, `update.lock`.
- The build stamps `FONEMA_COMMIT` and `FONEMA_BUILD_DIR` into the binary; a hand build shows "built by hand".

## Commands

- Set up on a new PC: clone to `G:\AI\fonema-build`, then `powershell -File G:\AI\fonema-build\scripts\update.ps1 -Register`, then run it once without arguments.
- Remove the task: `update.ps1 -Unregister`. Uninstall the app from Windows' Apps list; settings and books stay.
- Test a branch: `update.ps1 -Force -Branch <name>` (the next hourly run goes back to master).
