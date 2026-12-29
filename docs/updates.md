# Updates

Installed Fonema updates itself from GitHub releases (the repo is public since 2026-12-22, so no token).

## How it works

- `.github/workflows/release.yml`: every push to master (docs, `*.md` and `proto/` skipped; or run it by hand) builds on `windows-latest`, version `0.1.<commit count>`, signs the updater artifact and publishes release `v<version>` with the NSIS installer and `latest.json`.
- The app (`src/shared/updates.ts`, Tauri updater plugin) reads `releases/latest/download/latest.json`, checks the signature against the public key in `tauri.conf.json`, and installs in passive mode (a small progress window), then reopens.
- At start: a new version installs at once. While open: checked every hour; a new one downloads and waits for **Restart to update** in Settings › Updates, or the next start.
- Settings › Updates: version, **Update by itself** (`autoUpdate` in settings.json; off = no automatic checks), **Check now**.
- Hand builds never check by themselves: not `npm run tauri dev`, and not `npx tauri build` either (version 0.1.0). On 2026-12-29 such a test copy put the release over the installed Fonema.

## The phone

- The same release carries the phone's package, some minutes after the PC's: `Fonema-android.apk` (64-bit ARM, every phone of the last years), its twin for the emulator, and `phone.json` (version, address, SHA-256). The newest is always at https://github.com/Venari-Hunt/fonema/releases/latest/download/Fonema-android.apk. If the phone's part fails, the PC's release is out all the same.
- `Updates.kt` looks, downloads, checks the SHA-256 and hands the package to Android, which refuses any that isn't signed with the key of the one installed. From Android 12 on an app may do that to itself without a question, once "Install unknown apps" is on for Fonema (the first **Update now** opens that switch).
- Android closes an app it updates and doesn't open it again. So **Update by itself** never does it under someone's hands: a job of Android's own (`UpdateJob`, every 6 h at most) looks, downloads and installs only while nobody uses the phone, on a network that costs nothing, with nothing playing. The toast with **Update now** comes when that can't be: the switch is off, the Android is older, or no version got in for 3 days.
- Before a release goes to phones its twin is tried in an emulator (`scripts/phone-release.mjs`); after it, the version before updates itself to it there from the real release (`scripts/phone-update.mjs`). Release run by hand on a branch tries that step between the two newest releases that are out. When a phone doesn't update by itself, `adb logcat -s Fonema` says why ("no update by itself: …"). `scripts/phone.mjs` tries both ways on every pull request, against a version list of its own (debug builds look at no other).
- The first package signed with this key can't go over the trial of 2026-12-25: remove that one first. Books and places are in the shared folder and stay; the look and choices start anew.

## Signing key

- Private key: `~/.tauri/fonema.key` on the owner's PC (no password) and the repo secret `TAURI_SIGNING_PRIVATE_KEY`. Lose both and installed apps can't take updates: reinstall by hand from the release page with a new key.
- The phone's: `~/.tauri/fonema-android.p12` with its password in `fonema-android.password` beside it, a copy of both on another drive, and the repo secrets `ANDROID_KEYSTORE` (base64) and `ANDROID_KEYSTORE_PASSWORD`. RSA 4096, valid until 2126, alias `fonema`, certificate SHA-256 `5F:83:C3:4C:D8:51:63:83:D2:C9:2F:1F:B4:3F:D9:22:59:0A:B0:BD:74:99:3A:C6:B9:13:62:DD:43:C8:1E:DE` (public; `release.yml` stops if a package has another). Lose all copies and every phone has to remove the app and install it again.
- From 2027 Google wants apps from outside its store registered too, or certified phones make installing them hard (since 2026-09-30, in Brazil among others, only for apps from stores). A free "limited distribution" account (up to 50 devices, no ID) registers the package name and the SHA-256 above: https://developer.android.com/developer-verification/guides/limited-distribution. Installing by adb stays open.

## Settings and books

`%APPDATA%\com.venari.fonema\settings.json` and the books folder are outside the install folder, so updates and uninstalls keep them.

## Install on a new PC

Download the latest `Fonema_<version>_x64-setup.exe` from https://github.com/Venari-Hunt/fonema/releases/latest and run it. Uninstall from Windows' Apps list.
