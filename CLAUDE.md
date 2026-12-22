# Fonema

Audiobook read-along app: link or file in, GPU transcription with word timing and speakers, codeshape lines with the spoken word glowing. PC (Windows) first, Android later on the same look.

Conventions and build/run: `CONTRIBUTING.md`. Plan and decisions: vault `02 - Projetos/Fonema/Fonema plan.md` and its Records. Approved look: the Stark mock `proto/mock-techy-3.html` (approved 2026-12-21; match it). `src/styles/stark.css` holds it, over the older soft look in `mock.css`/`app.css`.

## Architecture

- `src/` — web UI (Vite + React, inside Tauri): `library/`, `add/`, `first/` (first open), `reader/` (`domain/shape.ts` line layout, `engine.ts` playback on the DOM), `settings/`, `shared/` (api, look store, controls). `styles/mock.css` is the approved mock's CSS as is.
- `src-tauri/` — Rust core: `library.rs` (books folder sidecars), `media.rs` (yt-dlp, ffprobe, ffmpeg), `transcribe.rs` (GPU worker, voice matching, pieces), `jobs.rs` (the one queue), `align.rs` (book text matched to the transcript: unique 3-word anchors, LCS between them, timing kept), `busy.rs` (games). `worker/worker.py` runs dialogrs.
- `docs/` — topic docs, one per area.

## Docs (read only the one a task touches)

- `docs/README.md` — index.
- `docs/transcription.md` — transcription engine, speed, Brazilian Portuguese result.
- `docs/app.md` — the PC app: books folder, queue, reader engine, how to check it (always muted).
- `docs/updates.md` — installed app on this PC, `scripts/update.ps1`, the hourly "Fonema update" task.

Inbox: C:\Claude\Vault Claude\02 - Projetos\Fonema\Notas para Claude.md ("the file"); Board.md + History.md in the same folder.
