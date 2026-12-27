import type { Book } from '../../shared/api';

export const SORTS = ['opened', 'added', 'title', 'author'] as const;
export type Sort = (typeof SORTS)[number];
export const SHOWS = ['all', 'reading', 'finished'] as const;
export type Show = (typeof SHOWS)[number];
type Listed = Pick<Book, 'title' | 'author' | 'openedAt' | 'createdAt' | 'tags' | 'finished'>;

const by = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
/** "The Prince" stands under P, "O Alienista" under A. */
const bare = (title: string) => title.replace(/^(the|an?|os?|as|uma?)\s+(?=\S)/i, '');
/** The name an author is known by: the last one, without what follows a comma ("Conan Doyle, Arthur" is Conan Doyle's). */
const known = (author: string) => (author.includes(',') ? author.split(',')[0] : author.trim().split(/\s+/).pop()!).trim();
const title = (a: Listed, b: Listed) => by(bare(a.title), bare(b.title));

const ORDER: Record<Sort, (a: Listed, b: Listed) => number> = {
  // books never opened come after, the newest first
  opened: (a, b) => b.openedAt - a.openedAt || b.createdAt - a.createdAt,
  added: (a, b) => b.createdAt - a.createdAt,
  title,
  // those without one at the end
  author: (a, b) => +!a.author - +!b.author || by(known(a.author), known(b.author)) || by(a.author, b.author) || title(a, b),
};

export const sorted = <B extends Listed>(books: B[], sort: Sort): B[] => [...books].sort(ORDER[sort]);

const same = (a: string, b: string) => by(a, b) === 0;

/** The books one wants to see: those being read are opened and not finished. */
export const only = <B extends Listed>(books: B[], show: Show, tag = ''): B[] =>
  books.filter((b) => (show === 'all' || (show === 'finished' ? !!b.finished : !!b.openedAt && !b.finished)) && (!tag || !!b.tags?.some((t) => same(t, tag))));

/** Every tag in use, by name; the same one written with other capitals or accents once, as it was first written. */
export function tagsOf(books: Pick<Book, 'tags'>[]): string[] {
  const all: string[] = [];
  for (const t of books.flatMap((b) => b.tags ?? [])) if (!all.some((x) => same(x, t))) all.push(t);
  return all.sort(by);
}
