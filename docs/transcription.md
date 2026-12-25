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

## Speech the engine leaves out (found and fixed 2026-12-25)

The engine drops whole stretches of clear speech, 3 to 25 s long, in any book: 1,676 of the 34,527 printed words of a one-narrator Holmes (3.7 h). Which ones depends only on where the audio is cut, not on its quality or on a new reader. The speaker finder (`segments`) still hears somebody there, so a pause between words that holds speech is a hole.

`worker.py` hears each hole again, with 5 s of audio around it, then with seven other amounts, until no more than 0.6 s of speech is left without words. One hearing takes about 0.1 s; no single cut always works. A piece's own start gets silence in front, since the cuts would otherwise all be the same there. Three rules keep the text clean:

- a hearing the engine is unsure of (average under 0.75; real speech is near 1) is thrown away, since it is made up;
- a hearing stuck on a few words (the same ones three times over, or six words within 0.6 s) is thrown away too, for the engine is sure of those (the six-word rule also cleans the first hearing);
- up to four words that the neighbors already have are dropped, unless that hearing has them twice itself.

Speech without words, before and after:

| Audio | Before | After |
|---|---|---|
| Sherlock Holmes, stories 1-4, 3.7 h, one narrator | 551 s | 3 s |
| Dune, first 83 min | 131 s | 6 s |
| Hitchhiker's Guide, 67 min | 45 s | 1 s |
| Short Poetry Collection 168, 22 min, three cuts | 51, 88, 47 s | 1, 3, 0 s |
| Cantiga de Esponsais (Portuguese), 11 min | 0 s | 0 s |

Against the printed Holmes, words missing in runs of four or more went from 1,676 to 11. It costs 15 to 60 % more time per piece. In the app, the whole of Dune (21 h, transcribed before) got 6,428 words in about 11 min, and its book text went from 90 to 93 % matched.

The engine is only given five lengths of audio (`LENGTHS`), padded with silence: it keeps graphics memory for each new length, and clips of any length filled 8 GB within a few pieces. A 20-minute piece alone peaks at 7.6 GB, a 4-minute one at 5.9.

Books transcribed before this get it once, when nothing else is queued, four minutes at a time (`hear_gaps` in `jobs.rs`; `gapsTo` in `book.json` is how far). Only missing words are put in; the others keep their text, time and voice, and a book with a book text is matched again at the end. The library's engine readout says Checking meanwhile. A failure there never marks the book failed; it is tried again at the next start.

The engine can also loop on a few words and make up a phrase ("a little bit of a little bit of…"): six words within 0.6 s, which nobody can say. New books never get them (`rushed` in `worker.py`). In books transcribed before 2026-12-25 they are taken out at start (`take_loops_out` in `jobs.rs` and `transcribe.rs`; the test is `made_up` in `align.rs`), and `gapsTo` goes back to just before the first one, so the speech they stood on is searched. Seen: 7 places in Dune, 2 in Holmes, 1 in the Hitchhiker's Guide.

Tests: `python -m unittest discover src-tauri/worker` (rules only, no engine).
