# Fonema

Audiobook read-along app: link or file in, GPU transcription with word timing and speakers, codeshape lines with the spoken word glowing. PC (Windows) first; the Android app plays and reads the PC's books (`docs/phone.md`).

Conventions and build/run: `CONTRIBUTING.md`. App checklist (Must rows: first run with zero setup, empty states, errors): Global Management `docs/app-starter.md`. Fonema must work on a PC that never saw it: `docs/setup.md`, checked there before any release that touches setup. Plan and decisions: vault `02 - Projetos/Fonema/Fonema plan.md` and its Records. Approved look: the Stark mock `proto/mock-techy-3.html` (approved 2026-12-21; match it). `src/styles/stark.css` holds it, over the older soft look in `mock.css`/`app.css`.

## Architecture

- `src/` — web UI (Vite + React, inside Tauri): `library/`, `add/`, `first/` (first-run intro, first open of a book), `reader/` (`domain/shape.ts` line layout, `engine.ts` playback on the DOM), `settings/`, `help/` (how to, shortcuts, what's new, about), `shared/` (api, look store, controls, `bug.tsx` the bug button). `styles/mock.css` is the approved mock's CSS as is.
- `src-tauri/` — Rust core: `library.rs` (books folder sidecars), `media.rs` (tools folder, ffprobe, ffmpeg), `links.rs` (the one door for links: each source answers can, probe, download), `direct.rs` (audio-file links, with resume), `feed.rs` (podcast shows: feeds, and Apple's directory by name), `parts.rs` (a book in many files, put together into one), `ytdlp.rs` (every other site), `transcribe.rs` (GPU worker, voice matching, pieces), `jobs.rs` (the one queue), `align.rs` (book text matched to the transcript: unique 3-word anchors, LCS between them, timing kept), `epub.rs` (an EPUB's words and its own look, through `xhtml.rs`'s forgiving parser), `notes.rs` (finds its footnotes and their numbers), `verses.rs` (finds verse numbers, which are no words), `formats.rs` (MOBI, AZW3, DOCX, RTF, FB2 and HTML made into an EPUB as they come in), `reading.rs` (a book without audio), `joining.rs` (audio added to one later), `more.rs` (the next part of an audiobook that comes in several), `busy.rs` (games), `log.rs` (the log for bug reports: never a title, link, path or user name). `worker/worker.py` runs dialogrs.
- `docs/` — topic docs, one per area.

## Docs (read only the one a task touches)

- `docs/README.md` — index.
- `docs/transcription.md` — transcription engine, speed, Brazilian Portuguese result.
- `docs/app.md` — the PC app: books folder, queue, reader engine, how to check it (always muted).
- `docs/aloud.md` — reading a book aloud in a natural voice: voices (none is shipped), the engine, how it joins the book.
- `docs/setup.md` — a new PC: what Fonema gets by itself on first start, and how to check it.
- `docs/dictionary.md` — the offline dictionaries: how they are built on GitHub, downloaded and looked up.
- `docs/editions.md` — another edition (a translation, the original) beside the text: how passages are paired without a model.
- `docs/phone.md` — the Android app: shared books folder and place files, the player service, its screens, the emulator check.
- `docs/updates.md` — releases from CI on every master push, the in-app updater, the signing keys, the phone's own updates.

Inbox: C:\Claude\Vault Claude\02 - Projetos\Fonema\Notas para Claude.md ("the file"); Board.md + History.md in the same folder.
