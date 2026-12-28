import type { Book } from '../../shared/api';

/** The books to show, and the audio on its way into others, by the book it is for: all of one that has none
 * (src-tauri/src/joining.rs), or the next parts of one that has some, in order (more.rs). */
export function apart(all: Book[]): { books: Book[]; coming: Map<string, Book[]> } {
  const ids = new Set(all.map((b) => b.id));
  // one whose book is gone is a book of its own
  const joins = (b: Book) => !!b.joins && ids.has(b.joins);
  const coming = new Map<string, Book[]>();
  for (const b of all.filter(joins).sort((a, b) => a.createdAt - b.createdAt)) coming.set(b.joins!, [...(coming.get(b.joins!) ?? []), b]);
  return { books: all.filter((b) => !joins(b)), coming };
}

/** Transcribed, and found not to be this book: `textNote` says why. */
export const unfit = (audio: Book) => audio.status === 'ready' && !!audio.textNote;
