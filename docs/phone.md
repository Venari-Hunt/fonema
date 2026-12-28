# The Android app

The same app as the PC's, in Tauri's Android shell: it plays and reads books the PC made, and never transcribes. State 2026-12-25: tried in an emulator and, as a trial, on one real phone; no store, the package is on the releases page.

## Books come through a shared folder

- The books folder is `/storage/emulated/0/Fonema`, an ordinary folder that Syncthing (or anything like it) keeps the same as the PC's. Android opens such a folder to an app only with "Allow access to manage all files" (`MANAGE_EXTERNAL_STORAGE`), so the first screen asks for it (`src/first/PhoneFiles.tsx`). Google Play allows that permission to few kinds of app: a store release would need another way (picking the folder through Android's own picker).
- **One writer per file.** Two devices writing one file leave conflict copies in the folder. So the phone never writes `book.json`: each device writes `place.<device>.json` beside the book (`src-tauri/src/place.rs`), the phone's player writes `place.<device>.player.json`, everyone reads them all, and the newest wins. A device's name is "pc" or "phone" and six characters, kept in its settings folder.
- A place in a book without audio carries `text`: once its audio comes in (docs/app.md, "Audio added later") that time names no place in it, and is skipped.
- On the screen: a held word's menu highlights its sentence or bookmarks its line with the label used last (each device remembers its own); a mark opens in the PC's bar, as a sheet from below. Labels, links and drawings are made on the PC. `scripts/phone-marks.mjs` checks it.
- Coming back to a paused book goes to a newer place from the other device, and says so with a way back (`elsewhere` in `Reader.tsx`).
- Marks made, changed or removed on the phone go to `marks.<device>.json` (`src-tauri/src/mark_files.rs`), each with the time of the act. Reading a book puts `book.json` and these files together, and the newest act on a mark wins. The PC's next save of `book.json` holds them all, and the phone lets go of what it sees there. `book.json` remembers removals (`gone`) for as long as a device's file holds the mark, and for 90 days after that, so it doesn't come back. A mark made on the phone in a book without audio, while the PC was putting its audio in, stays in the phone's file unseen: its time names no place in the audio.
- Voice names, book text and the other edition are the PC's to change; the phone shows them. The labels of marks are settings of the PC, so it leaves a copy in the books folder (`labels.json`).
- What only the PC may do is refused in Rust as well (`PC_ONLY` in `lib.rs`): a book deleted on the phone would be deleted on the PC by the sync.

## Sound

A web page sleeps when the screen goes off, so the sound is not an `<audio>` there. `PlaybackService.kt` (Media3) plays the file, holds the lock-screen controls (Play and steps of 15 s; what moves far in one touch is kept from everything but our own page, `LEAPS`), writes the place every 30 s and at each pause, and runs the sleep timer. `PhonePlugin.kt` is the bridge, and `PhoneSound` (`src/shared/phone.ts`) stands where the reader has an `<audio>`: between the service's answers it counts the time itself, frame by frame, and a small difference is drawn closer instead of jumped.

The glow keeps up with the voice in two steps (owner, 2026-12-27: it was a little late, on the phone only). Every answer says when its place was read (`at`), and the page adds the time it took to arrive: before, the glow trailed the voice by that much, always. The place comes from the player itself (`PlaybackService.itself`) and not from the controller's copy, and the first sound after a start or a jump tells it once more (`heard`). Then `engine.ts` lights each word a little early, by what this phone takes to show it (`lead`: the work of a frame that lights a word, measured while it plays, and two frames on their way to the screen; 120 ms at most). Bluetooth headphones are still the reader's own Glow timing.

The app ends when it is swiped away from the recent apps, and Back on the library puts it behind the others instead of closing the window: a process that outlives its window comes back with an empty page (tauri#15671). Tauri ends the process with its window, by an `exit()` that can crash a drawing or sound thread still at work, and Android then also closes a window opened meanwhile; so once the window is closed for good the app stops its player and ends the process itself, at once (`PlaybackService.end`). The place is written as the window starts to go (`MainActivity.onDestroy`). Android then may start the player again by itself, only to tell it about the swipe: by that time the app can be open again, and that window has to stay (`onTaskRemoved`).

## Screens

`isPhone` (`src/shared/phone.ts`) is the one switch; it puts `data-phone` on `<html>`, and `src/styles/phone.css` (last of the stylesheets) holds everything that looks different. The app itself keeps clear of the system bars and colors them as the page (`frame()` in `PhonePlugin.kt`), so the page needs no safe areas. Back closes what is on top, as Esc does (`src/shared/back.ts`). After 4 s without a touch the edges fade while a book plays; the first tap only brings them back (a notice stays in sight, so its buttons work at once).

On its side while you listen, the phone shows the layout of Settings › Phone on its side (`sideways` in `look.ts`; One word at first, owner, 2026-12-27). Nothing is saved by turning: `onSide` puts that layout over the kept one, and everything that asks for the look gets the one on screen. A layout picked in the reader's look panel while the phone lies there is kept for its side. Read mode, a keyboard that leaves the page low, and tablets don't count (`useLying` in `phone.ts`).

## How it is checked

- `npm run mock` with `?phone` and a phone's window (`docs/mock.md`): every screen, with a page's `<audio>` for the service.
- The workflow "Phone" (`.github/workflows/phone.yml`) builds the app on every pull request that touches it and runs `scripts/phone.mjs` in an emulator: a book of 100,000 words, the glow against the player's own time (and how many ms each word lights before or after it), a jump, the phone turned on its side, the screen off, the place files both ways, the sleep timer, Back, a real long press, swiped away, a book before its audio, a new version by hand and at night. Its pictures are an artifact of the run.
- The package for a real phone comes with every release, signed with our own key, and updates itself (`docs/updates.md`, "The phone"). It is shrunk, which can break what a debug build does well, so its twin for the emulator is tried as a hand would before it goes out (`scripts/phone-release.mjs`). To have it from a branch, run the workflow "Release" by hand on it: it publishes nothing and leaves the package as the artifact `phone`.
- This PC has no Android tools. `src-tauri/gen/android` was made on GitHub and is kept in the repo with our changes: never run `tauri android init` over it.
- An emulator says nothing about smoothness, Bluetooth delay, battery or how it feels in a hand: that is the owner's phone, and only after asking.
