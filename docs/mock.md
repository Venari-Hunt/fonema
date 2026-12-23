# Mock mode

`npm run mock` serves the UI at http://localhost:1430 in a plain browser, with `src/dev/mock.ts` standing in for the Rust side. It never touches the installed app: books are read (never written) from `FONEMA_BOOKS` (default `~/Fonema`) through `/mock-books/` (`vite.config.ts`), and every change (place, look, voices) lives only in that page. The look is kept in the browser's localStorage.

- `?open=<book id>` opens the reader on that book; `?screen=settings` opens Settings; `?fresh` drops the saved look; `?empty` shows an empty library; `?setup=running|failed|nogpu` shows a new PC's setup; `?badfile` makes Settings › Import… read a file that isn't Fonema's.
- Headless screenshot (Edge): `msedge --headless=new --mute-audio --window-size=1440,900 --virtual-time-budget=8000 --screenshot=out.png "http://localhost:1430/?open=<id>"`.
- Not mocked: transcription, downloads, updates, voice merging (they return nothing). Real checks of those still run in the app.
- Clicks and screenshots: `node scripts/shot.mjs <url> <out.png> [click=<css>] [wait=<ms>] [key=<Key>] [eval=<js>] [size=<w>x<h>]` (headless Edge over DevTools, muted, autoplay allowed). `?idle=<seconds>` fakes the time since the last input (Still listening?).
