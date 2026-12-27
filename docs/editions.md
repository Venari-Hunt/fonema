# Another edition beside the text

The columns button at the top of the reader opens a second edition of the book beside its text: a translation, the original, or another printing, from any book file Fonema opens (EPUB, MOBI, PDF with real text, DOCX, TXT…). The passage beside the one being heard (or, in Read mode, beside your place) is lit and stands at the same height. Pointing at a passage in either text shows its pair in the other; a click on one goes there. A book opens with its other edition once it has been opened that way (`edition` in the look). Read from bed has no room for it, and the Marks panel takes its place while open.

## The files

- `edition.json` in the book's folder: `{title, author, words, paras}`, the running text without its footnotes, read once from the file picked (`src-tauri/src/editions.rs`, with the readers of `align.rs`). `edition` in `book.json` is its title, "" = none.
- `edition.pairs.json`: `{key, pairs, sure}`. The key has the version of the pairing (`PAIR_V` in `useEdition.ts`) and a hash of both texts, so a change in any of them pairs again.

## How passages are paired

`src/reader/domain/editions.ts`, in a Web Worker (`edition.worker.ts`), without a model and without knowing the languages:

1. Both texts are cut into sentences.
2. Blocks of about a page are compared by the rarer words they share (names, numbers, words of common root), and the best run of them through both texts is the route. So one text may have a foreword, a second volume, or be heard only in part.
3. Around that route the cheapest pairing is found, one to one up to one to four sentences, or none, from their lengths (Gale and Church, 1993) and the words they share.
4. Words that keep turning up in paired sentences become a small dictionary of this very translation, and step 3 runs again with it.

`sure` tells how much of that dictionary holds in the pairs, less what chance gives; under `SURE` (0.3) the panel says the two hardly match. Measured on whole Gutenberg novels: Hugo in Portuguese and English 0.57, Verne in English and French 0.59, an abridged translation 0.44, the same text twice 0.97, books that have nothing to do with each other 0.15 to 0.25. A novel of 150 000 words takes about 5 s, once. While a book is being transcribed it is paired again every 3000 words; samples under some 2000 words can fall under 0.3 though they match.

## In the reader

- `useEdition.ts` reads the edition and gives its sentences and pairs; `components/EditionPanel.tsx` shows what stands beside the part on the page (`besideOf`), in whole paragraphs. A passage only this edition has is in italics.
- The engine tells the word reached (`onWord`). The panel lights and scrolls by hand, never under the pointer.

## Checking it

`npx vitest run editions` and `node scripts/editions.mjs [folder] [book id]` (docs/mock.md, about 2 min). In the mock, picking any file gives the `edition.json` in the book's folder; `?edition` has it already picked.
