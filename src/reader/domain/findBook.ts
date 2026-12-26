import { plainText } from '../../shared/find';
import type { Line, W } from './shape';

/** A book's words as one plain text, and where each word starts in it. Made once per text: 110,000 words take about 30 ms. */
export type Flat = { text: string; at: number[] };

export function flatten(words: Pick<W, 'w'>[]): Flat {
  const at: number[] = [], all: string[] = [];
  let n = 0;
  for (const { w } of words) { const p = plainText(w); at.push(n); all.push(p); n += p.length + 1; }
  return { text: all.join(' '), at };
}

/** Where `query` stands in the book, ignoring capitals, accents and line ends: the first and last word of each place, one place a line. */
export function findWords(flat: Flat, lines: Pick<Line, 'from' | 'to'>[], query: string): { line: number; from: number; to: number }[] {
  const q = plainText(query.trim().replace(/\s+/g, ' '));
  if (q.length < 2) return [];
  const out: { line: number; from: number; to: number }[] = [];
  let w = 0, line = 0;
  for (let i = flat.text.indexOf(q); i >= 0; i = flat.text.indexOf(q, i + 1)) {
    while (w + 1 < flat.at.length && flat.at[w + 1] <= i) w++;
    while (line + 1 < lines.length && lines[line].to <= w) line++;
    if (out.length && out[out.length - 1].line === line) continue;
    let to = w;
    while (to + 1 < flat.at.length && flat.at[to + 1] < i + q.length) to++;
    out.push({ line, from: w, to });
  }
  return out;
}

/** What a found place reads: its line, on to the end of the words found; a match far into the line starts a few words before it. */
export function hitText(words: Pick<W, 'w'>[], lines: Pick<Line, 'from' | 'to'>[], hit: { line: number; from: number; to: number }): string {
  const L = lines[hit.line], start = hit.from - L.from > 5 ? hit.from - 3 : L.from;
  return (start > L.from ? '… ' : '') + words.slice(start, Math.max(L.to, hit.to + 1)).map((x) => x.w).join(' ');
}
