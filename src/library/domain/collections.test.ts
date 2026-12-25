import { describe, expect, it } from 'vitest';
import type { Book } from '../../shared/api';
import { collect, matesOf, nameFor } from './collections';

const book = (id: string, collection?: string) => ({ id, title: id, collection }) as Book;
const books = [book('Dune 10', 'Dune'), book('Emma'), book('Vidas Secas', 'Graciliano'), book('Dune 2', 'Dune'), book('Thesis', 'Graciliano')];

describe('collections', () => {
  it('groups books by name and keeps their order', () => {
    const { collections, loose } = collect(books);
    expect(collections.map((c) => [c.name, c.books.map((b) => b.id)])).toEqual([['Dune', ['Dune 10', 'Dune 2']], ['Graciliano', ['Vidas Secas', 'Thesis']]]);
    expect(loose.map((b) => b.id)).toEqual(['Emma']);
  });
  it('a name typed another way is the same collection', () => {
    expect(nameFor('  graciliano ', books)).toBe('Graciliano');
    expect(nameFor('Ficção', [book('x', 'ficcao')])).toBe('ficcao');
    expect(nameFor('Science   fiction ', books)).toBe('Science fiction');
  });
  it('renaming may only change its capitals', () => { expect(nameFor('DUNE', books, 'Dune')).toBe('DUNE'); });
  it('lists the other books of a collection by title', () => {
    expect(matesOf([...books, book('Dune 1', 'Dune')], books[0]).map((b) => b.id)).toEqual(['Dune 1', 'Dune 2']);
    expect(matesOf(books, books[1])).toEqual([]);
  });
});
