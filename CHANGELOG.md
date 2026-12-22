# Changelog

Newest first.

## 2026-12-22

- yt-dlp comes by itself: on a PC without it, the first link downloads the latest official yt-dlp.exe into Fonema's own folder and goes on. Settings › Sources shows its version with Get yt-dlp or Update, and Add book's "yt-dlp is missing" error has a Get yt-dlp button. Tested: real download (2026.12.12) with Windows' curl.
- Library: the big cover no longer sits on Voices and Matched at in-between widths (1106 px did it). The hero now hides its cover when its own width is under 800 px, and shrinks the readouts under 600 px, whatever the window size.
- Narrow and tall windows look right: under 1100 px the side panel hides (it used to wrap under the text and cut the page in half), the top bar shortens only the book title, the library drops the big cover and tightens its readouts, and the player row keeps its keys clear of Speed and Left. The library player row is back to full height.
- Player keys: labels sit 8 px under their key at a readable size, keys spaced wider. Scrollbars: thin, no arrows, shown only while you hover the area that scrolls, and they never shift the layout.
- Voices you can correct from the reader: click a voice name and pick "Same reader as" any other voice, or answer a "Sounds like" offer with Same reader or Different. A merged voice is listed under the voice it joined, with "These are different" to split it back out with exactly its words. Fonema learns from it: after your first merge, voices at least as alike as the least alike pair you merged (never under 50%, always above pairs you called different) join on their own, now and in every later piece, and can be split the same way. Voices you named are never joined for you.
- No more hitch while a book transcribes: each new piece used to reshape the whole book and redraw the page (Dune: ~260 ms frozen per piece). Now only the new words are shaped (~2 ms) and the part on screen redraws only if its own lines changed; measured in the app with Dune's words: no task over 50 ms when a piece lands.
- "Book ready" moment: when a book finishes transcribing while you read (or are in Settings), a toast says so above the player for 10 s (hover holds it): "This book is ready" for the open book, or "Book ready · Dune · all 49 chapters transcribed" with Open for another. A yellow light, never a check, so ready never reads as heard. In the library the row's NEW tag carries it.
- Updates come from GitHub now: every change to master builds a signed release in CI, and Fonema installs it by itself (at start, or Restart to update in Settings › Updates). The PC-side build task, build copy and uninstall hook are gone.
- Uninstalling Fonema from Windows' Apps list now also removes the hourly update task and its build copy; nothing else to clean up.
- Fonema installs on this PC and keeps itself current: every hour (and at sign-in) `scripts/update.ps1` builds the latest master and installs it while the app is closed; settings and books stay. Settings › Updates shows the version, an Update by itself switch, Check now, and Restart to update when a new version is ready.
- The Stark look (proto/mock-techy-3.html, approved 2026-12-21) on every screen: pure black with a faint wash of the book cover's color, logo and nav with lights, find box (Ctrl K; paste a link and press Enter to add it). Library: the book you read last as a huge title with Heard, Left, Voices and Matched readouts, a chapter ruler and Resume (opens and plays); the book list on the right with covers (generated ones for books without), heard % or state, and a dot grid of the whole library heard; a player row with a labeled Play key and the engine readout (what the GPU does, queue, GPU name). Reader: mono chapter rail, the spoken word in yellow, a side panel with the cover, chapter time, book %, the voices in this part (click to rename) and the match; labeled keys (-15S, PLAY, +15S, MARK), progress on the player's top edge, speed and time left. Settings and Add book in the same style.
- Settings › Look: a switch or slider for every new part (covers, cover color strength, title size, chapter ruler, library dots, nav lights, key labels, engine readout, side panel). The text font now starts as mono, like the mock.

## 2026-12-21

- Misheard names left outside the book match take the book's spelling when the book uses that name at least 3 times (Harkonans → Harkonnens, Irolan → Irulan, Muadib → Muad’Dib; 9 fixes on Dune, where only 127 of 175,109 shown words were still as heard).
- Window buttons are the Windows ones: minimize line, maximize square (restore when maximized), close X with the red hover, full bar height so they line up with the app name.
- EPUB book text now gives the book its title, author, cover (in the library) and table of contents (chapters timed on the audio). Matching keeps every solid stretch, not only the longest, so audio that skips a page no longer leaves the opening as heard. Dune (21 h): 90% matched, 49 chapters, only the first 71 words stay as heard (was 10,116). Re-adding the book's own EPUB works.
- PC app v1 (Tauri 2) to the approved mock: Library with Continue, Add book (link or audio file, book text, language, voices, when to start), First open (name and color voices, hear them, start past an intro chapter), Reader (codeshape lines, glow, bright words, Focus mode, One word with pause on mouse, Read mode, find, bookmarks, chapters rail with transcription progress), Settings (Reading look, speakers, transcribing, YouTube login, books folder).
- Background queue: download or copy, then GPU transcription in pieces while you listen; voices kept across pieces; pauses while a game runs.
- Brazilian Portuguese tested: good (docs/transcription.md).
- Settings › Speakers: Merge two voices, when one reader was split in two (words move, the reader reloads, later pieces follow).
- Book text matching: an EPUB or TXT (added with the book, or later in Settings › Book text) replaces the heard words with the book's own spelling, names and punctuation, keeping the timing and voices. Holmes stories 1-4 (3 h 42 min) matched 92% of its words in under a second; intros the book lacks stay as heard.
- PDF book text: PDFs with real text are matched too (lines rejoined, page numbers dropped); a scanned PDF says so and keeps the transcript. Sign of the Four chapter 2 from a PDF: 96% matched.
- Time left is measured: each book records its real transcription speed (289× real time on the 3 h 42 min test book), and Add book estimates from the books before it, instead of a fixed 10× guess that said 22 min for a 1-min job.
- Add book: the link field turns red on an error and every error says what to do next; direct audio-file links skip yt-dlp (about 7 s faster) and get one retry; a slow site shows "still looking".
- Library: a More menu on each book with Remove book (asks first; the files go to the Recycle Bin).
- Voice detection: when the detector splits one reader into two speakers inside a 20-minute piece, both now map to the same book voice if they are at least 60% alike. Before, the second one became a new voice: in Dune, voice 5 was the narrator at 94% alike, which is why narrator lines showed under another name.
- Voice editor: "Sounds like Narrator · 94% alike" with a one-click merge, for voices already split; and the names the text gives the voice ("said Jessica" next to it, 13×) as one-click suggestions. On Dune it found Jessica (3×) and Paul (3×) for their voices.
- Lag: a long chapter shows in 30-minute parts ("part 2 of 43"; Read mode has Earlier part and Next part buttons, Listen moves on by itself). The 21 h Dune book had 175k words on the page; now about 4k, it opens in 1.0 s instead of 3.7 s, and the main thread is 18% busy while playing instead of nearly all the time. The text no longer re-renders each time the place is saved (66 ms every 5 s), the glow trail updates 30 times a second instead of every frame, and the player writes its clock and bar only when they change.
- Right-click menus. Reader: play from this word or line, bookmark or copy the line, copy a selection, find the word, rename or recolor the voice, add or change the book text, Reading look. Library: open, add or change book text, remove (the More button shows the same menu).
- Voices: click a voice name (line label, player, One word) to rename it or pick its color, right there.
- Book text after transcribing: add an EPUB, PDF or TXT from either right-click menu, not only from Settings.
- Glow: passed words no longer keep glowing. WebView2 left finished glow animations stuck at 85%; the engine now fades the trail itself, and a re-rendered chapter clears its old lit words.
- Asleep (Hide edges): the window and the text's card fade to pure black, the text slides to the window's center, and the title bar and scrollbar fade too; a mouse move brings the layout back.
- Words that flip the meaning (not, never…) dim with their line like every other word and change only their color.
- YouTube links: the browser login (Settings › Sources) is used only when YouTube asks for one. Sent on every link, it made YouTube offer fewer formats and failed with "video isn't available" on videos that download fine signed out; that error now says to update yt-dlp.
- Library search: the magnifier opens a field that filters by title, author or site; Esc closes it and puts focus back on the magnifier.
- Transcribing paused for a game: the library and the chapters rail name the game and offer Start anyway.
- Every slider shows its value in its unit (%, px, s, words), in a fixed-width slot so the tracks line up; Settings drops the one-option Engine dropdown.
- Small windows: library sections no longer squeeze, dialogs sit higher and scroll, narrower chapters rail under 1100 px.

- Transcription prototype: `proto/transcribe/run.py` (dialogrs on CUDA), words with timing and speakers; results in `docs/transcription.md`.

- Project created.
