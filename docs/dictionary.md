# The meaning of words

Select up to five words, or right-click one, and pick Meaning of “…”. In One word, right-click the word; with the keyboard, the Menu key has the word being heard. The meaning opens beside the word (`src/reader/components/MeaningPop.tsx`) the way a footnote does: the audio waits, and Esc, a click elsewhere or a scroll closes it and plays on.

## What it shows

In this order (Dudu, 2026-12-28): the word and how it is said; then, for each word class, its meanings, each with a sentence that uses it, and where the word comes from; last, up to six expressions with the word, each with its own meaning and, when Wiktionary tells it, its origin ("one-horse town").

## The files

Two dictionaries, for Portuguese and for English books, made from [Wiktionary](https://www.wiktionary.org) (CC BY-SA 4.0) through the [Wiktextract](https://kaikki.org) extracts. Nothing is asked of a server when a word is looked up.

- `scripts/dictionary.mjs` reads the extracts of the Portuguese and the English Wiktionary (several GB, streamed) and writes one text file per language: lines sorted by the bytes of the lowercase word, `word<tab>[entries]`. An entry has the part of speech, short meanings with the kinds of use worth telling (archaic, slang…), the word it is a form of, how it is said, and for English words a few in Portuguese. Since `dictionary-2` also an example for up to four of its meanings (`x`), its origin (`o`, once when several entries share it) and, in the word's first entry, its expressions (`e`). A word only the other Wiktionary has gets its entry from there, marked with that language (`l`).
- Expressions: the Portuguese Wiktionary lists them on the word's own page; those with a page of their own come first, since its list is alphabetical. For English, every idiom, proverb and phrase is put under each word in it, and the ones translated into the most languages come first: Wiktionary has hundreds for "horse", and most are used by nobody.
- To try a change without the several GB: put a few lines of the extracts in a folder, under the same file names, and run `FONEMA_DICT_SOURCES=<folder> node scripts/dictionary.mjs <out>`. One word's lines: `https://kaikki.org/dictionary/English/meaning/h/ho/horse.jsonl`.
- `.github/workflows/dictionary.yml` runs it on GitHub for a tag `dictionary-<n>` (about 2 min) and puts `dictionary-pt.zip` (10.7 MB, 79 MB unpacked, 590 000 words) and `dictionary-en.zip` (58.7 MB, 213 MB unpacked, 1.36 million words) in a release of that name. A pull request that changes the script builds them as well and releases nothing: the two zips are the run's artifacts for a week. `scripts/dictionary-check.mjs` stops a build whose files lost words, order, or the examples, origins and expressions. It is a prerelease, so the updater's "latest" stays the app.
- Newer files: push the next tag, wait for the release, then raise `VERSION` in `src-tauri/src/dictionary.rs`. The next look-up offers the download again, and the old file goes once the new one is there. If the sizes changed, change `WEIGHS` in `src/shared/dictionary.ts`.

## In the app

- `src-tauri/src/dictionary.rs`: downloads a file into `dictionary/` of Fonema's own folder the first time a meaning is asked for (never by itself), removes it, and looks words up by halving the file: about twenty short reads, nothing kept in memory.
- `src/reader/domain/meaning.ts`: which dictionary a book needs (its language, or, on "auto", the small words in its text; a book in another language has no Meaning row), what a word may be written as in the dictionary (`fazê-lo` → `fazer`, `Holmes's` → `Holmes`), and the look-up: the whole phrase first, else each word, each with the word it is a form of.
- `src/shared/dictionary.ts`: which dictionaries are here and the download on its way, shared by the popover and Settings › Dictionaries, so it goes on when the popover closes.

## Checking it

`node scripts/meaning.mjs [folder]` (docs/mock.md, about 35 s) and `npx vitest run meaning`. The mock's words are `src/dev/dictionary.json`: those of the start of The Sign of the Four, chapter 2, and of Dom Casmurro. The real download: `cargo test -- --ignored dictionary_release`.
