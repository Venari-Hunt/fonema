# Mock mode

`npm run mock` serves the UI at http://localhost:1430 in a plain browser, with `src/dev/mock.ts` standing in for the Rust side. It never touches the installed app: books are read (never written) from `FONEMA_BOOKS` (default `~/Fonema`) through `/mock-books/` (`vite.config.ts`), and every change (place, look, voices) lives only in that page. The look is kept in the browser's localStorage.

- `?open=<book id>` opens the reader on that book; `?screen=settings` or `help` opens that screen (`&log=empty|failed` is Help's log); `?updated` shows the "Updated to" toast; `?fresh` drops the saved look; `?empty` shows an empty library; `?empty&intro` shows the first-run intro (`&adds` lets it add a book); `?setup=running|failed|nogpu` shows a new PC's setup; `?badfile` makes Settings › Import… read a file that isn't Fonema's.
- Headless screenshot (Edge): `msedge --headless=new --mute-audio --window-size=1440,900 --virtual-time-budget=8000 --screenshot=out.png "http://localhost:1430/?open=<id>"`.
- Not mocked: transcription, downloads, updates, voice merging (they return nothing). Real checks of those still run in the app.
- Clicks and screenshots: `node scripts/shot.mjs <url> <out.png> [click=<css>] [wait=<ms>] [key=<Key>] [eval=<js>] [size=<w>x<h>]` (headless Edge over DevTools, muted, autoplay allowed).
- Keyboard-only run of every screen: `node scripts/keys.mjs [folder]` (about 20 s; name runs after the folder to do only those). It fails on a stop without a visible focus, off screen or without a name, and on an Esc that doesn't close the top layer or give the focus back.
- Marks: `node scripts/marks.mjs [folder] [page|panel|library]` (about 20 s each part) makes, changes and removes highlights, notes and bookmarks with a real mouse and keys, and leaves screenshots of every size, layout and light page in the folder. Several copies can run at once.
- Errors: `?fail=<raw text>` makes the first two books failed with it (the first without audio), `?link=<text>` is what a link look-up answers (`?link=ok` finds a book; adding it then fails with a full disk). `?idle=<seconds>` fakes the time since the last input (Still listening?).
