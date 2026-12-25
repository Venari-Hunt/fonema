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

## In the app (2026-12-21)

The app runs the same engine through `src-tauri/worker/worker.py`, one Python process kept loaded between pieces (see docs/app.md, "Transcription queue"). Pieces: the first 4 min (playback starts in under a minute), then 20 min each. Measured with nothing else on the GPU:

- 65 min LibriVox chapter (one reader): about 2 min, so about 30x real time.
- 11 min dramatic reading: 3 voices found, kept the same across pieces by matching speaker centroids (dot product ≥ 0.45; a voice heard under 4 s in a piece folds into the closest known voice).

## Brazilian Portuguese (2026-12-21)

LibriVox "Histórias Sem Data" story 4 (Machado de Assis), read in Brazil by Alex Oliveira, 11 min, language set to Portuguese: 1480 words, reads correctly with a few misspelled rare words ("Esponçais" for Esponsais, "exponsalício" for esponsalício). Parakeet v3 is good enough for Brazilian Portuguese; Whisper stays a later second engine, not a blocker. Book text alignment (EPUB) will fix the rare words.

## Next

- Port the worker call to the `dialogrs` Rust crate inside `src-tauri/` (needs the CUDA toolkit to build; the Python worker works meanwhile).
- Bundle or download the engine (Python, cuBLAS, cuDNN, models) for other users' machines.

## Correcting voices (owner hints)

The owner teaches per book (`src-tauri/src/voices.rs`): a merge is a must-link, "Different" or a split is a cannot-link. The learned bar is the least alike pair merged by hand, at least 0.5 (different readers reach 0.44 in Dune) and 0.05 above every cannot-link; unnamed voices that pass it join the longer-heard voice after each piece and after each merge. Likeness between two shown voices is the best pair among all prints merged into each, so a merged group covers more of the reader's range. Dune today offers: narrator twins at 0.94, then 0.61-0.68.

Next ideas, not built: constrained re-clustering of all prints with the owner's links (COP-k-means style) instead of greedy joins; turn patterns (a voice heard only for a few seconds between two stretches of one voice is usually that voice); matched book text (words inside quotes go to a character, the rest to the narrator). `said X` already suggests names in the reader (`src/reader/domain/names.ts`).

## Speech the engine leaves out (open, found 2026-12-25)

In a 20-minute piece the engine can skip short stretches that are clearly spoken, mostly a new reader's first words after a pause. Measured on LibriVox's Short Poetry Collection 168 (a reader per poem), the same 20 minutes cut at 239.0, 239.6 and 240.3 s, counting poem openings not heard, of 10:

| Audio | 239.0 | 239.6 | 240.3 |
|---|---|---|---|
| LibriVox's own MP3s | 2 | 1 | 2 |
| Joined by `parts.rs` (AAC 64 kbps) | 6 | 1 | 2 |
| Same, slower coder, or 96 kbps | 6 | 1 | 2 |

A cut 0.6 s later changes more than the audio's quality does, and the same openings are heard in pieces of about 5 minutes. Books with one narrator were not measured.
