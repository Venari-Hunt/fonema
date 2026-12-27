import type { Book } from '../../shared/api';

/** The books to show, and the audio on its way into those that have none, by the book it is for (src-tauri/src/joining.rs). */
export function apart(all: Book[]): { books: Book[]; coming: Map<string, Book> } {
  const ids = new Set(all.map((b) => b.id));
  // one whose book is gone is a book of its own
  const joins = (b: Book) => !!b.joins && ids.has(b.joins);
  return { books: all.filter((b) => !joins(b)), coming: new Map(all.filter(joins).map((b) => [b.joins!, b])) };
}

/** Transcribed, and found not to be this book: `textNote` says why. */
export const unfit = (audio: Book) => audio.status === 'ready' && !!audio.textNote;
