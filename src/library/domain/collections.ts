import type { Book } from '../../shared/api';

export type Collection<B> = { name: string; books: B[] };
type Named = Pick<Book, 'collection'>;

const by = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** The library's collections by name, each with its books in the order given, and the books in none. A collection is only a
 * name its books carry: with its last book it is gone. */
export function collect<B extends Named>(books: B[]): { collections: Collection<B>[]; loose: B[] } {
  const all = new Map<string, B[]>();
  for (const b of books) if (b.collection) all.set(b.collection, [...(all.get(b.collection) ?? []), b]);
  return { collections: [...all].map(([name, books]) => ({ name, books })).sort((a, b) => by(a.name, b.name)), loose: books.filter((b) => !b.collection) };
}

/** A name as typed, as it is saved: the collection that already has it, whatever its capitals and accents, or a new one. */
export function nameFor(typed: string, books: Named[], not = ''): string {
  const name = typed.replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return books.find((b) => b.collection && b.collection !== not && by(b.collection, name) === 0)?.collection ?? name;
}

/** The other books of a book's collection, by title: a series reads in order. */
export const matesOf = (books: Book[], b: Book) => (b.collection ? books.filter((x) => x.collection === b.collection && x.id !== b.id).sort((a, c) => by(a.title, c.title)) : []);
