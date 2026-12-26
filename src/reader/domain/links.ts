import type { Book, Mark } from '../../shared/api';

/** One end of a link: a mark, and the book it is in. */
export type End = { book: Pick<Book, 'id' | 'title'> & Partial<Pick<Book, 'duration' | 'textOnly'>>; mark: Mark };
type Marked = Pick<Book, 'id' | 'title' | 'marks'>;

/** How a mark names another: neither id has a slash (src-tauri/src/marks.rs checks the shape). */
export const keyOf = (e: End) => `${e.book.id}/${e.mark.id}`;

/** Every mark's linked passages, both ways, by the mark's key. A link is saved once, on one of its two marks, so there is
 * nothing to keep in step; one whose other mark or book is gone doesn't show, and is back when that is. */
export function linkIndex(books: Marked[]): ReadonlyMap<string, End[]> {
  const ends = new Map<string, End>(), tied = new Map<string, Set<string>>();
  for (const book of books) for (const mark of book.marks) ends.set(keyOf({ book, mark }), { book: { id: book.id, title: book.title }, mark });
  const tie = (a: string, b: string) => tied.set(a, (tied.get(a) ?? new Set()).add(b));
  for (const [a, { mark }] of ends) for (const b of mark.links ?? []) if (b !== a && ends.has(b)) { tie(a, b); tie(b, a); }
  return new Map([...tied].map(([k, to]) => [k, [...to].map((x) => ends.get(x)!).sort((a, b) => a.book.title.localeCompare(b.book.title) || a.book.id.localeCompare(b.book.id) || a.mark.t0 - b.mark.t0)]));
}

/** The mark with a link to another one. */
export const linkedTo = (m: Mark, to: End): Mark => ({ ...m, links: [...new Set([...(m.links ?? []), keyOf(to)])] });

/** What to save so that two marks are no longer linked: the link can be on either. */
export const unlinked = (a: End, b: End): End[] => [[a, b], [b, a]]
  .filter(([x, y]) => x.mark.links?.includes(keyOf(y)))
  .map(([x, y]) => ({ book: x.book, mark: { ...x.mark, links: x.mark.links!.filter((k) => k !== keyOf(y)) } }));
