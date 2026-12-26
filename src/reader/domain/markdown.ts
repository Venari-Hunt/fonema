import type { Mark } from '../../shared/api';
import { clock } from '../../shared/format';
import { whereIn } from '../../shared/where';
import { nameOf, type Label } from '../../shared/labels';
import type { End } from './links';
import { kindOf, type Group } from './markList';
import { T } from '../../text';

/** The book's own words must not turn into formatting. Notes stay as typed: a #tag or a [[link]] in one is meant. */
const esc = (s: string) => s.replace(/[\\`*_[\]<>#|~]/g, '\\$&').replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2').replace(/^([-+])(?=\s|$)/, '\\$1');

/** The marks shown, as Markdown: chapters as headings, the words as quotes, the note under them, then its place and label, then its linked passages. */
export function marksMarkdown(book: { title: string; author: string }, groups: Group[], labels: Label[], linksOf: (m: Mark) => End[] = () => [], say: (t: number) => string = clock): string {
  const under = (m: Mark) => {
    const l = labels.find((x) => x.id === m.label);
    return [say(m.t0), kindOf(m),  l && esc(nameOf(l))].filter(Boolean).join(' · ');
  };
  const to = ({ book: b, mark }: End) => `- ${T.links.to(`${esc(b.title)}, ${whereIn(b, mark.t0)}`)}: “${esc(mark.text.replace(/\s+/g, ' ').trim())}”`;
  const one = (m: Mark) => [`> ${esc(m.text.replace(/\s+/g, ' ').trim())}`, m.note.trim(), `*${under(m)}*`, linksOf(m).map(to).join('\n')].filter(Boolean).join('\n\n');
  const parts = groups.flatMap((g) => [`## ${esc(g.title)}`, ...g.marks.map(one)]);
  return [`# ${esc(book.title)}`, ...(book.author ? [esc(book.author)] : []), ...parts].join('\n\n') + '\n';
}

/** A file name Windows takes, from the book's title. */
export const fileName = (title: string) => `${title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).replace(/[. ]+$/, '') || T.read.book} - ${T.read.markFile}.md`;
