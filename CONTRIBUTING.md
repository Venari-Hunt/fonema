# Contributing

Fonema is under the [Functional Source License 1.1](LICENSE.md). Your first pull request asks you to sign the [Contributor License Agreement](CLA.md) by a comment; it lets the maintainer ship your change in every Fonema release, paid ones included.

## Build and run

Stack: Tauri 2 (Rust core + Vite/React web UI). Needs Rust (stable, MSVC), Node, and the CUDA toolkit for GPU transcription.

- Install: `npm install`
- Dev: `npm run tauri dev`
- Build: `npm run tauri build`
- Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml`
- Web tests: `npm test`
- Engine worker tests: `python -m unittest discover src-tauri/worker` (needs only numpy)
- All three also run on every pull request (`.github/workflows/check.yml`).
- Driving the app for checks (Claude): always muted, never audible (owner, 2026-12-21). Start it with
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333 --mute-audio" npm run tauri dev`,
  the same `--mute-audio` switch Noctívago's e2e uses; playback still runs and `currentTime` advances, so glow,
  follow and One word can be checked over CDP on port 9333.

## Code conventions

- Every screen = `domain/` (rules, no DOM, testable alone) + `components/` (small single-purpose UI pieces). Code used by one screen stays in its folder; shared code goes in `src/shared/`.
- No comments explaining *what* code does; only a non-obvious *why*.
- No speculative abstraction; three similar lines beat a premature helper.
- One shared module reused everywhere, never scoped-down copies.

## Pull requests

One change per PR, a CHANGELOG entry, and how it was tested.
