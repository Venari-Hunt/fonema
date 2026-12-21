# Contributing

## Build and run

Stack: Tauri 2 (Rust core + Vite/React web UI). Needs Rust (stable, MSVC), Node, and the CUDA toolkit for GPU transcription.

- Install: `npm install`
- Dev: `npm run tauri dev`
- Build: `npm run tauri build`
- Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml`

## Code conventions

- Every screen = `domain/` (rules, no DOM, testable alone) + `components/` (small single-purpose UI pieces). Code used by one screen stays in its folder; shared code goes in `src/shared/`.
- No comments explaining *what* code does; only a non-obvious *why*.
- No speculative abstraction; three similar lines beat a premature helper.
- One shared module reused everywhere, never scoped-down copies.

## Pull requests

One change per PR, a CHANGELOG entry, and how it was tested.
