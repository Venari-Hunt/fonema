# Fonema

Read along with any audiobook. Give Fonema an audio file or a link. It transcribes the book on your GPU with word timing and speakers, then shows the text with the spoken word lit as you listen.

Windows first. Android later, with the same look.

## What it does

- **Your audio.** A local audio file (M4B chapters are kept), a podcast or a LibriVox book by its name, or a link: archive.org, LibriVox and most audio and video sites (through yt-dlp).
- **Books without audio.** A book file on its own (EPUB, MOBI, AZW3, PDF, DOCX, RTF, FB2, HTML or TXT, without copy protection) opens to read in seconds, without a graphics card.
- **Read aloud.** A natural voice reads a book that has no audio, made on your graphics card. Use your own voice, a recording you may use, or one of the free ones Fonema can download.
- **GPU transcription while you listen.** The first minutes are ready in seconds, and the rest follows in the background (about 289× real time on an RTX 4060 Ti). It pauses while a game runs.
- **Speakers.** Each voice gets a name and a color. You can merge two voices or split them apart, and Fonema learns from your fixes.
- **Book text matching.** Add the book's EPUB, PDF or other book file, and the heard words take the book's own spelling, names and punctuation while keeping the timing. It also brings the title, cover and chapters.
- **Reading modes.** Codeshape lines with the spoken word glowing, Focus mode, One word, page colors, find, highlights with notes, bookmarks, a chapter rail and a sleep timer.

English and Brazilian Portuguese are tested.

## Status

Early and in daily use by its author. Every push to `master` builds a signed Windows installer on the [Releases](https://github.com/Venari-Hunt/fonema/releases) page, and the app updates itself from there. The Android app (it plays and reads the books your PC made) is there too: `Fonema-android.apk`.

Transcribing needs an NVIDIA GPU (CUDA). On first start Fonema downloads what it needs into its own folder (yt-dlp, FFmpeg, its transcription engine and the voice models, about 7 GB); nothing to install by hand. See [docs/setup.md](docs/setup.md).

## Stack

- **UI:** React + TypeScript (Vite) inside [Tauri 2](https://tauri.app)
- **Core:** Rust (library, download and probe, transcription queue, book text alignment)
- **Transcription:** [dialogrs](https://github.com/avencera/dialogrs), with Parakeet-TDT-0.6B-v3 for words and speakrs for speakers, on native CUDA
- **Read aloud:** [Qwen3-TTS](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) through [faster-qwen3-tts](https://pypi.org/project/faster-qwen3-tts/), downloaded when first used

## Build

```sh
npm install
npm run tauri dev     # run
npm run tauri build   # installer
npm test              # web tests
cargo test --manifest-path src-tauri/Cargo.toml
```

More in [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/](docs/README.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

Fonema is under the [Functional Source License 1.1](LICENSE.md) (FSL-1.1-ALv2). You may read, use, change and share it for anything except a competing product: you can't sell or offer Fonema, or something that does the same job, built from this code. Each version becomes [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) two years after it is released.

Contributions are welcome. Pull requests ask you to sign the [Contributor License Agreement](CLA.md) once, by a comment.

Fonema uses other people's software and models; their licenses and credits are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
