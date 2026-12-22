# Fixing sync on one stretch (plan, 2026-12-22)

Owner asked how a reader fixes a stretch whose glow is off. This is the researched plan. Steps 1-2 are built (Glow timing in Settings › Glow and the reader's look panel; Mark guessed timing). Steps 3-4 are built except Re-time from audio: right-click › Fix sync here… (or on selected words) opens Tap to sync, Nudge and Use what was heard (`reader/components/SyncPanel.tsx`); fixes live in `sync.fixes.json` and are applied again after every match (`src-tauri/src/sync.rs`, tested).

## Why a stretch goes off (from `src-tauri/src/align.rs`)

1. **Guessed gaps.** Book words between two matched words that the transcript did not hear get the time between them shared by letter count (`align`, the `gap_b` loop). A long gap (up to 3x the heard words + 20) drifts: the glow runs ahead, then waits.
2. **Wrong pairs.** The word-by-word match between anchors (LCS) can pair a common word ("the", "and") with the wrong one, so one word jumps.
3. **Transcriber timing.** Parakeet's own word times are off near piece edges or in overlapping speech (rare).
4. **Whole-book lag.** Everything is late by the same amount: audio output delay (Bluetooth headphones add ~150-250 ms). Not a stretch problem.

## The fix, in the order to build it

1. **Glow timing offset** (Settings › Reading, ±500 ms, 25 ms steps): moves the glow, not the words. Fixes cause 4 for every book. Built: `engine.ts` puts the glow at `currentTime − offset` (positive = later); the clock and saved place keep the real time.
2. **Show guessed timing.** `align` already knows which words it spread; save their ranges (`words.guessed.json`: [start, end] pairs) and draw those words with a faint dotted underline (Look switch). Built: `{n, ranges}` with n the word count, so ranges from older words are dropped; a book matched before this gets the file worked out on first open (`get_guessed`). The reader sees where to expect drift before fixing anything.
3. **"Fix sync here…"** on the right-click menu of a line or a selection. A small panel loops that stretch (muted-safe) and offers:
   - **Tap to sync** (no GPU, best for causes 1-2): play, press Space when the first word is heard and again at the last; words in between are re-timed between the two taps by letter count, and every word after the stretch keeps its time. Each tap can be redone.
   - **Nudge** ±0.1 s (keys `[` `]`): shifts the stretch, clamped so it never crosses its neighbours.
   - **Use what was heard**: swaps the stretch back to the transcript's own words (`words.heard.json` by time), for a part where the book text and the audio differ.
   - **Re-time from audio** (GPU, ~2 s): cut the stretch ±5 s from `audio.*`, run the loaded worker on it, and align only the book words of the stretch to the new heard words with the same `align` code. Fixes cause 3 and most of 1-2 without taps.
4. **Keep fixes.** Each fix is saved in `sync.fixes.json` ({t0, t1, kind, data}) and applied after every `match_book_text`, so a re-match or new book text keeps them (same idea as `voices.hints.json`). "Undo fix" removes one. Fixes are per book, never global.

Later, if Re-time from audio is not exact enough: true forced alignment (book words pushed onto the audio with a CTC model) in Rust via `wav2vec2-rs` (ONNX, word timings, no Python). Check licences first: the `ctc-forced-aligner` ONNX weights are CC-BY-NC, so not for anything sold. `CavaAlign v1` (ONNX, made for book text with front matter and unread footnotes) is worth a test on Dune.

## Sources

- https://docs.rs/crate/wav2vec2-rs/latest/source/README.md
- https://pypi.org/project/ctc-forced-aligner/ and https://huggingface.co/deskpai/ctc_forced_aligner (CC-BY-NC weights)
- https://huggingface.co/cava-reader/cavaalign-v1
- https://arxiv.org/html/2602.10735 (Calliope: sync accuracy of transcription-plus-alignment tools such as Storyteller is variable)
- https://github.com/Ceasar369/read-along (text fixes mapped back onto raw timing per segment)
