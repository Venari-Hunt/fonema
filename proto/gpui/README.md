# The reader drawn by GPUI: a try-out

One question: would the reading page be better drawn straight by the graphics card (GPUI, the Rust toolkit of the Zed editor) than as the web page it is now? This folder is the Lines layout only: the lit sentence, the glowing word, the page gliding along, over a clock instead of audio. Nothing of the app depends on it, and it stays on the branch `proto/gpui`.

## What came out (2026-12-25)

The same book, place and window, 20 s each, on GitHub's Windows machine. It has **no graphics card**, so both are drawn by the processor: read it as one against the other, not as what a real PC does.

| | Web page (today) | GPUI |
|---|---|---|
| Frames a second | 64 | 58 |
| A usual frame | 15.6 ms | 15.9 ms |
| The slowest of 100 | 15.7 ms | 31.9 ms |
| Frames over 33 ms | 0 | 1 |
| Processor, share of one core | 2.7% | 61.6% |
| Memory of its own | 247 MB in 9 processes | 27 MB |

- **Smoothness:** the web page did not miss a frame in 20 s. There is nothing left to win there.
- **Processor:** GPUI draws the whole window again for every frame; the browser only the few words that changed. GPUI's own work is small (0.2 ms a frame), the rest is a processor doing a graphics card's job, so with a real card most of this should go. Not measured yet.
- **Memory:** the one clear win, about 220 MB. It only counts if the whole app leaves the web page: with one web screen left, the browser is still there.
- **Text:** as sharp and with the same colors and glow, seen in the pictures of the runs. The column is a little wider here, so a few lines break elsewhere.

## What moving would cost

Every layout, the marks and ink, notes, dictionary, two editions, Settings, both languages and the keyboard and screen reader support would be written again in Rust. Android would need a second screen of its own, while today one page serves both.

**Recommendation: stay with the web page.** Look again if memory becomes a real complaint, or if a graphics card shows a clear difference on the owner's PC (below).

## Try it

`fonema-gpui.exe` is in the artifact of the workflow "GPUI try-out", which builds on each push to this folder; this PC does not need Rust's build tools for it.

1. `node proto/gpui/export.mjs <book folder> book.json` lays out a book with the reader's own code.
2. `fonema-gpui.exe book.json --at 60`: Space pauses, the left and right arrows go 15 s, the wheel scrolls, Esc closes.
3. Both, measured: `npm run mock` in one window, then `node proto/gpui/compare.mjs <book folder> <fonema-gpui.exe>`. It opens two windows for 20 s each. The screen must be on and unlocked: a window nobody can see draws nothing.

`sample/` holds a public-domain chapter, for machines without books.
