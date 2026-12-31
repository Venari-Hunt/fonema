# Third-party notices

Fonema is built on other people's work. This file lists it with its license. Fonema's own license: [LICENSE.md](LICENSE.md).

## Built into Fonema

| Part | Used for | License |
|---|---|---|
| [Tauri 2](https://tauri.app) and its dialog, updater, process and window-state plugins | App shell, file dialogs, updates | MIT or Apache-2.0 |
| [React](https://react.dev) | User interface | MIT |
| [serde](https://serde.rs), serde_json | Saving books and settings | MIT or Apache-2.0 |
| [sysinfo](https://github.com/GuillaumeGomez/sysinfo) | Seeing when a game runs | MIT |
| [zip](https://github.com/zip-rs/zip2) | Reading EPUB files | MIT |
| [flate2](https://github.com/rust-lang/flate2-rs) | Fonts in Kindle files | MIT or Apache-2.0 |
| [encoding_rs](https://github.com/hsivonen/encoding_rs) | Reading text in old encodings | (Apache-2.0 or MIT) and BSD-3-Clause |
| [pdf-extract](https://github.com/jrmuizel/pdf-extract) | Reading PDF book text | MIT |

The first-run intro plays 23 seconds of [The Time Machine](https://archive.org/details/timemachine_sjm_librivox) by H. G. Wells, read by Mark Nelson for [LibriVox](https://librivox.org) (public domain), and links to three LibriVox recordings on archive.org.

Each library brings its own dependencies, under their own licenses (mostly MIT and Apache-2.0); `cargo tree` and `npm ls` list them.

## Downloaded on first start

Fonema doesn't ship these: on first start it downloads each one from its own source into Fonema's folder (see [docs/setup.md](docs/setup.md)), and runs the programs as separate programs.

| Part | From | License |
|---|---|---|
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | yt-dlp's GitHub releases | Unlicense |
| [Deno](https://github.com/denoland/deno) | Deno's GitHub releases | MIT |
| [FFmpeg](https://ffmpeg.org) (essentials build) | [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) | GPL-3.0 (that build) |
| [uv](https://github.com/astral-sh/uv) and Python 3.12 | astral-sh/uv GitHub releases | MIT or Apache-2.0; Python: PSF License |
| [dialogrs](https://github.com/avencera/dialogrs) (with scriptrs and speakrs) | PyPI | Apache-2.0 |
| NVIDIA CUDA libraries (cuBLAS, NVRTC, runtime, cuDNN) | PyPI | NVIDIA Software License Agreement |

## Dictionaries

Downloaded when the reader asks for a word's meaning, from this repository's `dictionary-*` releases (see [docs/dictionary.md](docs/dictionary.md)). They are shortened from Wiktionary and keep its license.

| Part | Made from | License |
|---|---|---|
| Portuguese and English dictionaries | [Wiktionary](https://www.wiktionary.org), by its contributors, as extracted by [Wiktextract](https://kaikki.org) (Tatu Ylonen) | CC BY-SA 4.0 |

## Reading aloud

Downloaded when a book is first read aloud, or when the reader asks for the free voices (see [docs/aloud.md](docs/aloud.md)).

| Part | From | License |
|---|---|---|
| [faster-qwen3-tts](https://pypi.org/project/faster-qwen3-tts/) and [PyTorch](https://pytorch.org) | PyPI, pytorch.org | MIT; BSD-3-Clause, with NVIDIA's CUDA libraries under NVIDIA's own license |
| [Qwen3-TTS 1.7B Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) | Hugging Face | Apache-2.0, © Alibaba Cloud |
| Free voices | this repository's `voices-*` releases, made from [Nabu Casa's voice datasets](https://github.com/OHF-Voice/voice-datasets) | CC0 1.0 |

## Models

Downloaded from Hugging Face on the first transcription.

| Model | Used for | License and credit |
|---|---|---|
| [NVIDIA Parakeet-TDT-0.6B-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | Words and their timing | CC-BY-4.0, © NVIDIA |
| [pyannote speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1), through speakrs | Telling voices apart | CC-BY-4.0, © pyannoteAI (Hervé Bredin and the pyannote.audio team) |
