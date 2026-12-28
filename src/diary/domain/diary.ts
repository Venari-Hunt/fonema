import type { Book, DiaryEntry } from '../../shared/api';
import { percentAt } from '../../shared/where';

export type Line = { book: Book; entry: DiaryEntry };

/** Every line of every book, the newest first. */
export const linesOf = (books: Book[]): Line[] =>
  books.flatMap((book) => (book.diary ?? []).map((entry) => ({ book, entry }))).sort((a, b) => b.entry.on - a.entry.on || b.entry.id - a.entry.id);

/** The last thing said about a book. */
export const lastReview = (b: Pick<Book, 'diary'>) => b.diary?.findLast((e) => e.text);

/** The line its end got by itself, still without a review: what is said about the book now belongs there, not on a second one. */
export const bareEnd = (b: Pick<Book, 'diary' | 'finished'>) => {
  const e = b.diary?.at(-1);
  return b.finished && e?.done && !e.text ? e : undefined;
};

/** How far a book being read is, as the diary has it: neither at its start nor at its end. */
export const placeOf = (b: Pick<Book, 'duration'>, t: number) => Math.min(99, Math.max(1, percentAt(b, t)));

const pad = (n: number) => String(n).padStart(2, '0');
/** The day of a moment, here: 2026-12-28. */
export const dayOf = (secs: number) => { const d = new Date(secs * 1000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** The moment a line picked for a day gets. Left as it was, it keeps its own; today is now (0, src-tauri/src/diary.rs); another day is its noon, the same day in the time zones around. */
export const momentOf = (day: string, today: string, was?: number) => (was && dayOf(was) === day ? was : day >= today ? 0 : new Date(`${day}T12:00`).getTime() / 1000);

/** How many books have each grade, half a star to five. */
export const bars = (books: Pick<Book, 'grade'>[]) => Array.from({ length: 10 }, (_, i) => books.filter((b) => b.grade === i + 1).length);

export const yearOf = (lines: Line[], year: string) => {
  const own = lines.map((l) => l.entry).filter((e) => dayOf(e.on).startsWith(year)), done = own.filter((e) => e.done);
  return { done: done.length, again: done.filter((e) => e.again).length, reviews: own.filter((e) => e.text).length };
};

/** The stars a key gives, or null when it is none of theirs. */
export const byKey = (key: string, now: number): number | null => {
  const to = { ArrowRight: now + 1, ArrowUp: now + 1, ArrowLeft: now - 1, ArrowDown: now - 1, Home: 0, End: 10 }[key] ?? (/^[0-5]$/.test(key) ? +key * 2 : null);
  return to === null ? null : Math.min(10, Math.max(0, to));
};
