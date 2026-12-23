import type { Mark } from '../../shared/api';
import { nameOf, type Label } from '../../shared/labels';
import { clock } from '../../shared/format';

/** What the Marks panel shows of a book's marks: which kinds, which labels, and words to find. */
export type Kind = 'all' | 'highlight' | 'note' | 'bookmark';
export type Filter = { find: string; kind: Kind; only: ReadonlySet<string> };
export const NO_FILTER: Filter = { find: '', kind: 'all', only: new Set() };

const ofKind = (m: Mark, k: Kind) => k === 'all' || (k === 'note' ? !!m.note.trim() : m.kind === k);
const plainText = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Where `find` stands in `s`, as [from, to), ignoring capitals and accents; null when it doesn't. */
export function foundAt(s: string, find: string): [number, number] | null {
  const f = plainText(find.trim());
  if (!f) return null;
  // each letter of the plain text remembers the character it came from: "é" may be one character or two
  let flat = '';
  const from: number[] = [];
  for (let i = 0; i < s.length; i++) for (const c of plainText(s[i])) { flat += c; from.push(i); }
  const at = flat.indexOf(f);
  if (at < 0) return null;
  let to = from[at + f.length - 1] + 1;
  while (to < s.length && !plainText(s[to])) to++;
  return [from[at], to];
}

export type Group = { title: string; marks: Mark[] };
export type Listed = { groups: Group[]; shown: number; chips: { label: Label; count: number }[] };

/** The marks that pass the filter, in book order, under the chapter or part they are in; and the labels in use, each with
 * how many marks it would show. */
export function listMarks(marks: Mark[], labels: Label[], sections: { title: string; start: number }[], f: Filter): Listed {
  const byId = new Map(labels.map((l) => [l.id, l]));
  const find = f.find.trim();
  const base = marks.filter((m) => ofKind(m, f.kind) && (!find || [m.text, m.note, nameOf(byId.get(m.label))].some((s) => foundAt(s, find))));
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

/** Chapters, or in a book without them its timed parts, as the chapter list on the left names them. */
export const sectionsOf = (chaps: { title: string; start: number }[], parts: { start: number; end: number }[]) =>
  chaps.length > 1 ? chaps : parts.map((p) => ({ title: `${clock(p.start)} – ${clock(p.end)}`, start: p.start }));
