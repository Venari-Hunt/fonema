# The PC app

Tauri 2: a Rust core (`src-tauri/src/`) and a React UI (`src/`). The approved mock is the design: `src/styles/mock.css` is its CSS, lifted as is; `src/styles/app.css` holds only what the app adds. Since 2026-12-22 the approved look is the Stark mock `proto/mock-techy-3.html`: `src/styles/stark.css` (loaded last, screens carry the `stark` class) restyles everything on top; every Stark part has a switch in Settings › Look (`shared/look.ts`, `html[data-*]`). Page color (`data-page`: black, graphite, sepia, paper) is the page's `--color-void`; Sepia and Paper also set `data-theme="light"` (the design system's light tokens), with sepia's tones and the light-page accent fixes at the end of `stark.css`. Custom (`data-page="custom"`, `data-accent="custom"`) reads five picked colors (`cPage`, `cPanel`, `cText`, `cMuted`, `cAccent` in the look, set as `--c-*`); light or dark theme follows the background's luminance (`shared/palette.ts`). Cover colors are read from the cover image in `shared/cover.tsx`.

## First-run intro

`first/Intro.tsx` (approved mock: `proto/mock-intro.src.html`, `node proto/build.mjs intro` builds the page). It shows when `introDone` in `settings.json` is false and there are no books; finishing or skipping it sets `introDone`, and so does starting with books. Help › More help › Replay opens it again. The sample's words and times (`first/domain/sample.ts`) are what the engine heard in `first/sample.opus` and are laid out by the reader's `shape()`. The link, file and book text fields are Add book's own (`add/Source.tsx`); a free book is added under its real title because one M4B has none in its tags.

## Books folder

Settings › Sync › Books folder (default `%USERPROFILE%\Fonema`). One folder per book, named from the title:

- `book.json`: title, source, chapters, state (`downloading`, `transcribing`, `ready`, `failed`), how far it is transcribed, voices (name, color, share, first word for "Hear"), place (`position`, the audio's), where Read mode left off (`readAt`, 0 = none), marks (bookmarks and highlights: time, copy of the words, label, note; `src-tauri/src/marks.rs`, found on the page again by `src/reader/domain/marks.ts`), show-names choice.
- `audio.<ext>`: the downloaded or copied audio; the reader plays it through Tauri's asset protocol. Smaller audio (`compress.rs`, Settings › Storage, on by default) re-encodes it once to `audio.opus` (Ogg Opus, 24 kbps mono by default; 32 and up keep stereo) after the book is transcribed: low CPU priority, never while a game runs, skipped when the audio is Opus or already near the target bitrate. The new file must match the old length within 0.5 s (measured: 3 ms, timing offset 3.7 ms), then `book.audio` points to it, an open reader moves to it at the same second, and the old file is deleted 20 s later (or at the next start, if the reader still held it). Transcription cuts its own 16 kHz pieces, so it never hears the difference.
- `words.json`: every word as `[text, start, end, voice]`, times in seconds from the start of the book.
- `voices.prints.json`: one centroid per voice, to keep voices the same across pieces.
- `voices.hints.json`: what the owner taught: merges (with the stretches of words each moved, so a merge can be split again, also for pieces heard after it) and pairs called different.
- `book.<ext>`: the book text, if added (EPUB, PDF with real text, or TXT). When the transcript is done its words replace the heard ones in `words.json`, keeping their timing and voices; the heard words stay in `words.heard.json` so a new text can be matched again. `words.guessed.json` keeps what the match knows: guessed timing, paragraphs, printed pages, `runs`, which word here is which word of the book, and `notes`, the footnote numbers (`[word it stands after, which note, what it reads]`).
- `page\`: an EPUB's own look (`epub.rs`), for the Book page layout: `doc.json` (every page's elements, classes and style sheets, cleaned; words marked in the text) and the pictures and fonts it uses. Made again by each match, and at the next start when `epub::LOOK_V` changes. Fonts the publisher scrambled (IDPF or Adobe way) are saved unscrambled (`scrambled.rs`).

Removing a book puts an empty file named after it in `.removed\` (in the books folder), which hides the book at once; its folder then goes to the Recycle Bin and the mark goes away. Nothing in the book's folder changes, so a restored folder is a normal book again at the next start.

Every write to `book.json` goes through `jobs::update_book` (one lock, read fresh, write atomically, emit a `book` event), so the queue and the UI never overwrite each other.

## Transcription queue

`jobs::run` is one background thread. Oldest book first: download (through `links.rs`: an audio-file link by `direct.rs`, anything else by `ytdlp.rs`) or copy the file, probe it (ffprobe: length, M4B chapters), then pieces: 4 min first, 20 min after. Each piece is cut to a 16 kHz mono WAV by FFmpeg and sent to the Python worker, which stays loaded and is dropped after a minute idle or while a game runs (frees ~7 GB of graphics memory). Words that start in the last 1.5 s of a piece are dropped and the next piece starts after the last kept word, so no word is cut in half. Two failures in a row mark the book failed; "Try again" in the Library resumes it.

The GPU pauses while a game from `busy.rs` runs (Settings › Transcribing › Graphics card).

**Links** (`links.rs`): a source answers three calls, `can` (from the link's text, no network), `probe` (title, author, length, chapters) and `download`. The first source that takes a link gets it. Sources take and give plain data and nothing outside `links.rs` names one for a link, so yt-dlp can move to a separate plugin program later.

**Podcasts** (`feed.rs`; approved mock: `proto/mock-podcast.src.html`): `links::probe` answers a show's feed or Apple Podcasts page with `Found.show`, its episodes to pick from. An address doesn't say it is a feed, so any link that is no audio file and not YouTube is read first, for its first 4 KB; what isn't RSS goes on to yt-dlp. A name goes to Apple's free directory (`find_shows`, no account, about 20 questions a minute), only on the button or Enter. An episode is a book with the show as author; its `ext` (audio type, from the feed) sends it to `direct.rs` whatever its address ends in, and its `art` becomes the cover after the download. Several added at once get rising `createdAt`, so the queue keeps the list's order. Everything in a feed is a stranger's text: `feed.rs` lets out plain text and http(s) addresses only, and pictures reach the window as `data:` addresses. On the screen: `add/Shows.tsx`, rules in `add/domain/shows.ts`. Read 2026-12-24: The Daily, 3,078 episodes and 21 MB, in 3 s.

**Audio-file links** (`direct.rs`): Windows' curl reads and Fonema writes `audio.<ext>.part`, so closing Fonema ends the download. The server's ETag or Last-Modified is kept beside it (`….tag.part`): the next try asks only for the rest, and starts over when the file changed or the server can't send parts. Five tries in a row without a new byte end it; what came stays for Try again.

## Reader

- `reader/domain/shape.ts`: lays words out like code (sentence per statement, clauses stepped in, voice changes start a line), flags words that flip the meaning, bolds names. It also says where paragraphs open (`para`: another voice or quoted speaker at a sentence start, a long breath, or 120 words), for the Paragraphs layout (`layout: "book"`), which is the same lines run together by CSS. A matched EPUB or TXT brings its own paragraphs, which win: `align.rs` keeps them as `paras` in `words.guessed.json` (word numbers, valid while `n` is the word count). Books matched before that are matched again once, when Fonema starts (`match_old_books`). Blocks end where a paragraph does. Tested in `shape.test.ts`.
- Book page (`layout: "page"`; without an EPUB it shows as Paragraphs): `domain/page.ts` picks the part's paragraphs from `doc.json` and numbers their words as heard; words said but not in the book get a line of their own, and long parts the audio skips are left out. `bookCss.ts` and `domain/pageCss.ts` turn the book's style sheets into ones that hold only inside `.bk-page`: an allow-list of properties (no colors, no placing), names marked `bk-`, lengths that follow the text size. `components/BookPage.tsx` draws it with each word in an `x-w` element, which no book's rule can name; `dropCaps.ts` fits big first letters. `scripts/bookpage.mjs` compares every word's place with the raw EPUB (2026-12-23: five of seven books exact, Dune 3 of 9,076 words off by a line wrap, a Gutenberg book 3%, mostly its licence box).
- Footnotes (approved mock: `proto/mock-notes.src.html`): `notes.rs` finds them by `epub:type` or `role`, or by a raised or short link whose target links back. In `doc.json` an element then says `ref` (a number in the text, and which note it opens), `frame` (what stands around one), `note` (a paragraph of that note) or `back` (the note's own number, its arrow). A number is no word. The words of notes are left out when the text is matched; `align.rs` looks for each note in what is left of the audio (`told`) and puts one that is read where it is heard. `components/Lines.tsx` draws the numbers from `notes` in `words.guessed.json`, the Book page draws the book's own; `drawPart` takes notes off the page, except those heard. `components/NotePop.tsx` shows one (`noteOf` in `domain/page.ts`), and `engine.wait` and `goOn` hold the audio meanwhile. Checked by `scripts/notes.mjs`.
- `reader/engine.ts`: drives playback on the DOM directly, touching only the words that change (glow, bright set, follow, glide, One word, pause on mouse). React renders one chapter at a time; lines are grouped in blocks with `content-visibility: auto`, so positions use `topIn()` (the blocks are offset parents).
- Verse numbers (`verses.rs`): a number alone at a line's start or end is no word when a run of them counts the lines by one step (5 to 10 = five lines). Three in a row make a run, two when the first is the step itself; a short poem's lone "5" counts when the rest of the book prints them with the same tag and class. Checked 2026-12-24 on The Waste Land (43 of 43), Beowulf and Chaucer from Project Gutenberg (607 and 3,652), and two Sherlock Holmes books (none taken).
- Page number: `pages` in `words.guessed.json` is the word each printed page starts at; `pageAt` looks a word up. The engine tells React only when the page changes (`onPage`); Read mode uses its place's first word. `pagesEst` (an EPUB without page marks, 300 words a page) is always shown as "About page". The number is a button that takes a page to go to (approved mock: `proto/mock-page.src.html`; `components/PageNo.tsx`, `findPage` in `domain/page.ts`): a number with nothing in the audio goes to the nearest page before it. Pages exist only once the whole book is transcribed and matched, so every page shown can be reached. In Read mode `onChapterNeeded` is ignored: the part on screen is the reader's, not the audio's.
- Listen and Read share one place: Read mode opens on the line heard last, or on `readAt` when that is more than 15 s ahead of the audio; its place (the line 30% down the view) is saved as `readAt`. In Listen, a `readAt` still ahead shows the "You read ahead" note (Continue there, or x to drop it); it is cleared once the audio reaches it. In Read mode the engine never follows the audio, so a landing piece leaves the page where you scrolled. Chapterless books list their 30-minute parts in the rail; a long chapter lists its parts under it.
- Marks (approved mock: `proto/mock-marks.src.html`): `reader/useMarks.tsx` holds what makes and changes them (selection bar, H, MARK tap or hold, keys 1-9, the right-click menu, Undo). `domain/marks.ts` finds each saved mark on the page again and says what every line draws (`place`, `drawMarks`); `components/Lines.tsx` draws it, and `marksDom.ts` puts the notes in the margin when it is wide enough. A highlight that covers others replaces them and takes their notes. While words are selected or the bar is open the page stands still (`engine.still`) and the audio goes on.
- Labels (the colors and their meaning) are one list for every book (`shared/labels.ts`), saved in `settings.json` by `set_labels` only: `set_settings` always keeps the current ones, because a screen may hold older settings. A mark keeps the id of its label when the label is removed (drawn in the accent, “No label”), so Undo gives it back; ids are never used again.
- The Marks panel (`components/MarksPanel.tsx`) stays open beside the text; `domain/markList.ts` finds, filters and groups the marks, and `domain/markdown.ts` writes the ones shown as Markdown (to the clipboard, or a file through `save_text`). The library's find box looks through every book's marks with `findMarks`; a click opens the book there (`at`), and since that moves its place, a toast offers the way back.
- Reading look (`shared/look.ts`) is one store: the reader's panel and Settings › Reading edit the same values, saved in `settings.json`.

## Help

`help/` (approved mock: `proto/mock-help.src.html`, `node proto/build.mjs help` builds the page), beside Settings in the top row. Its texts are written down in `help/domain/`, so three changes have a second half:

- a new or changed key goes in `domain/shortcuts.ts` too (the sheet that `?` or Ctrl / opens on any screen);
- a new library, tool or model goes in `domain/credits.ts` and THIRD_PARTY_NOTICES.md (a test compares the links);
- a CHANGELOG.md line is read by users under What's new: write it for them, or start it with `Internal: ` to leave it out. What stands before the first ": " or ". " is its title. The file is built into the app.

**Tell us** makes a message (the words, version, Windows, graphics card, last 50 log lines) to copy or to open as a prefilled GitHub issue; Fonema never sends it. Someone without a GitHub account is pointed to the owner's Discord name (`DISCORD` in `domain/message.ts`). A link holds about 2,000 characters, so the issue gets the newest log lines that fit (`domain/message.ts`).

**The log** (`src-tauri/src/log.rs`) is `logs\fonema.log` in Fonema's local folder, 256 KB plus one older file. It can end up in a public issue, so it never holds a book title, link, file path or Windows user name: write a book's line with `log::book` (a short code stands for the title) and anything else with `log::line`; both clean raw errors.

Links open in the browser through `open_link` (https only). A plain `<a href>` would load the site inside Fonema's window.

## Errors and the keyboard

- Every error on screen goes through `plain()` (`shared/errors.ts`, tested): Rust sends plain words, and a raw text (a Windows error, a Python or yt-dlp line) becomes its cause and what to do, by the `os error` number since Windows writes in the PC's language. The raw text stays as the hover title. Rust may send it itself on a second line. Never show `String(e)`.
- Offline is told from a dead site in `links.rs` (`no_answer_words`, then `online()`, asked only after a failure). Add book looks the link up again by itself when the connection is back.
- A failed book shows why and Try again (`shared/FailNote.tsx`) on the library's big book, under its row in the list, and in the reader.
- Dialogs in `.overlay` use `useModal` and popovers `useReturnFocus` (`shared/focus.ts`): Tab stays in, Esc closes the top layer, the opener gets the focus back (popovers only for the keyboard, so Space still plays after a mouse click). Rows of radio choices use `Radios` (`shared/ui.tsx`).
- Check it with `node scripts/keys.mjs` (docs/mock.md) after adding a control.

## Privacy and settings

Settings › Privacy (`settings/Privacy.tsx`, `data.rs`). Its text lists every place data is kept and every site Fonema contacts: a change that stores something new or calls a new site updates it too.

- **Settings file**: `{ app: "Fonema", kind: "settings", format: 1, saved, settings: {…}, look: {…} }` (`settings/domain/transfer.ts`). `settings` holds `startDefault`, `pauseForGames`, `autoUpdate`, `rememberWindow`, `compressAudio`, `compressKbps`; `look` is the whole look store; `labels` (optional) the reader's labels: the file's win on import, and labels only this PC has stay. Folders and `cookiesFrom` are left out on purpose. Import skips values it doesn't know or can't use, and refuses a higher `format`.
- **Reset per section**: `settings/domain/sections.ts` lists what each section's Reset puts back. A new setting goes in its section there.
- **Delete all my data** (`delete_all_data`): marks every book removed, sends `settings.json` to the Recycle Bin, writes the defaults (folder choices kept), then bins the book folders in the background, trying again while a file is busy.

## YouTube

YouTube sometimes asks a PC to sign in ("not a bot"). Settings › Sources › YouTube login lets yt-dlp borrow a browser's login (`--cookies-from-browser`); it is off until the owner picks a browser.

## Checking the app (Claude)

Always muted: see CONTRIBUTING, "Driving the app for checks". `window.__TAURI_INTERNALS__.invoke` reaches the Rust commands from CDP, for adding test books without the file dialog.
