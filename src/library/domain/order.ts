import type { Book } from '../../shared/api';

export const SORTS = ['opened', 'grade', 'added', 'title', 'author'] as const;
export type Sort = (typeof SORTS)[number];
export const SHOWS = ['all', 'reading', 'finished'] as const;
export type Show = (typeof SHOWS)[number];
export const isSort = (x: unknown): x is Sort => SORTS.includes(x as Sort);
type Listed = Pick<Book, 'title' | 'author' | 'openedAt' | 'createdAt' | 'tags' | 'finished' | 'grade'>;

const by = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
/** "The Prince" stands under P, "O Alienista" under A. */
const bare = (title: string) => title.replace(/^(the|an?|os?|as|uma?)\s+(?=\S)/i, '');
/** The name an author is known by: the last one, without what follows a comma ("Conan Doyle, Arthur" is Conan Doyle's). */
const known = (author: string) => (author.includes(',') ? author.split(',')[0] : author.trim().split(/\s+/).pop()!).trim();
const title = (a: Listed, b: Listed) => by(bare(a.title), bare(b.title));

// books never opened come after, the newest first
const opened = (a: Listed, b: Listed) => b.openedAt - a.openedAt || b.createdAt - a.createdAt;

const ORDER: Record<Sort, (a: Listed, b: Listed) => number> = {
  opened,
  // those without stars after the others, as they were last opened
  grade: (a, b) => (b.grade ?? 0) - (a.grade ?? 0) || opened(a, b),
  added: (a, b) => b.createdAt - a.createdAt,
  title,
  // those without one at the end
  author: (a, b) => +!a.author - +!b.author || by(known(a.author), known(b.author)) || by(a.author, b.author) || title(a, b),
};

export const sorted = <B extends Listed>(books: B[], sort: Sort): B[] => [...books].sort(ORDER[sort]);

/** The same tag, whatever its capitals and accents. */
export const same = (a: string, b: string) => by(a, b) === 0;

/** The books one wants to see: those being read are opened and not finished. */
export const only = <B extends Listed>(books: B[], show: Show, tag = ''): B[] =>
  books.filter((b) => (show === 'all' || (show === 'finished' ? !!b.finished : !!b.openedAt && !b.finished)) && (!tag || !!b.tags?.some((t) => same(t, tag))));

/** Every tag in use, by name; the same one written with other capitals or accents once, as it was first written. */
export function tagsOf(books: Pick<Book, 'tags'>[]): string[] {
  const all: string[] = [];
  for (const t of books.flatMap((b) => b.tags ?? [])) if (!all.some((x) => same(x, t))) all.push(t);
  return all.sort(by);
}

/** A tag as the books have it, or '' when none has it anymore. */
export const tagIn = (books: Pick<Book, 'tags'>[], tag: string): string => (tag ? tagsOf(books).find((t) => same(t, tag)) ?? '' : '');

/** The ticked tags and those typed, a comma between them; one that is in use already keeps the way it is written. */
export function withTyped(on: string[], typed: string, all: string[]): string[] {
  const out = [...on];
  for (const x of typed.split(',').map((t) => t.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim())) if (x && !out.some((t) => same(t, x))) out.push(all.find((t) => same(t, x)) ?? x);
  return out;
}

/** What is typed to find a book also finds its tags, with the "#" or without it. */
export const tagged = (b: Pick<Book, 'tags'>, typed: string): boolean => {
  const x = typed.replace(/^#/, '');
  return !!x && !!b.tags?.some((t) => t.toLowerCase().includes(x));
};
