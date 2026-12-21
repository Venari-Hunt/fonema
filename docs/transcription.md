# Transcription

## Engine

dialogrs 0.1.1: Parakeet-TDT-0.6B-v3 (scriptrs) for words with timing, speakrs (pyannote community-1 port) for speakers, both native CUDA, no PyTorch or ONNX Runtime. The Rust crate is `dialogrs = { version = "0.1", features = ["cuda"] }`; the same engine ships as the `dialogrs` Python wheel, which the prototype uses.

Windows needs cuBLAS 12 and cuDNN 9 beside the NVIDIA driver. The pip packages `nvidia-cublas-cu12`, `nvidia-cudnn-cu12` and `nvidia-cuda-runtime-cu12` provide them; their `bin` folders go on the DLL path. The app must bundle or download these (about 1 GB) for other users.

Models download from Hugging Face on first use (about 2.5 GB for Parakeet plus the speakrs models). Keep the cache on `G:\AI\hf` (`HF_HOME`).

## Prototype (2026-12-21)

`proto/transcribe/run.py <wav 16 kHz mono> <out.json> [lang]` writes turns, each with a speaker and its words (`w`, start `s`, end `e` in seconds).

Run on LibriVox "The Sign of the Four" (dramatic reading), chapter 2, 11 min 7 s, RTX 4060 Ti 8 GB, with a game open on the same GPU:

- First run: 76 s load (model download), 146 s transcribe.
- Warm run: 5 s load, 66 s transcribe, about 10x real time. GPU at 100 %, 7.6 GB VRAM.
- 1833 words, 36 turns, 3 speakers: narrator, Mary Morstan, Holmes. Speech tags ("she said") inside a quote go to the narrator.
- Word timing: 80 ms steps, median word 0.24 s, no zero-length words.
- Known miss: a turn change can land one or two words early or late ("She was" stayed with Mary's turn where Holmes starts).

At 10x real time, the first 30 min of a book is ready in about 3 min, so play-while-transcribing works. A 10 h book takes about 1 h.

## Next

- Brazilian Portuguese test (Parakeet v3 was trained on European Portuguese); Whisper large-v3-turbo stays the second engine.
- Long input: feed chapters or 30 min pieces so playback can start early; check VRAM on 8 GB with nothing else running.
- Port the call to the Rust crate inside `src-tauri/`.
