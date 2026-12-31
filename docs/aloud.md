# Reading aloud

A book without audio can be read by a natural voice, made on the PC's graphics card (`src-tauri/src/aloud.rs`, `src-tauri/worker/voice.py`, `src/aloud/`). Right-click the book in the library › Read aloud….

Fonema ships no voice (owner, 2026-12-31). A voice is a short recording, and it comes from one of three places:

- **Record yours:** a text to read, a meter, then the recording to hear before it is kept (`Recorder.tsx`).
- **Use a recording:** any audio or video file with one person talking, picked or dropped on the window. The file is left as it is.
- **Get free voices:** six CC0 voices, 3 MB, from this repository's `voices-*` release.

The window says to use one's own voice or one that may be used. Recordings stay on the PC: nothing uploads them, they are in no book and no settings file, and Delete all my data takes them along.

## Voices

`%LOCALAPPDATA%\com.venari.fonema\voices\<id>\`: `voice.wav` (mono, 24 kHz) and `voice.json` (name, language, words, what is wrong with it). A removed one goes to the Recycle Bin.

- `clip` takes the first 15 seconds of speech, from the first word to a pause, and brings the loudest point to 0.7. Under 4 seconds of speech, or an almost silent recording, is refused with the reason. Noise less than 28 dB under the voice, and clipped sound, are said but allowed: the copy has them too.
- The engine needs the words said in the recording. The transcriber hears them the first time the voice is used (`step`), so what was really said counts, not the text that was to be read. The free ones bring theirs.
- Then `whole` cuts the recording after its last finished sentence. Measured 2026-12-31: a sample that ended in "The old lighthouse…" put "lighthouse" or "house" into 11 of 12 lines; cut one sentence earlier, none. The transcriber writes a period after the last word either way, so a last sentence with a period goes when 6 seconds or more are left. One with "?" or "!" was surely finished and stays: both texts to read end with a question.
- The microphone is recorded as it is: echo cancelling, noise suppression and gain control are for calls, and take away what makes a voice someone's.

## Making a book

`read_aloud` adds a hidden book that `joins` the text, like audio added later ([app.md](app.md), "Audio added later"), with `voice:<id>` for a source. The queue gives it one `step` at a time, so a pause, a game or an update can come between any two:

1. The engine, if it isn't there; the voice's words, if they aren't known.
2. One piece: about 900 letters, a minute of sound, made to one of the `parts\` a book in many files has. What is there after a restart is kept: `pieces` cuts the same text the same way every time.
3. All of it: the pieces become one file. From here it is an audiobook like any other: transcribed for the times of its words, matched to the text, and put into its book.

- `pieces` makes lines of whole sentences up to 280 letters, with a pause after each, a longer one after a paragraph and before a chapter. A longer sentence is cut at a comma. Notes are left out.
- The model sometimes skips words or never stops. `voice.py` knows the shortest and longest time a person takes for a line; a reading outside it is made again, up to three times, and the closest is kept.
- These books come last in the queue: one takes hours, and a link added meanwhile shouldn't wait for it.
- The transcriber and the voice engine don't fit on an 8 GB card together, so one closes before the other starts. The voice engine needs 5.6 GB free and is not started with less: beside a game it doesn't fail, it crawls.
- It isn't played while it is made; the text can be read meanwhile.

## The engine

[Qwen3-TTS 1.7B Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) (Apache-2.0) through [faster-qwen3-tts](https://pypi.org/project/faster-qwen3-tts/) (MIT), in a Python environment of its own, `aloud\` in Fonema's folder: about 8 GB to download, 10 GB on the disk, the first time a book is read aloud. Settings › Transcribing › Read aloud engine folder can name another folder, with `venv\` and `model\` in it (the owner's is `E:\AI\qwen-tts`).

The model's version and files are named in `voice.py`: Hugging Face refused to list them (429) three times on 2026-12-31 while it gave the files themselves.

On an RTX 4060 Ti (8 GB) it makes 1.5 to 1.9 seconds of sound a second (2026-12-31). It needs an NVIDIA card; without one the window says so.

## The free voices

Joe, Kathleen and Mike (American English), Cadu, Faber and Jeff (Brazilian Portuguese), from [Nabu Casa's voice datasets](https://github.com/OHF-Voice/voice-datasets), CC0. A new set is a new release (`voices-2`, a pre-release so the updater never takes it for a version): a zip with `voices.json` (`id`, `name`, `lang`, `words`) and an `<id>.wav` for each; then change `GIVEN` in `aloud.rs`.

## Checking it

- `node scripts/aloud.mjs [folder]` (mock mode, about 40 s) on a folder with a book without audio: `real_text` ([mock.md](mock.md)) makes one from any text. `?voices` has voices from the start (`=new` the engine still to download, `=nogpu`, `=fail`).
- `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored voices_release`: the free voices are there and whole. CI runs it.
- `fresh_aloud` (`aloud.rs`, ignored): the engine as a new PC gets it, then one line read. Before any change to its versions.
- In a real build, because the security policy and the microphone are not in mock mode: `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>` gives it a microphone that reads a file, and `--mute-audio` keeps it quiet.
