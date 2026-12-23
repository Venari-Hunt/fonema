/**
 * Mock mode (`npm run mock`, docs/mock.md): stands in for the Rust side so the UI runs in a plain browser for screenshots
 * and checks, never touching the real app or its books. Books are read from /mock-books/ (vite.config.ts); every change
 * (place, look, voices) lives in this page only.
 *
 * URL options: ?open=<book id> opens the reader on it (through the after-update restore), ?screen=settings opens Settings,
 * ?idle=<seconds> is what Windows says about the last input (to see Still listening?),
 * ?fail=<text> makes the first two books failed with that error (the first without audio), ?link=<text> is the error a link
 * look-up gives (?link=ok finds one),
 * ?fresh drops the look saved in this browser, ?empty shows an empty library, ?intro (with ?empty) shows the first-run intro, ?adds lets add_book work (kept in window.mockAdded).
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { Book, Settings } from '../shared/api';

const q = new URLSearchParams(location.search);
if (q.has('fresh')) localStorage.removeItem('fonema-mock-look');

const books: Book[] = q.has('empty') ? [] : await fetch('/mock-books/_list').then((r) => r.json());
const fail = q.get('fail');
if (fail) books.slice(0, 2).forEach((b, i) => Object.assign(b, { status: 'failed', error: fail, transcribedTo: i ? b.duration / 3 : 0, audio: i ? b.audio : '' }));
let settings: Settings = {
  booksDir: '~/Fonema (mock, read-only)', python: 'python', engine: 'auto', pauseForGames: true, startDefault: 'stream',
  wifiSync: false, cookiesFrom: '', autoUpdate: true, rememberWindow: true, compressAudio: true, compressKbps: 24, introDone: !q.has('intro'),
  look: JSON.parse(localStorage.getItem('fonema-mock-look') || '{}'),
} as Settings;

const words = new Map<string, unknown[]>();
const wordsOf = async (id: string) => {
  if (!words.has(id)) words.set(id, await fetch(`/mock-books/${encodeURIComponent(id)}/words.json`).then((r) => (r.ok ? r.json() : [])));
  return words.get(id)!;
};
const book = (id: string) => books.find((b) => b.id === id)!;

let exported = '';
let restore: unknown = null;
const open = q.get('open');
if (open && books.some((b) => b.id === open)) restore = { at: Date.now(), from: 'mock', screen: { s: 'reader', id: open }, reader: null };
if (q.get('screen') === 'settings') restore = { at: Date.now(), from: 'mock', screen: { s: 'settings', back: { s: 'library' } }, reader: null };

const setupMock = () => {
  const v = q.get('setup');
  const all = { gpu: 'Mock GPU', ytdlp: true, ffmpeg: true, engine: true, models: true, running: false };
  if (v === 'running') return { ...all, ffmpeg: false, engine: false, models: false, running: true };
  if (v === 'failed') return { ...all, engine: false, models: false };
  if (v === 'nogpu') return { ...all, gpu: '', engine: false, models: false };
  return all;
};

mockWindows('main');
let full = false;
mockIPC(async (cmd, args) => {
  const a = (args ?? {}) as Record<string, unknown>;
  switch (cmd) {
    case 'get_settings': return settings;
    case 'set_settings': settings = a.settings as Settings; localStorage.setItem('fonema-mock-look', JSON.stringify(settings.look)); return null;
    case 'default_settings': return { ...settings, startDefault: 'stream', pauseForGames: true, compressAudio: true, compressKbps: 24, cookiesFrom: '', rememberWindow: true, autoUpdate: true, look: {} };
    case 'data_info': return { books: books.length, bookBytes: 1.4e9, booksDir: 'C:\\Users\\you\\Fonema', settingsDir: 'C:\\Users\\you\\AppData\\Roaming\\com.venari.fonema', engineDir: 'C:\\Users\\you\\AppData\\Local\\com.venari.fonema' };
    // the exported file stays in this page, so Import… gives back what Export… wrote; ?badfile imports something else
    case 'plugin:dialog|save': return 'C:\\mock\\fonema-settings.json';
    case 'plugin:dialog|open': return 'C:\\mock\\fonema-settings.json';
    case 'export_settings': exported = a.text as string; return null;
    case 'import_settings': return q.has('badfile') ? '{"hello":1}' : exported;
    case 'delete_all_data': books.length = 0; settings = { ...settings, look: {} }; localStorage.removeItem('fonema-mock-look'); return settings;
    case 'list_books': return books;
    case 'get_book': return book(a.id as string);
    case 'probe_link': case 'probe_file': {
      const w = window as unknown as { mockProbes?: number };
      w.mockProbes = (w.mockProbes ?? 0) + 1;
      const err = q.get('link');
      if (cmd === 'probe_link' && err && err !== 'ok') throw err;
      return { title: 'A mock book', author: 'Someone', site: cmd === 'probe_link' ? 'YouTube' : '', duration: 3600, chapters: [] };
    }
    case 'add_book': if (q.has('adds')) { (window as unknown as { mockAdded: unknown }).mockAdded = a.book; return null; } throw 'Couldn’t copy the file: Espaço insuficiente no disco. (os error 112)';
    case 'get_words': return (await wordsOf(a.id as string)).slice(a.from as number);
    case 'get_guessed': return null;
    case 'audio_path': return `/mock-books/${encodeURIComponent(a.id as string)}/${book(a.id as string).audio}`;
    case 'update_book': { const b = book(a.id as string); const patch = a.patch as Record<string, unknown>; Object.assign(b, patch, patch.opened ? { openedAt: Date.now() / 1000 } : {}, patch.retry ? { status: b.audio ? 'transcribing' : 'downloading', error: '' } : {}); (window as unknown as { mockCalls: unknown[] }).mockCalls = [...((window as unknown as { mockCalls?: unknown[] }).mockCalls ?? []), patch]; return b; }
    case 'now': return { book: '', phase: 'idle', note: '' };
    // ?setup=running | failed | nogpu shows a new PC's setup (docs/setup.md); default: all here
    case 'setup_status': return setupMock();
    case 'ytdlp_status': return { version: '2026.12.12', own: true };
    case 'run_setup': return q.get('setup') === 'running' ? new Promise(() => {}) : setupMock();
    case 'gpu_name': return 'Mock GPU';
    case 'idle_seconds': return +(q.get('idle') ?? 0);
    case 'alike_voices': return [];
    case 'sync_info': return [1, true];
    case 'sync_retime': return new Promise((r) => setTimeout(() => r(2), 1500));
    case 'take_restore': { const r = restore; restore = null; return r; }
    case 'plugin:event|listen': return Math.floor(Math.random() * 1e9);
    case 'plugin:app|version': return '0.0.0-mock';
    case 'plugin:window|is_fullscreen': return full;
    case 'plugin:window|set_fullscreen': full = !!a.value; return null;
    case 'plugin:window|is_maximized': return false;
    case 'compress_status': return { now: null, saved: 0 };
    default: return null;
  }
});
// the real app turns a file path into an asset URL; here the path already is a URL
(window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string } }).__TAURI_INTERNALS__.convertFileSrc = (p) => p;
