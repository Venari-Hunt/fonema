# Fonema

Audiobook read-along app: link or file in, GPU transcription with word timing and speakers, codeshape lines with the spoken word glowing. PC (Windows) first, Android later on the same look.

Conventions and build/run: `CONTRIBUTING.md`. Plan and decisions: vault `02 - Projetos/Fonema/Fonema plan.md` and its Records. Approved look: Global Management `design-system/dist/tool/mock-fonema.html` (match it exactly).

## Architecture

- `src/` — web UI (Vite + React, inside Tauri): reader, Focus mode, One word, Library, Add book, First open, Settings. Not created yet.
- `src-tauri/` — Rust core: yt-dlp download, transcription (Parakeet via sherpa-onnx, Whisper second engine, speakrs speakers, CUDA), playback, sidecar JSON. Not created yet.
- `docs/` — topic docs, one per area.

## Docs (read only the one a task touches)

- `docs/README.md` — index.
- `docs/transcription.md` — transcription engine and prototype results.

Inbox: C:\Claude\Vault Claude\02 - Projetos\Fonema\Notas para Claude.md ("the file"); Board.md + History.md in the same folder.
