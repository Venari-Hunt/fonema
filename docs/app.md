# The PC app

Tauri 2: a Rust core (`src-tauri/src/`) and a React UI (`src/`). The approved mock is the design: `src/styles/mock.css` is its CSS, lifted as is; `src/styles/app.css` holds only what the app adds. Since 2026-12-22 the approved look is the Stark mock `proto/mock-techy-3.html`: `src/styles/stark.css` (loaded last, screens carry the `stark` class) restyles everything on top; every Stark part has a switch in Settings › Look (`shared/look.ts`, `html[data-*]`). Page color (`data-page`: black, graphite, sepia, paper) is the page's `--color-void`; Sepia and Paper also set `data-theme="light"` (the design system's light tokens), with sepia's tones and the light-page accent fixes at the end of `stark.css`. Custom (`data-page="custom"`, `data-accent="custom"`) reads five picked colors (`cPage`, `cPanel`, `cText`, `cMuted`, `cAccent` in the look, set as `--c-*`); light or dark theme follows the background's luminance (`shared/palette.ts`). Cover colors are read from the cover image in `shared/cover.tsx`.

## Books folder

Settings › Sync › Books folder (default `%USERPROFILE%\Fonema`). One folder per book, named from the title:

- `book.json`: title, source, chapters, state (`downloading`, `transcribing`, `ready`, `failed`), how far it is transcribed, voices (name, color, share, first word for "Hear"), place, bookmarks, show-names choice.
- `audio.<ext>`: the downloaded or copied audio; the reader plays it through Tauri's asset protocol. Smaller audio (`compress.rs`, Settings › Storage, on by default) re-encodes it once to `audio.opus` (Ogg Opus, 24 kbps mono by default; 32 and up keep stereo) after the book is transcribed: low CPU priority, never while a game runs, skipped when the audio is Opus or already near the target bitrate. The new file must match the old length within 0.5 s (measured: 3 ms, timing offset 3.7 ms), then `book.audio` points to it, an open reader moves to it at the same second, and the old file is deleted 20 s later (or at the next start, if the reader still held it). Transcription cuts its own 16 kHz pieces, so it never hears the difference.
- `words.json`: every word as `[text, start, end, voice]`, times in seconds from the start of the book.
- `voices.prints.json`: one centroid per voice, to keep voices the same across pieces.
- `voices.hints.json`: what the owner taught: merges (with the stretches of words each moved, so a merge can be split again, also for pieces heard after it) and pairs called different.
- `book.<ext>`: the book text, if added (EPUB, PDF with real text, or TXT). When the transcript is done its words replace the heard ones in `words.json`, keeping their timing and voices; the heard words stay in `words.heard.json` so a new text can be matched again.

Every write to `book.json` goes through `jobs::update_book` (one lock, read fresh, write atomically, emit a `book` event), so the queue and the UI never overwrite each other.

## Transcription queue

`jobs::run` is one background thread. Oldest book first: download (yt-dlp) or copy the file, probe it (ffprobe: length, M4B chapters), then pieces: 4 min first, 20 min after. Each piece is cut to a 16 kHz mono WAV by FFmpeg and sent to the Python worker, which stays loaded and is dropped after a minute idle or while a game runs (frees ~7 GB of graphics memory). Words that start in the last 1.5 s of a piece are dropped and the next piece starts after the last kept word, so no word is cut in half. Two failures in a row mark the book failed; "Try again" in the Library resumes it.

The GPU pauses while a game from `busy.rs` runs (Settings › Transcribing › Graphics card).

## Reader

- `reader/domain/shape.ts`: lays words out like code (sentence per statement, clauses stepped in, voice changes start a line), flags words that flip the meaning, bolds names. Tested in `shape.test.ts`.
- `reader/engine.ts`: drives playback on the DOM directly, touching only the words that change (glow, bright set, follow, glide, One word, pause on mouse). React renders one chapter at a time; lines are grouped in blocks with `content-visibility: auto`, so positions use `topIn()` (the blocks are offset parents).
- Reading look (`shared/look.ts`) is one store: the reader's panel and Settings › Reading edit the same values, saved in `settings.json`.

## YouTube

YouTube sometimes asks a PC to sign in ("not a bot"). Settings › Sources › YouTube login lets yt-dlp borrow a browser's login (`--cookies-from-browser`); it is off until the owner picks a browser.

## Checking the app (Claude)

Always muted: see CONTRIBUTING, "Driving the app for checks". `window.__TAURI_INTERNALS__.invoke` reaches the Rust commands from CDP, for adding test books without the file dialog.
