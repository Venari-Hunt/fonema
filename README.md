# Fonema

Read along with any audiobook. Give Fonema a link or an audio file. It transcribes the book on your GPU with word timing and speakers, then shows the text with the spoken word lit as you listen.

Windows first. Android later, with the same look.

## What it does

- **Any source.** A YouTube or other link (via yt-dlp), or a local audio file. M4B chapters are kept.
- **GPU transcription while you listen.** The first 4 minutes are ready in seconds, and the rest follows in the background (about 289× real time on an RTX 4060 Ti). It pauses while a game runs.
- **Speakers.** Each voice gets a name and a color. You can merge two voices or split them apart, and Fonema learns from your fixes.
- **Book text matching.** Add the book's EPUB, TXT or PDF, and the heard words take the book's own spelling, names and punctuation while keeping the timing. It also brings the title, cover and chapters.
- **Reading modes.** Codeshape lines with the spoken word glowing, Focus mode, One word, find, bookmarks and a chapter rail.

English and Brazilian Portuguese are tested.

## Status

Early and in daily use by its author. Every push to `master` builds a signed Windows installer on the [Releases](https://github.com/Venari-Hunt/fonema/releases) page, and the app updates itself from there.

Needs an NVIDIA GPU (CUDA), plus Python with the `dialogrs` wheel, FFmpeg and yt-dlp. The installer doesn't bundle these yet.

## Stack

- **UI:** React + TypeScript (Vite) inside [Tauri 2](https://tauri.app)
- **Core:** Rust (library, download and probe, transcription queue, book text alignment)
- **Transcription:** [dialogrs](https://crates.io/crates/dialogrs), with Parakeet-TDT-0.6B-v3 for words and speakrs for speakers, on native CUDA

## Build

```sh
npm install
npm run tauri dev     # run
npm run tauri build   # installer
npm test              # web tests
cargo test --manifest-path src-tauri/Cargo.toml
```

More in [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/](docs/README.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).
