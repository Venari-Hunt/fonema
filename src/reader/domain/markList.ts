import type { Book, Mark } from '../../shared/api';
import { foundAt } from '../../shared/find';
import { nameOf, type Label } from '../../shared/labels';
import { clock } from '../../shared/format';
import { T } from '../../text';

/** What the Marks panel shows of a book's marks: which kinds, which labels, and words to find. */
export type Kind = 'all' | 'highlight' | 'note' | 'bookmark' | 'ink';
export type Filter = { find: string; kind: Kind; only: ReadonlySet<string> };
export const NO_FILTER: Filter = { find: '', kind: 'all', only: new Set() };

const ofKind = (m: Mark, k: Kind) => k === 'all' || (k === 'note' ? !!m.note.trim() : m.kind === k);

/** Whether the words, the note or the label's name hold `find`. */
const says = (m: Mark, label: Label | undefined, find: string) => [m.text, m.note, nameOf(label)].some((s) => foundAt(s, find));

/** What a list says of a mark besides its label; a highlight is what marks are. */
export const kindOf = (m: Mark) => (m.kind === 'bookmark' ? T.marks.bookmark : m.kind === 'ink' ? T.marks.ink : '');

export type Group = { title: string; marks: Mark[] };
export type Listed = { groups: Group[]; shown: number; chips: { label: Label; count: number }[] };

/** The marks that pass the filter, in book order, under the chapter or part they are in; and the labels in use, each with
 * how many marks it would show. */
export function listMarks(marks: Mark[], labels: Label[], sections: { title: string; start: number }[], f: Filter): Listed {
  const byId = new Map(labels.map((l) => [l.id, l]));
  const find = f.find.trim();
  const base = marks.filter((m) => ofKind(m, f.kind) && (!find || says(m, byId.get(m.label), find)));
  const chips = labels.filter((l) => marks.some((m) => m.label === l.id)).map((label) => ({ label, count: base.filter((m) => m.label === label.id).length }));
  // a label whose last mark is gone has no chip to turn it off with: it no longer counts
  const only = chips.filter((c) => f.only.has(c.label.id)).map((c) => c.label.id);
  const show = base.filter((m) => !only.length || only.includes(m.label)).sort((a, b) => a.t0 - b.t0);
  const groups: Group[] = [];
  let k = -1;
  for (const m of show) {
    const at = Math.max(0, sections.findLastIndex((s) => s.start <= m.t0 + 0.01));
    if (at !== k || !groups.length) { k = at; groups.push({ title: sections[at]?.title ?? '', marks: [] }); }
    groups[groups.length - 1].marks.push(m);
  }
  return { groups, shown: show.length, chips };
}

/** Chapters, or in a book without them its parts, as the chapter list on the left names them. */
export const sectionsOf = (chaps: { title: string; start: number }[], parts: { start: number; end: number }[], say: (t: number) => string = clock) =>
  chaps.length > 1 ? chaps : parts.map((p) => ({ title: `${say(p.start)} – ${say(p.end)}`, start: p.start }));

/** Marks of every book that hold `find` (the library's find box), book by book as given, each in book order. */
export function findMarks<B extends Pick<Book, 'marks'>>(books: B[], labels: Label[], find: string): { book: B; mark: Mark }[] {
  if (find.trim().length < 2) return [];
  const byId = new Map(labels.map((l) => [l.id, l]));
  return books.flatMap((book) => [...book.marks].sort((a, b) => a.t0 - b.t0).filter((m) => says(m, byId.get(m.label), find)).map((mark) => ({ book, mark })));
}
