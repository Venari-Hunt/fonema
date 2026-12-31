import { Channel, invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { DictLang, Entry } from '../reader/domain/meaning';
import type { Paired } from '../reader/domain/editions';
import type { Doc, Runs } from '../reader/domain/page';
import { isPhone, phone } from './phone';

export type Chapter = { title: string; start: number };
/** A bookmark, a highlight or a drawing (src-tauri/src/marks.rs). Anchored by time, with a copy of its words; label = one of the reader's, '' = none.
 * ink: a drawing's strokes (reader/domain/ink.ts). links: marks it is linked to, here or in other books (reader/domain/links.ts). */
export type Mark = { id: string; kind: 'bookmark' | 'highlight' | 'ink'; t0: number; t1: number; label: string; note: string; text: string; made: number; ink?: string[]; links?: string[]; /** when it last changed, in ms; the app writes it */ edited?: number };
/** One file of a book that comes as one per chapter. */
export type Part = { title: string; url: string; ext: string; duration: number };
export type Voice = { name: string; color: string; secs: number; sample: number; mergedInto: number | null };
export type Status = 'downloading' | 'waiting' | 'transcribing' | 'ready' | 'failed';
/** One line of a book's diary (src-tauri/src/diary.rs): it was finished then, or was being read, `at` percent in. */
export type DiaryEntry = { id: number; /** seconds since 1970 */ on: number; done: boolean; at: number; /** read before */ again: boolean; grade: number; text: string };

export type Book = {
  id: string; title: string; author: string; site: string; source: string; audio: string; textFile: string;
  /** a book to read, with no audio: its times are made up, one length for every word, so no screen shows them (shared/where.ts) */
  textOnly?: boolean;
  /** audio on its way into a book that had none: that book's id (src-tauri/src/joining.rs). It is no book to show until then */
  joins?: string;
  /** the files it was put together from (src-tauri/src/parts.rs); a book that is one file has none */
  parts?: Part[];
  duration: number; chapters: Chapter[]; language: string; findSpeakers: boolean; waitAll: boolean;
  status: Status; error: string; progress: number; transcribedTo: number; voices: Voice[];
  showNames: 'change' | 'every' | 'never'; layout: string; firstOpened: boolean; startAt: number; position: number;
  /** where Read mode left off (the place line's start, seconds); 0 = none */
  readAt: number;
  /** the speed it is read at; none until it was opened once (`speed` is the transcription's) */
  rate?: number;
  /** bookmarks, highlights and drawings, in book order */
  marks: Mark[]; openedAt: number; createdAt: number; tone: string;
  /** what was changed by hand: a book text matched later leaves it (src-tauri/src/details.rs) */
  edited?: ('title' | 'author' | 'cover')[];
  /** the collection it is kept in, by name (library/domain/collections.ts) */
  collection?: string;
  /** its tags, without the "#" (library/domain/order.ts) */
  tags?: string[];
  /** true: read to its end once, or marked so by hand; false: "not finished" said at its end (src-tauri/src/library.rs) */
  finished?: boolean;
  /** the reader's stars, in halves (1 to 10), the heart, and the diary, oldest line first */
  grade?: number;
  liked?: boolean;
  diary?: DiaryEntry[];
  /** the title of the other edition read beside it (reader/components/EditionPanel.tsx) */
  edition?: string;
  /** cover image file name in the book's folder, empty when the book text had none */
  cover: string;
  /** book text match: share of its words heard (0 = not matched yet), or why it didn't match */
  textShare: number; textNote: string;
  /** measured seconds of audio per second of work, 0 until the first piece */
  speed: number;
  /** the audio was made smaller once (compress.rs), and the bytes that saved */
  compressed: boolean; audioSaved: number;
};
/** text, start, end, voice index */
export type RawWord = [string, number, number, number];
/** The book text match beside the words. n: the word count it belongs to; ranges: words whose timing it guessed; paras: words
 * the book's paragraphs start at; runs: which words are the book's; pages: the word each printed page starts at and its name
 * (pagesEst: counted, the EPUB doesn't say); look: 0 without an EPUB; notes: the numbers of its notes, each with the word it stands
 * after, which note it opens (doc.json) and what it reads. The last five are missing in older matches. */
export type Guessed = { n: number; ranges: [number, number][]; paras?: number[]; runs?: Runs; pages?: [number, string][]; pagesEst?: boolean; look?: number; notes?: [number, number, string][] };
export type SetupStatus = { gpu: string; ytdlp: boolean; ffmpeg: boolean; engine: boolean; models: boolean; running: boolean };
export type Tool = { version: string; own: boolean };
/** A book file on its own: what it would be added as. */
export type FoundText = { title: string; author: string; words: number; chapters: number };
/** One of many files to add, as looked into (src-tauri/src/many.rs). title, author, album: the file's own, '' when it has none; track and
 * disc 0 = not told; duration: an audio's, words: a book file's. */
export type SeenFile = { path: string; name: string; ext: string; kind: 'audio' | 'text'; title: string; author: string; album: string; track: number; disc: number; duration: number; words: number };
/** A file that won't be added. picture, kind: not one Fonema opens; error: `text` says why; twice: the same book as `of`, in another kind of
 * file; short: a note beside the books, not one of them. */
export type LeftOut = { name: string; why: 'picture' | 'kind' | 'error' | 'twice' | 'short'; text?: string; of?: string };
/** show: the link is to a podcast show, whose episodes are to be picked from */
export type Found = { title: string; author: string; site: string; duration: number; chapters: Chapter[]; show: Show | null };
/** A podcast show and one episode of it (src-tauri/src/feed.rs). date: as the feed writes it, or ''; duration 0 = not told; ext: the audio's type. */
export type Episode = { title: string; url: string; ext: string; date: string; duration: number; art: string };
/** url: its feed; serial: told from the first episode on; find: the link was to this episode */
export type Show = { url: string; title: string; author: string; art: string; serial: boolean; find: string; episodes: Episode[] };
/** A show in Apple's podcast list; url is its feed. */
export type ShowHit = { title: string; author: string; count: number; art: string; url: string };
/** In phase 'game', note is the game's name. */
export type Now = { book: string; phase: 'idle' | 'downloading' | 'loading' | 'transcribing' | 'gaps' | 'paused' | 'game' | 'setup' | /** the voice engine downloads; note is how much of it, in % */ 'voice' | /** a book is read aloud */ 'reading' | /** it waits for room on the graphics card */ 'card'; note: string };
/** A voice that reads books aloud, made from a short recording (src-tauri/src/aloud.rs). given: one of the free ones; note: what would make
 * it sound better; path: the recording; style and pauses: how it reads, '' = as the engine does by itself. */
export type SpokenVoice = { id: string; name: string; lang: '' | 'en' | 'pt'; given: boolean; note: '' | 'noise' | 'loud'; path: string; style: VoiceStyle; pauses: VoicePauses };
export type VoiceStyle = '' | 'steady' | 'lively';
export type VoicePauses = '' | 'short' | 'long';
export type VoiceModel = 'full' | 'light';
/** gpu '' = the PC has no NVIDIA card; memory: its MB, 0 when unknown; engine, models: what is on this PC; model: the one chosen, '' = `best`,
 * which fits the card; lang: the book's, '' when it is another one. */
export type AloudStatus = { gpu: string; memory: number; engine: boolean; models: VoiceModel[]; model: '' | VoiceModel; best: VoiceModel; lang: '' | 'en' | 'pt' };
/** A long recording: how loud it is from start to end (0 to 100), and where its clearest speech is, the best first (start, length in seconds). */
export type SoundLook = { secs: number; peaks: number[]; parts: [number, number][] };
export type Settings = {
  booksDir: string; python: string; modelsDir: string; aloudDir: string; aloudModel: '' | VoiceModel; engine: string; pauseForGames: boolean; startDefault: 'stream' | 'all';
  wifiSync: boolean; cookiesFrom: string; autoUpdate: boolean; rememberWindow: boolean; compressAudio: boolean; compressKbps: number; introDone: boolean; look: Record<string, unknown>;
  /** the reader's labels for marks (shared/labels.ts); only saveLabels changes them */
  labels: unknown;
};
export type CompressStatus = { now: { book: string; title: string; progress: number } | null; saved: number };
/** where the owner's data is (Settings › Privacy) */
export type DataInfo = { books: number; bookBytes: number; booksDir: string; settingsDir: string; engineDir: string };
/** An offline dictionary (docs/dictionary.md); bytes 0 = not on this PC. */
export type Dictionary = { lang: DictLang; bytes: number };
/** Another edition of a book: its words, and those a paragraph starts at. */
export type Edition = { title: string; author: string; words: string[]; paras: number[] };
/** key: the words of both that it was made for (reader/useEdition.ts) */
export type KeptPairs = Paired & { key: string };
export type NewBook = {
  source: string; title: string; author: string; site: string; duration: number; chapters: Chapter[];
  textFile: string; language: string; findSpeakers: boolean; waitAll: boolean;
  /** a podcast episode's audio type and picture */
  ext?: string; art?: string;
  /** a book in many files, put together into one; source is then its feed */
  parts?: Part[];
  /** the book without audio this is the audio of; its title and text are that one's */
  joins?: string;
};
export type BookPatch = Partial<{
  voices: Voice[]; showNames: string; layout: string; firstOpened: boolean; startAt: number; position: number; readAt: number; rate: number;
  /** the page these times are from shows a book without audio; they are dropped when the audio came in meanwhile */
  textClock: boolean;
  /** one mark to add or change, and the id of one to remove */
  mark: Mark; unmark: string; opened: boolean; retry: boolean;
  /** '' takes it out of its collection */
  collection: string;
  tags: string[]; finished: boolean;
  /** the stars in halves (0 = none), the heart, and a line of the diary: a new one (id 0) or a changed one, or the id of one that goes */
  grade: number; liked: boolean; entry: DiaryEntry; dropEntry: number;
  /** a finished book, from its start once more; the diary keeps the times before */
  readAgain: boolean;
}>;

export const coverUrl = (booksDir: string, b: Book) => b.cover ? convertFileSrc(`${booksDir}/${b.id}/${b.cover}`) : '';

/** A font or picture of the EPUB, saved beside its pages. */
export const fileUrl = (booksDir: string, id: string, name: string) => convertFileSrc(`${booksDir}/${id}/page/${name}`);

export const api = {
  settings: () => invoke<Settings>('get_settings'),
  saveSettings: (settings: Settings) => invoke<void>('set_settings', { settings }),
  saveLabels: (labels: unknown) => invoke<void>('set_labels', { labels }),
  defaultSettings: () => invoke<Settings>('default_settings'),
  dataInfo: () => invoke<DataInfo>('data_info'),
  saveText: (path: string, text: string) => invoke<void>('save_text', { path, text }),
  importSettings: (path: string) => invoke<string>('import_settings', { path }),
  /** every book and setting to the Recycle Bin; returns the settings that are left (defaults, folders kept) */
  deleteAllData: () => invoke<Settings>('delete_all_data'),
  openBooksFolder: () => invoke<void>('open_books_folder'),
  /** the log's last lines, without titles, links, paths or the Windows user name (src-tauri/src/log.rs) */
  recentLog: (n: number) => invoke<string[]>('recent_log', { n }),
  /** Fonema's window as it looks now, a JPEG */
  windowPicture: () => invoke<ArrayBuffer>('window_picture'),
  openLogsFolder: () => invoke<void>('open_logs_folder'),
  logScreenError: (text: string) => invoke<void>('log_screen_error', { text }),
  /** "Windows 11 (26300)" */
  windowsVersion: () => invoke<string>('windows_version'),
  /** opens a web page (https only) in the browser */
  openLink: (url: string) => (isPhone ? phone.browse(url) : invoke<void>('open_link', { url })),
  /** a file as the other edition of a book, its words, and the pairing kept for it (src-tauri/src/editions.rs) */
  setEdition: (id: string, path: string) => invoke<Book>('set_edition', { id, path }),
  dropEdition: (id: string) => invoke<Book>('drop_edition', { id }),
  edition: (id: string) => invoke<Edition | null>('get_edition', { id }),
  editionPairs: (id: string) => invoke<KeptPairs | null>('get_edition_pairs', { id }),
  saveEditionPairs: (id: string, pairs: KeptPairs) => invoke<void>('save_edition_pairs', { id, pairs }),
  dictionaries: () => invoke<Dictionary[]>('dictionaries'),
  getDictionary: (lang: DictLang) => invoke<Dictionary[]>('get_dictionary', { lang }),
  dropDictionary: (lang: DictLang) => invoke<Dictionary[]>('drop_dictionary', { lang }),
  /** what a dictionary says of each of these words (in lowercase) that it has */
  lookUp: (lang: DictLang, words: string[]) => invoke<[string, Entry[]][]>('look_up', { lang, words }),
  books: () => invoke<Book[]>('list_books'),
  /** false when the books folder can't be reached: an empty list then doesn't mean there are no books */
  booksFolderThere: () => invoke<boolean>('books_folder_there'),
  book: (id: string) => invoke<Book>('get_book', { id }),
  words: (id: string, from: number) => invoke<RawWord[]>('get_words', { id, from }),
  /** before an update: stop the transcriber at a piece boundary (true when it stopped in time); false lets it go on */
  prepareUpdate: (on: boolean) => invoke<boolean>('prepare_update', { on }),
  saveRestore: (state: unknown) => invoke<void>('save_restore', { state }),
  takeRestore: () => invoke<unknown>('take_restore'),
  /** seconds since the last keyboard or mouse input anywhere on the PC */
  idleSeconds: () => invoke<number>('idle_seconds'),
  /** the sleep timer's end: 'screen' off, PC 'sleep' or 'shutdown' */
  powerAction: (kind: 'screen' | 'sleep' | 'shutdown') => invoke<void>('power_action', { kind }),
  /** sync fixes (src-tauri/src/sync.rs): apply one, take the last back, how many and whether heard words exist */
  syncFix: (id: string, fix: { t0: number; t1: number; kind: string; n0?: number; n1?: number; d?: number }) => invoke<number>('sync_fix', { id, fix }),
  syncUndo: (id: string) => invoke<number>('sync_undo', { id }),
  syncRetime: (id: string, t0: number, t1: number) => invoke<number>('sync_retime', { id, t0, t1 }),
  syncInfo: (id: string) => invoke<[number, boolean]>('sync_info', { id }),
  keepAwake: (on: boolean) => (isPhone ? phone.keepScreen(on) : invoke<void>('keep_awake', { on })),
  /** what the book text match knows (src-tauri/src/align.rs) */
  guessed: (id: string) => invoke<Guessed | null>('get_guessed', { id }),
  /** the EPUB's own pages (src-tauri/src/epub.rs); null without an EPUB */
  bookPage: (id: string) => invoke<Doc | null>('get_book_page', { id }),
  compressStatus: () => invoke<CompressStatus>('compress_status'),
  audioPath: (id: string) => invoke<string>('audio_path', { id }),
  audioUrl: async (id: string) => convertFileSrc(await invoke<string>('audio_path', { id })),
  /** where the phone's player writes the place, and the time its first one has to be later than (src-tauri/src/place.rs) */
  playerFile: (id: string) => invoke<[string, number]>('player_file', { id }),
  /** the newest place in the book, when another device wrote it */
  placeElsewhere: (id: string) => invoke<{ position: number; at: number; device: 'pc' | 'phone' } | null>('place_elsewhere', { id }),
  probeLink: (url: string) => invoke<Found>('probe_link', { url }),
  /** podcast shows by name, from Apple's list */
  findShows: (name: string) => invoke<ShowHit[]>('find_shows', { name }),
  /** a show's picture as a data: address, '' = none */
  showPicture: (url: string) => invoke<string>('show_picture', { url }),
  probeFile: (path: string) => invoke<Found>('probe_file', { path }),
  gpu: () => invoke<string>('gpu_name'),
  /** yt-dlp on this PC: version ('' = missing), own = Fonema's copy */
  ytdlpStatus: () => invoke<Tool>('ytdlp_status'),
  /** downloads the latest official yt-dlp into Fonema's folder (also updates it) */
  getYtdlp: () => invoke<Tool>('get_ytdlp'),
  /** what a new PC still lacks (docs/setup.md) */
  setupStatus: () => invoke<SetupStatus>('setup_status'),
  /** gets every missing part; progress comes as 'setup' events */
  runSetup: () => invoke<SetupStatus>('run_setup'),
  addBook: (book: NewBook) => invoke<Book>('add_book', { book }),
  /** looks into many files, and into folders and what is in them; how far it is comes as 'looking' events. Asked again, it stops the look before: with nothing, only that */
  lookInto: (paths: string[]) => invoke<{ files: SeenFile[]; left: LeftOut[] }>('look_into', { paths }),
  /** a book to read without audio (src-tauri/src/reading.rs): what a file holds, and the book made from it */
  probeText: (path: string) => invoke<FoundText>('probe_text', { path }),
  addTextBook: (path: string) => invoke<Book>('add_text_book', { path }),
  /** reading a book aloud (src-tauri/src/aloud.rs) */
  voices: () => invoke<SpokenVoice[]>('voice_list'),
  aloudStatus: (id: string) => invoke<AloudStatus>('aloud_status', { id }),
  /** part: start and length in seconds */
  addVoice: (path: string, name: string, part: [number, number]) => invoke<SpokenVoice>('add_voice', { path, name, part }),
  /** hears a whole recording, however long; `on` gets how far it is (0 to 1), `most` is how long a part may be */
  lookAtSound: (path: string, most: number, on: (share: number) => void) => { const ch = new Channel<number>(); ch.onmessage = on; return invoke<SoundLook>('look_at_sound', { path, most, on: ch }); },
  stopLooking: () => invoke<void>('stop_looking'),
  /** a WAV of a part of any file */
  hearPart: (path: string, start: number, secs: number) => invoke<ArrayBuffer>('hear_part', { path, start, secs }),
  /** a WAV of a few lines of book `id` in a voice; gets the voice engine first if it isn't here */
  tryVoice: (id: string, voice: string, style: VoiceStyle, pauses: VoicePauses) => invoke<ArrayBuffer>('try_voice', { id, voice, style, pauses }),
  tuneVoice: (id: string, style: VoiceStyle, pauses: VoicePauses) => invoke<SpokenVoice>('tune_voice', { id, style, pauses }),
  /** the voice engine's folder in or around a picked one, or null */
  engineFolder: (path: string) => invoke<string | null>('engine_folder', { path }),
  /** what the microphone recorded, as WebM */
  addRecording: (sound: number[], name: string) => invoke<SpokenVoice>('add_recording', { sound, name }),
  renameVoice: (id: string, name: string) => invoke<SpokenVoice>('rename_voice', { id, name }),
  /** to the Recycle Bin; gives back what is left */
  removeVoice: (id: string) => invoke<SpokenVoice[]>('remove_voice', { id }),
  /** downloads the free ones; gives back all there are now */
  getVoices: () => invoke<SpokenVoice[]>('get_voices'),
  readAloud: (id: string, voice: string) => invoke<Book>('read_aloud', { id, voice }),
  /** audio that didn't fit the book it was added to becomes a book of its own */
  keepApart: (id: string) => invoke<Book>('keep_apart', { id }),
  updateBook: (id: string, patch: BookPatch) => invoke<Book>('update_book', { id, patch }),
  /** cover: undefined leaves it, '' goes back to the book's own, else a picture file. */
  editDetails: (id: string, title: string, author: string, cover?: string) => invoke<Book>('edit_details', { id, title, author, cover }),
  mergeVoices: (id: string, from: number, into: number) => invoke<Book>('merge_voices', { id, from, into }),
  /** Takes a merged voice back out with its words; the two are remembered as different. */
  splitVoice: (id: string, v: number) => invoke<Book>("split_voice", { id, v }),
  /** Two alike voices are different people: never offered or joined again. */
  notAlike: (id: string, a: number, b: number) => invoke<void>("not_alike", { id, a, b }),
  /** Voices that sound alike (one reader split in two): [smaller, larger, likeness 0-1]. */
  alikeVoices: (id: string) => invoke<[number, number, number][]>('alike_voices', { id }),
  removeBook: (id: string) => invoke<void>('remove_book', { id }),
  setBookText: (id: string, path: string) => invoke<Book>('set_book_text', { id, path }),
  now: () => invoke<Now>('now'),
  setPaused: (paused: boolean) => invoke<void>('set_paused', { paused }),
  /** Transcribe even though a game runs; holds until no game is running. */
  startDespiteGame: () => invoke<void>('start_despite_game'),
};

export const on = {
  book: (f: (b: Book) => void): Promise<UnlistenFn> => listen<Book>('book', (e) => f(e.payload)),
  words: (f: (id: string) => void): Promise<UnlistenFn> => listen<string>('words', (e) => f(e.payload)),
  wordsReset: (f: (id: string) => void): Promise<UnlistenFn> => listen<string>('words-reset', (e) => f(e.payload)),
  compress: (f: () => void): Promise<UnlistenFn> => listen('compress', () => f()),
  bookRemoved: (f: (id: string) => void): Promise<UnlistenFn> => listen<string>('book-removed', (e) => f(e.payload)),
  looking: (f: (done: number, of: number) => void): Promise<UnlistenFn> => listen<[number, number]>('looking', (e) => f(...e.payload)),
  now: (f: (n: Now) => void): Promise<UnlistenFn> => listen<Now>('now', (e) => f(e.payload)),
};
