import { LANG, T } from '../text';
import { fromRust } from '../text/rust';

export const clock = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};

/** "9 h 41 min", "48 min", "1 min" */
export const span = (s: number) => {
  // never "0 min": callers say "about … left"
  const m = Math.max(1, Math.round(s / 60));
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
};

const SMALL = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'and', 'o', 'os', 'as', 'de', 'da', 'do', 'das', 'dos', 'e', 'em']);
export const initials = (title: string) => {
  const w = title.replace(/^[\d\s\p{P}\p{S}_]+/u, '').split(/\s+/).map((x) => x.replace(/[^\p{L}\p{N}]/gu, '')).filter((x) => x && !SMALL.has(x.toLowerCase()));
  if (w.length >= 2) return (w[0][0] + w[1][0]).toUpperCase();
  return (w[0] || '?').slice(0, 2).replace(/^./, (c) => c.toUpperCase());
};

/** A voice's name; "Narrator" saved in one language shows in the one picked. */
export const voiceName = (name: string, i: number) => (/^(Narrator|Narrador)$/.test(name) || (!name && i === 0) ? T.book.narrator : name || T.book.voice(i + 1));

/** Before anything is measured: a conservative 30x real time (an RTX 4060 Ti measured 30x to 200x, model load included). */
export const SPEED = 30;

/** Seconds of audio per second of work: the book's measured speed, else the best guess from other books. */
export const speedOf = (b?: { speed: number }, others: { speed: number }[] = []) => {
  if (b && b.speed > 0) return b.speed;
  const known = others.map((x) => x.speed).filter((s) => s > 0).sort((x, y) => x - y);
  return known.length ? known[Math.floor(known.length / 2)] : SPEED;
};

/** "00:08:55", "21:01:15": the Stark readouts always show hours. */
export const hms = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
};

/** "29m", "1h 05m": chapter lengths in the rail. */
export const mins = (s: number) => {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};

/** "RTX 4060 Ti" from "NVIDIA GeForce RTX 4060 Ti". */
export const gpuShort = (name: string) => name.replace(/\b(NVIDIA|GeForce|AMD|Radeon\(TM\)|Graphics|Intel\(R\))\b\s*/gi, '').trim() || name;

/** Where the book text stands, in the reader's side panel and Settings (a reader saw misheard names, 2026-12-22, and could
 *  not tell the book text was missing or still being matched). */
export const textMatch = (b: { textFile: string; textShare: number; textNote: string; status: string }) =>
  !b.textFile ? { short: T.book.asHeard, long: T.book.asHeardLong }
  : b.textShare > 0 ? { short: `${Math.round(b.textShare * 100)}%`, long: T.book.matchedLong(Math.round(b.textShare * 100)) }
  : b.textNote ? { short: T.book.notMatched, long: fromRust(b.textNote) }
  : b.status === 'ready' ? { short: T.book.matching, long: T.book.matchingLong }
  : { short: T.book.after, long: T.book.afterLong };

/** "1.2" with the language's own decimal mark */
export const dec = (n: string) => (LANG === 'pt' ? n.replace('.', ',') : n);
/** "3,078" or "3.078" */
export const num = (n: number) => n.toLocaleString(LANG === 'pt' ? 'pt-BR' : 'en');

/** Bytes as "340 MB" or "1.2 GB". */
export const size = (b: number) => (b >= 1e9 ? `${dec((b / 1e9).toFixed(1))} GB` : `${Math.round(b / 1e6)} MB`);

/** The start of a long text, for a message or a button. */
export const short = (s: string, most = 44) => (s.length > most ? s.slice(0, most).trimEnd() + '…' : s);
