/**
 * Mock mode (`npm run mock`, docs/mock.md): stands in for the Rust side so the UI runs in a plain browser for screenshots
 * and checks, never touching the real app or its books. Books are read from /mock-books/ (vite.config.ts); every change
 * (place, look, voices) lives in this page only.
 *
 * URL options: ?open=<book id> opens the reader on it (through the after-update restore), ?screen=settings|help|diary opens Settings, Help or the diary (&log=empty|failed is Help's log, &updated shows the after-update toast),
 * ?idle=<seconds> is what Windows says about the last input (to see Still listening?),
 * ?fail=<text> makes the first two books failed with that error (the first without audio), ?link=<text> is the error a link
 * look-up gives (?link=ok finds one),
 * ?show finds a podcast show behind every link (?show=long a very long one, =book a LibriVox book, =slow answers after 2 s), and every name finds shows but "nothing",
 * ?coming has audio on its way into the first book without any (=failed its download failed, =unfit it is another book's; window.mockJoined(<book id>, <seconds>) puts the audio of that book in, with the place there),
 * ?edition has the other edition of each book that has an edition.json,
 * ?dict has the offline dictionaries on the PC (=fail their download fails),
 * ?phone is the phone's app (docs/phone.md; ?nofiles before Android opens the books folder to it, ?from=<seconds> a newer place from the PC, ?new a newer version),
 * ?text=<error> is what a book file on its own answers, instead of a book to read,
 * ?shelf is a made-up library of 12 books (=4 the first four, =Pride those with that in the title) instead of the real one; &diary gives them stars and reviews (&hero=<word> opened last the one with that in the title),
 * ?many is what many files or a folder hold (=parts one book in 40, =none nothing, =looking still at it, =error too many); picking files picks many, window.mockDrop([paths]) drops them,
 * ?voices is reading aloud with the free voices and one of one's own here (=none none yet, which is the default; =new the engine still to download; =nogpu no NVIDIA card; =small one with 6 GB; =fail nothing works); what was asked for is kept in window.mockAloud,
 * ?fresh drops the look saved in this browser, ?empty shows an empty library, ?intro (with ?empty) shows the first-run intro, ?adds lets add_book work (kept in window.mockAdded).
 */
import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { Book, Mark, Settings, Show, SpokenVoice } from '../shared/api';
import { diaryPatch, looked, shelf, shelfDiary } from './shelf';

const q = new URLSearchParams(location.search);
if (q.has('fresh')) localStorage.removeItem('fonema-mock-look');

const books: Book[] = q.has('empty') ? [] : q.has('shelf') ? shelf(q.get('shelf')!) : await fetch('/mock-books/_list').then((r) => r.json());
// a book.json not saved since 2026-12-23 still has bookmarks instead of marks (src-tauri/src/marks.rs turns them)
for (const b of books as (Book & { bookmarks?: { t: number; text: string }[] })[]) b.marks ??= (b.bookmarks ?? []).map((m, i) => ({ id: `b${i}`, kind: 'bookmark', t0: m.t, t1: m.t, label: '', note: '', text: m.text, made: 0 }));
if (q.has('diary')) shelfDiary(books);
const hero = q.get('hero');
if (hero) books.find((b) => b.title.includes(hero))!.openedAt = Date.now() / 1000;
const fail = q.get('fail');
if (fail) books.slice(0, 2).forEach((b, i) => Object.assign(b, { status: 'failed', error: fail, transcribedTo: i ? b.duration / 3 : 0, audio: i ? b.audio : '' }));
const lone = q.has('coming') && !q.get('coming')!.startsWith('next') && books.find((b) => b.textOnly);
if (lone) books.unshift({ ...lone, id: 'mock-audio', textOnly: false, joins: lone.id, marks: [], audio: '', position: 0, openedAt: 0, duration: 3600, waitAll: true, ...(q.get('coming') === 'failed' ? { status: 'failed' as const, error: 'The site didn’t send the whole file. Try again.' } : q.get('coming') === 'unfit' ? { status: 'ready' as const, transcribedTo: 3600, textNote: 'This audio has only 12% of the book’s text, so it wasn’t added to it.' } : { status: 'transcribing' as const, transcribedTo: 1370 }) });
const whole = q.get('coming')?.startsWith('next') && books.find((b) => b.status === 'ready' && !b.textOnly);
if (whole) books.unshift({ ...whole, id: 'mock-part', title: `${whole.title}, part 2`, joins: whole.id, marks: [], textFile: '', position: 0, openedAt: 0, duration: 3600, createdAt: whole.createdAt + 1, ...(q.get('coming') === 'nextfailed' ? { status: 'failed' as const, error: 'The site didn’t send the whole file. Try again.', transcribedTo: 0 } : { status: 'transcribing' as const, transcribedTo: 1370 }) });
let settings: Settings = {
  booksDir: '~/Fonema (mock, read-only)', python: 'python', engine: 'auto', pauseForGames: true, startDefault: 'stream',
  wifiSync: false, cookiesFrom: '', autoUpdate: true, rememberWindow: true, compressAudio: true, compressKbps: 24, introDone: !q.has('intro'),
  look: JSON.parse(localStorage.getItem('fonema-mock-look') || '{}'),
} as Settings;

let looks = 0;
const lost = () => q.has('lost') && !(q.get('lost') === 'back' && looks > 2);
const words = new Map<string, unknown[]>();
/** a book whose files are another's by now (mockJoined) */
const taken = new Map<string, string>();
const folder = (id: string) => encodeURIComponent(taken.get(id) ?? id);
const wordsOf = async (id: string) => {
  if (!words.has(id)) words.set(id, await fetch(`/mock-books/${folder(id)}/words.json`).then((r) => (r.ok ? r.json() : [])));
  return words.get(id)!;
};
const book = (id: string) => books.find((b) => b.id === id)!;

const kept = new Map<string, unknown>();
const aloudAs = q.get('voices');
/** two seconds of silence: 8-bit, 8 kHz */
const HUSH = `data:audio/wav;base64,${btoa(String.fromCharCode(...[0x52, 0x49, 0x46, 0x46, 0xa4, 0x3e, 0, 0, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x40, 0x1f, 0, 0, 1, 0, 8, 0, 0x64, 0x61, 0x74, 0x61, 0x80, 0x3e, 0, 0]) + String.fromCharCode(128).repeat(16000))}`;
const spoken = (id: string, name: string, more: Partial<SpokenVoice> = {}): SpokenVoice => ({ id, name, lang: '', given: false, note: '', path: HUSH, style: '', pauses: '', ...more });
const FREE = [spoken('en_US-joe', 'Joe', { lang: 'en', given: true }), spoken('en_US-kathleen', 'Kathleen', { lang: 'en', given: true }), spoken('en_US-mike', 'Mike', { lang: 'en', given: true }), spoken('pt_BR-cadu', 'Cadu', { lang: 'pt', given: true }), spoken('pt_BR-faber', 'Faber', { lang: 'pt', given: true }), spoken('pt_BR-jeff', 'Jeff', { lang: 'pt', given: true })];
let spokenBy: SpokenVoice[] = aloudAs && aloudAs !== 'none' || aloudAs === '' ? [spoken('own-1', 'Aunt Rosa', { note: 'noise' }), ...FREE] : [];
const aloudFails = (why: string) => { if (aloudAs === 'fail') throw why; };
const aloudAsked = (cmd: string, a: Record<string, unknown>) => { const w = window as unknown as { mockAloud?: unknown[] }; (w.mockAloud ??= []).push([cmd, cmd === 'add_recording' ? { ...a, sound: (a.sound as number[]).length } : a]); };
const editionOf = (id: string) => fetch(`/mock-books/${encodeURIComponent(id)}/edition.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
if (q.has('edition')) for (const b of books) b.edition = (await editionOf(b.id))?.title;
const dicts = new Set(q.has('dict') && q.get('dict') !== 'fail' ? ['pt', 'en'] : []);
const dictList = () => [['pt', 74e6], ['en', 166e6]].map(([lang, bytes]) => ({ lang, bytes: dicts.has(lang as string) ? bytes : 0 }));

let exported = '';
let restore: object | null = null;
const open = q.get('open');
if (open && books.some((b) => b.id === open)) restore = { at: Date.now(), from: 'mock', screen: { s: 'reader', id: open }, reader: null };
const screen = q.get('screen');
if (screen === 'diary') restore = { at: Date.now(), from: 'mock', screen: { s: 'diary' }, reader: null };
if (screen === 'settings' || screen === 'help') restore = { at: Date.now(), from: 'mock', screen: { s: screen, back: { s: 'library' } }, reader: null };
if (q.has('updated')) restore = { ...(restore ?? { at: Date.now(), screen: { s: 'library' }, reader: null }), from: '0.0.0' };

const showMock = (): Show => {
  const v = q.get('show');
  const n = v === 'long' ? 3078 : v === 'book' ? 57 : 40;
  const names = ['The Santa suit', 'Beware: the skincare sales trap', 'The rise of gift guides and the shop slop industrial complex', 'Beach houses are falling into the ocean. And you’re paying for it', 'São Paulo’s most expensive coffee'];
  const episodes = Array.from({ length: n }, (_, i) => ({ title: v === 'book' ? `Letter ${i + 1}` : i < 5 ? names[i] : `${names[i % 5]} (${i})`, url: `https://a.example/${i}.mp3`, ext: 'mp3', date: v === 'book' ? '' : new Date(Date.UTC(2026, 11, 23 - i * 3)).toUTCString(), duration: 900 + ((i * 347) % 1500), art: '' }));
  // the second is in the library already
  if (books[0]) episodes[1].url = books[0].source;
  return v === 'book' ? { url: 'https://a.example/rss/52', title: 'Letters of Two Brides by Honoré de Balzac (1799 - 1850)', author: 'LibriVox', art: '', serial: true, find: '', episodes } : { url: 'https://a.example/feed', title: 'Planet Money', author: 'NPR', art: '', serial: false, find: '', episodes };
};

/** Stands for the window's picture: a page can't take one of itself. */
const mockPicture = async () => {
  const c = Object.assign(document.createElement('canvas'), { width: innerWidth, height: innerHeight }), g = c.getContext('2d')!;
  g.fillStyle = '#17171b'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#ffcf33'; g.font = '48px sans-serif'; g.fillText('Fonema (mock)', 80, 160);
  return (await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg'))).arrayBuffer();
};
const setupMock = () => {
  const v = q.get('setup');
  const all = { gpu: 'Mock GPU', ytdlp: true, ffmpeg: true, engine: true, models: true, running: false };
  if (v === 'running') return { ...all, ffmpeg: false, engine: false, models: false, running: true };
  if (v === 'failed') return { ...all, engine: false, models: false };
  if (v === 'nogpu') return { ...all, gpu: '', engine: false, models: false };
  return all;
};

// ?phone: the phone's own commands (docs/phone.md), with a page's <audio> where the phone has its service. window.mockBack() presses
// Back, window.mockPhone counts what the page asked for; ?nofiles starts without the books folder, ?from=<seconds> has a newer place from the PC.
const events: Record<string, (x: unknown) => void> = {};
const asked: Record<string, unknown> = {};
let files = !q.has('nofiles'), sounding: HTMLAudioElement | null = null, sleepAt = 0, may = false;
const playerState = (more = {}) => ({ at: Date.now(), position: sounding?.currentTime ?? 0, duration: sounding?.duration || 0, playing: !!sounding && !sounding.paused, moving: !!sounding && !sounding.paused && sounding.readyState > 2, ready: !!sounding, ended: !!sounding?.ended, speed: sounding?.playbackRate ?? 1, sleeping: sleepAt > 0, ...more });
const onPhone = async (cmd: string, a: Record<string, unknown>) => {
  asked[cmd] = a;
  switch (cmd) {
    case 'files': return { ok: files };
    case 'ask_files': files = true; setTimeout(() => events.back?.({ files }), 300); return null;
    case 'load': {
      sounding?.pause();
      const s = new Audio(a.path as string);
      sounding = s;
      await new Promise((r) => { s.onloadedmetadata = r; s.onerror = r; });
      s.currentTime = a.position as number; s.playbackRate = a.speed as number; s.volume = a.volume as number;
      for (const e of ['play', 'playing', 'pause', 'ended', 'waiting']) s.addEventListener(e, () => events.state?.(playerState()));
      return null;
    }
    case 'play': await sounding?.play(); return playerState();
    case 'pause': sounding?.pause(); return playerState();
    case 'seek': if (sounding) sounding.currentTime = a.to as number; return playerState();
    case 'speed': if (sounding) sounding.playbackRate = a.rate as number; return playerState();
    case 'volume': if (sounding) sounding.volume = a.volume as number; return null;
    case 'sleep': clearTimeout(sleepAt); sleepAt = a.after ? +setTimeout(() => { sleepAt = 0; sounding?.pause(); }, (a.after as number) * 1000) : 0; return null;
    case 'close': sounding?.pause(); sounding = null; return null;
    case 'state': return playerState();
    // ?new = a newer version that Android was not asked about yet, ?new=refused|cancelled how installing it ends
    case 'update_look': return { version: q.has('new') ? '0.1.999' : '', alone: false };
    case 'update_may': return { ok: may };
    case 'update_ask': may = true; setTimeout(() => events.back?.({ files }), 300); return null;
    case 'update_put': await new Promise((r) => setTimeout(r, 1200)); if (q.get('new')) throw q.get('new') === 'cancelled' ? 'cancelled' : 'Android blocked the new version.'; return new Promise(() => {});
    default: return null;
  }
};
Object.assign(window, { mockPhone: asked, mockBack: () => events['back-button']?.({ canGoBack: false }) });

Object.assign(window, { mockJoined: (from: string, position: number) => {
  const b = lone as Book, { id, title, ...other } = book(from);
  Object.assign(b, other, { textOnly: undefined, joins: '', readAt: 0, openedAt: b.openedAt, position });
  taken.set(b.id, id);
  words.delete(b.id);
  books.splice(books.findIndex((x) => x.id === 'mock-audio'), 1);
  void emit('book', { ...b }); void emit('words-reset', b.id); void emit('book-removed', 'mock-audio');
  return title;
} });
Object.assign(window, { mockDrop: (paths: string[]) => { void emit('tauri://drag-drop', { paths, position: { x: 0, y: 0 } }); } });
mockWindows('main');
let full = false;
mockIPC(async (cmd, args) => {
  const a = (args ?? {}) as Record<string, unknown>;
  if (/^plugin:(phone|app)\|register_listener$/.test(cmd)) { const e = a.event as string, was = events[e], f = (a.handler as { onmessage: (x: unknown) => void }).onmessage; events[e] = e === 'back' && was ? (x) => { was(x); f(x); } : f; return null; }
  if (cmd.startsWith('plugin:phone|')) return onPhone(cmd.slice(13), a);
  switch (cmd) {
    case 'player_file': return ['', 0];
    case 'place_elsewhere': return q.has('from') ? { position: +q.get('from')!, at: Date.now(), device: 'pc' } : null;
    case 'get_settings': return settings;
    case 'set_settings': settings = { ...(a.settings as Settings), labels: settings.labels }; localStorage.setItem('fonema-mock-look', JSON.stringify(settings.look)); return null;
    case 'set_labels': settings = { ...settings, labels: a.labels }; return null;
    case 'default_settings': return { ...settings, startDefault: 'stream', pauseForGames: true, compressAudio: true, compressKbps: 24, cookiesFrom: '', rememberWindow: true, autoUpdate: true, look: {} };
    case 'data_info': return { books: books.length, bookBytes: 1.4e9, booksDir: 'C:\\Users\\you\\Fonema', settingsDir: 'C:\\Users\\you\\AppData\\Roaming\\com.venari.fonema', engineDir: 'C:\\Users\\you\\AppData\\Local\\com.venari.fonema' };
    // the exported file stays in this page, so Import… gives back what Export… wrote; ?badfile imports something else
    case 'plugin:dialog|save': return `C:\\mock\\${(a.options as { defaultPath?: string })?.defaultPath ?? 'file'}`;
    case 'plugin:dialog|open': if (q.has('many') && (a.options as { multiple?: boolean })?.multiple) return ['D:\\Audiobooks\\a.mp3', 'D:\\Audiobooks\\b.mp3']; return (a.options as { filters?: { extensions: string[] }[] })?.filters?.[0].extensions.includes('epub') ? 'C:\\mock\\Dom Casmurro.epub' : 'C:\\mock\\fonema-settings.json';
    case 'save_text': exported = a.text as string; return null;
    case 'import_settings': return q.has('badfile') ? '{"hello":1}' : exported;
    case 'delete_all_data': books.length = 0; settings = { ...settings, look: {} }; localStorage.removeItem('fonema-mock-look'); return settings;
    // ?lost: the books folder can't be reached; ?lost=back: it comes back after a few looks
    case 'list_books': return lost() ? [] : books;
    case 'books_folder_there': looks++; return !lost();
    case 'get_book': return book(a.id as string);
    case 'probe_link': case 'probe_file': {
      const w = window as unknown as { mockProbes?: number };
      w.mockProbes = (w.mockProbes ?? 0) + 1;
      const err = q.get('link');
      if (cmd === 'probe_link' && err && err !== 'ok') throw err;
      if (q.get('show') === 'slow') await new Promise((r) => setTimeout(r, 2000));
      if (cmd === 'probe_link' && q.has('show')) return { title: '', author: '', site: '', duration: 0, chapters: [], show: showMock() };
      return { title: 'A mock book', author: 'Someone', site: cmd === 'probe_link' ? 'YouTube' : '', duration: 3600, chapters: [], show: null };
    }
    case 'find_shows': return /nothing/i.test(a.name as string) ? [] : ['Planet Money', 'The Indicator from Planet Money', 'Planet Money Summer School'].map((title, i) => ({ title, author: 'NPR', count: [355, 1179, 1][i], art: '', url: `https://a.example/feed${i}` }));
    case 'show_picture': return '';
    case 'add_book': if (q.has('adds')) { const w = window as unknown as { mockAdded: unknown; mockAll?: unknown[] }; w.mockAdded = a.book; (w.mockAll ??= []).push(a.book); if (w.mockAll.length !== +(q.get('adds') || 0)) return null; } throw 'Couldn’t copy the file: Espaço insuficiente no disco. (os error 112)';
    case 'look_into': {
      const v = q.get('many') ?? '', all = looked(v), n = all.files.length + all.left.length;
      if (!(a.paths as string[]).length) return { files: [], left: [] };
      if (v === 'error') throw 'These are more than 2000 files. Pick fewer, or a folder with only your books.';
      for (let i = 0; i <= n; i += 5) { if (v === 'looking' && i > n / 2) return new Promise(() => {}); void emit('looking', [i, n]); await new Promise((r) => setTimeout(r, 60)); }
      return all;
    }
    case 'probe_text': if (q.get('text')) throw q.get('text'); return { title: 'Dom Casmurro', author: 'Machado de Assis', words: 66412, chapters: 148 };
    case 'add_text_book': { const w = window as unknown as { mockAdded: unknown; mockTexts?: unknown[] }; w.mockAdded = a.path; (w.mockTexts ??= []).push(a.path); return null; }
    case 'get_words': return (await wordsOf(a.id as string)).slice(a.from as number);
    case 'get_guessed': return fetch(`/mock-books/${folder(a.id as string)}/words.guessed.json`).then((r) => r.json()).catch(() => null);
    case 'get_book_page': return fetch(`/mock-books/${folder(a.id as string)}/page/doc.json`).then((r) => (r.ok ? r.json() : null));
    case 'audio_path': return `/mock-books/${folder(a.id as string)}/${book(a.id as string).audio}`;
    case 'update_book': { const b = book(a.id as string); const { mark, unmark, ...patch } = a.patch as { mark?: Mark; unmark?: string } & Record<string, unknown>; if (mark || unmark) b.marks = [...b.marks.filter((m) => m.id !== (mark?.id ?? unmark)), ...(mark ? [{ ...mark, made: mark.made || Date.now() / 1000 }] : [])].sort((x, y) => x.t0 - y.t0); diaryPatch(b, patch); Object.assign(b, patch, patch.opened ? { openedAt: Date.now() / 1000 } : {}, patch.retry ? { status: b.audio ? 'transcribing' : 'downloading', error: '' } : {}); (window as unknown as { mockCalls: unknown[] }).mockCalls = [...((window as unknown as { mockCalls?: unknown[] }).mockCalls ?? []), a.patch]; void emit('book', { ...b }); return b; }
    case 'edit_details': { const b = book(a.id as string), own = a.cover as string | undefined, e = new Set(b.edited ?? []); if (b.title !== a.title) e.add('title'); if (b.author !== a.author) e.add('author'); if (own !== undefined) { if (own) e.add('cover'); else e.delete('cover'); } Object.assign(b, { title: a.title, author: a.author, edited: [...e], cover: own === undefined ? b.cover : own ? 'mock-own.png' : '' }); void emit('book', { ...b }); return b; }
    case 'now': return q.get('coming') === '' || q.get('coming') === 'next' ? { book: whole ? 'mock-part' : 'mock-audio', phase: 'transcribing', note: '' } : { book: '', phase: 'idle', note: '' };
    case 'keep_apart': { const b = book(a.id as string); b.joins = ''; void emit('book', { ...b }); return b; }
    case 'remove_book': { books.splice(books.findIndex((b) => b.id === a.id), 1); void emit('book-removed', a.id); return null; }
    // ?setup=running | failed | nogpu shows a new PC's setup (docs/setup.md); default: all here
    case 'setup_status': return setupMock();
    case 'ytdlp_status': return { version: '2026.12.12', own: true };
    case 'run_setup': return q.get('setup') === 'running' ? new Promise(() => {}) : setupMock();
    case 'gpu_name': return 'Mock GPU';
    case 'window_picture': return mockPicture();
    case 'idle_seconds': return +(q.get('idle') ?? 0);
    case 'alike_voices': return [];
    case 'sync_info': return [1, true];
    case 'sync_retime': return new Promise((r) => setTimeout(() => r(2), 1500));
    case 'take_restore': { const r = restore; restore = null; return r; }
    case 'plugin:app|version': return '0.0.0-mock';
    case 'plugin:window|is_fullscreen': return full;
    case 'plugin:window|set_fullscreen': full = !!a.value; return null;
    case 'plugin:window|is_maximized': return false;
    case 'recent_log':
      if (q.get('log') === 'failed') throw 'Couldn’t read the log.';
      return q.get('log') === 'empty' ? [] : ['2026-12-23 09:41:02 start 0.0.0-mock', '2026-12-23 09:41:10 book 3f2a: opened', '2026-12-23 09:52:18 book 9c01: added from a link', '2026-12-23 09:52:41 book 9c01: downloading failed (try 1): HTTP Error 403: Forbidden'];
    case 'windows_version': return 'Windows 11 (26300)';
    case 'open_link': (window as unknown as { mockLink: unknown }).mockLink = a.url; return null;
    // the other edition: edition.json in a book's folder is what picking any file gives (?edition = already picked); its pairs stay in this page
    case 'set_edition': { await new Promise((r) => setTimeout(r, 400)); const e = await editionOf(a.id as string); if (!e) throw 'No text was found in this file.'; book(a.id as string).edition = e.title; void emit('book', { ...book(a.id as string) }); return book(a.id as string); }
    case 'drop_edition': book(a.id as string).edition = ''; void emit('book', { ...book(a.id as string) }); return book(a.id as string);
    case 'get_edition': return editionOf(a.id as string);
    case 'get_edition_pairs': return kept.get(a.id as string) ?? null;
    case 'save_edition_pairs': kept.set(a.id as string, a.pairs); return null;
    // dictionaries: none here at first (?dict = all), a download takes a second (?dict=fail: it fails), words from dictionary.json
    case 'dictionaries': return dictList();
    case 'get_dictionary': await new Promise((r) => setTimeout(r, 1000)); if (q.get('dict') === 'fail') throw 'The download was damaged. Try again.'; dicts.add(a.lang as string); return dictList();
    case 'drop_dictionary': dicts.delete(a.lang as string); return dictList();
    case 'look_up': { const all = (await import('./dictionary.json')).default as Record<string, unknown>; return (a.words as string[]).filter((w) => `${a.lang}:${w}` in all).map((w) => [w, all[`${a.lang}:${w}`]]); }
    case 'voice_list': return spokenBy;
    case 'aloud_status': return { gpu: aloudAs === 'nogpu' ? '' : 'NVIDIA GeForce RTX 4060 Ti', memory: aloudAs === 'nogpu' ? 0 : aloudAs === 'small' ? 6144 : 8188, engine: aloudAs !== 'new', models: aloudAs === 'new' ? [] : ['full'], model: settings.aloudModel ?? '', best: aloudAs === 'small' ? 'light' : 'full', lang: 'en' };
    case 'look_at_sound': {
      const on = a.on as { onmessage: (p: number) => void }, long = /long/.test(a.path as string);
      for (const p of long ? [0.2, 0.5, 0.8] : []) { on.onmessage(p); await new Promise((r) => setTimeout(r, 250)); }
      return { secs: long ? 29700 : 14, peaks: Array.from({ length: 240 }, (_, i) => Math.round(45 + 40 * Math.sin(i / 3) * Math.cos(i / 17))), parts: long ? [[1294, 19.2], [8040, 18], [15120, 20], [22380, 17.5], [27000, 19]] : [[0, 14]] };
    }
    case 'hear_part': aloudAsked(cmd, a); return (await fetch(HUSH)).arrayBuffer();
    case 'try_voice': aloudAsked(cmd, a); await new Promise((r) => setTimeout(r, 600)); aloudFails('The graphics card is busy. Close games and other heavy apps, or pick the light model, then try again.'); return (await fetch(HUSH)).arrayBuffer();
    case 'tune_voice': aloudAsked(cmd, a); aloudFails('A book is being read in this voice, so how it reads can’t change now.'); spokenBy = spokenBy.map((v) => (v.id === a.id ? { ...v, style: a.style as SpokenVoice['style'], pauses: a.pauses as SpokenVoice['pauses'] } : v)); return spokenBy.find((v) => v.id === a.id);
    case 'engine_folder': return /qwen|engine/.test(a.path as string) ? a.path : null;
    case 'add_voice': case 'add_recording': {
      aloudAsked(cmd, a);
      await new Promise((r) => setTimeout(r, 400));
      aloudFails('This recording is almost silent. Check that the right microphone is on, then try again.');
      const v = spoken(`own-${Date.now()}`, a.name as string, { note: /noisy/.test(a.name as string) ? 'noise' : '' });
      spokenBy = [v, ...spokenBy];
      return v;
    }
    case 'rename_voice': spokenBy = spokenBy.map((v) => (v.id === a.id ? { ...v, name: a.name as string } : v)); return spokenBy.find((v) => v.id === a.id);
    case 'remove_voice': aloudAsked(cmd, a); aloudFails('A book is being read in this voice. Stop that first.'); return (spokenBy = spokenBy.filter((v) => v.id !== a.id));
    case 'get_voices': await new Promise((r) => setTimeout(r, 400)); aloudFails('The download didn’t finish. Check the internet and try again.'); return (spokenBy = [...spokenBy.filter((v) => !v.given), ...FREE]);
    case 'read_aloud': {
      aloudAsked(cmd, a);
      aloudFails('This book’s audio is on its way. Add more once it is in.');
      const b: Book = { ...book(a.id as string), id: 'mock-aloud', textOnly: false, joins: a.id as string, source: `voice:${a.voice}`, status: 'downloading', progress: 0.12, transcribedTo: 0, marks: [], audio: '' };
      books.unshift(b);
      void emit('book', b); void emit('now', { book: b.id, phase: 'reading', note: '' });
      return b;
    }
    case 'compress_status': return { now: null, saved: 0 };
    default: return null;
  }
}, { shouldMockEvents: true });
// the real app turns a file path into an asset URL; here a path in the books folder is one under /mock-books/, and audio_path already is a URL
(window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string } }).__TAURI_INTERNALS__.convertFileSrc = (p) => p.replace(settings.booksDir, '/mock-books');
