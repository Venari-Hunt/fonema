import { expect, it } from 'vitest';
import type { Book } from '../../shared/api';
import { apart, unfit } from './coming';

const b = (id: string, more: Partial<Book> = {}) => ({ id, status: 'ready', textNote: '', ...more }) as Book;

it('keeps the audio on its way out of the list, beside its book', () => {
  const all = [b('dune'), b('tale', { textOnly: true }), b('tale-2', { joins: 'tale' })];
  const { books, coming } = apart(all);
  expect(books.map((x) => x.id)).toEqual(['dune', 'tale']);
  expect([...coming].map(([k, x]) => [k, x.map((b) => b.id)])).toEqual([['tale', ['tale-2']]]);
});

it('keeps the next parts of a book in the order they were added', () => {
  const { coming } = apart([b('part-3', { joins: 'tale', createdAt: 3 }), b('tale', { createdAt: 1 }), b('part-2', { joins: 'tale', createdAt: 2 })]);
  expect(coming.get('tale')!.map((x) => x.id)).toEqual(['part-2', 'part-3']);
});

it('shows audio whose book is gone', () => {
  const { books, coming } = apart([b('tale-2', { joins: 'tale' })]);
  expect([books.length, coming.size]).toEqual([1, 0]);
});

it('tells audio that did not fit from audio still being worked on', () => {
  expect(unfit(b('x', { textNote: 'This audio doesn’t match' }))).toBe(true);
  expect(unfit(b('x'))).toBe(false);
  expect(unfit(b('x', { status: 'failed', textNote: 'an older note' }))).toBe(false);
});
