import type { Book } from './api';

export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

/** The speed a book opens at (owner, 2026-12-25): its own, or for a new one the speed of the book opened last before it. */
export function rateOf(book: Pick<Book, 'id' | 'rate'>, books: Pick<Book, 'id' | 'rate' | 'openedAt'>[]): number {
  if (book.rate) return book.rate;
  const last = books.filter((b) => b.rate && b.id !== book.id).sort((a, b) => b.openedAt - a.openedAt)[0];
  return last?.rate ?? 1;
}
