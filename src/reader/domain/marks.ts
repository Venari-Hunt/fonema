import type { Mark, RawWord } from '../../shared/api';
import type { Line, W } from './shape';

/** Letters and digits only: a book text match changes case and punctuation around the same word. */
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** How far (seconds) a mark's words may have moved and still be looked for: sync fixes reach a minute or so. */
const REACH = 90;

/** First word index that starts at or after t. */
function firstAt(words: RawWord[], t: number): number {
  let a = 0, b = words.length;
  while (a < b) { const m = (a + b) >> 1; if (words[m][1] < t) a = m + 1; else b = m; }
  return a;
}

/** The words a mark covers, as [from, to), or null while its part isn't transcribed.
 * Its own words nearest to its time win, so a sync fix that moved them moves the mark too. When they are gone (the book
 * text spelled them another way), the time decides: every word whose middle it covers. */
export function spanOf(words: RawWord[], m: Pick<Mark, 'kind' | 't0' | 't1' | 'text'>): [number, number] | null {
  if (!words.length || m.t0 > words[words.length - 1][2] + 0.05) return null;
  const at = firstAt(words, m.t0 - 0.05);
  if (m.kind === 'bookmark') return at < words.length ? [at, at + 1] : [words.length - 1, words.length];
  const own = m.text.split(/\s+/).map(norm).filter(Boolean);
  if (own.length) {
    let best: [number, number] | null = null, far = Infinity;
    for (let i = firstAt(words, m.t0 - REACH); i < words.length && words[i][1] <= m.t0 + REACH; i++) {
      const d = Math.abs(words[i][1] - m.t0);
      if (d >= far || norm(words[i][0]) !== own[0]) continue;
      let k = 0, j = i;
      for (; k < own.length && j < words.length; j++) {
        const n = norm(words[j][0]);
        if (!n) continue; // a dash standing alone
        if (n !== own[k]) break;
        k++;
      }
      if (k === own.length) { best = [i, j]; far = d; }
    }
    if (best) return best;
  }
  let from = -1, to = -1;
  for (let i = Math.max(0, at - 1); i < words.length && words[i][1] < m.t1; i++) {
    const mid = (words[i][1] + words[i][2]) / 2;
    if (mid >= m.t0 && mid <= m.t1) { if (from < 0) from = i; to = i + 1; }
  }
  if (from >= 0) return [from, to];
  const near = Math.min(at, words.length - 1);
  return [near, near + 1];
}

/** A new highlight over the words [from, to). */
export function highlight(words: RawWord[], from: number, to: number, label = ''): Mark {
  const ws = words.slice(from, to);
  return { id: crypto.randomUUID(), kind: 'highlight', t0: ws[0][1], t1: Math.max(ws[0][1], ws[ws.length - 1][2]), label, note: '', text: ws.map((w) => w[0]).join(' '), made: 0 };
}

export const bookmark = (t: number, text: string): Mark => ({ id: crypto.randomUUID(), kind: 'bookmark', t0: t, t1: t, label: '', note: '', text, made: 0 });

/** The whole sentence word i is in, as [from, to). */
export function sentenceAt(words: Pick<W, 's'>[], i: number): [number, number] {
  let a = i, b = i + 1;
  while (a > 0 && words[a - 1].s === words[i].s) a--;
  while (b < words.length && words[b].s === words[i].s) b++;
  return [a, b];
}

/** Words [from, to) of one line, under one highlight or none; end = the highlight's last words are here. */
export type Run = { m: Mark | null; from: number; to: number; end: boolean };
/** What stands beside a mark's words: its note, and the names of what it is linked to. */
export type Note = { m: Mark; links: string[] };
export type LineMarks = { runs: Run[]; folds: Mark[]; notes: Note[] };
export type Placed = { m: Mark; from: number; to: number };

/** Every mark whose words are on the page so far, with those words. */
export function place(raw: RawWord[], marks: Mark[]): Placed[] {
  return marks.flatMap((m) => {
    const s = spanOf(raw, m);
    if (!s) return [];
    // a bookmark belongs to the line being read at its moment, also when it falls inside that line's last word
    const at = m.kind === 'bookmark' ? Math.max(0, heardAt(raw, m.t0 + 0.05)) : s[0];
    return [m.kind === 'bookmark' ? { m, from: at, to: at + 1 } : { m, from: s[0], to: s[1] }];
  });
}
const heardAt = (raw: RawWord[], t: number) => { const k = firstAt(raw, t); return k < raw.length && raw[k][1] <= t ? k : k - 1; };

/** What each line from `lineFrom` to `lineTo` draws; lines without marks have no entry. Where highlights overlap, the newest shows. */
export function drawMarks(placed: Placed[], words: Pick<W, 'line'>[], lines: Pick<Line, 'from' | 'to'>[], lineFrom: number, lineTo: number, linksOf: (m: Mark) => string[] = () => []): Map<number, LineMarks> {
  const out = new Map<number, LineMarks>();
  if (lineFrom < 0 || lineFrom >= lineTo) return out;
  const w0 = lines[lineFrom].from, w1 = lines[lineTo - 1].to;
  const here = placed.filter((p) => p.from < w1 && p.to > w0);
  const at = (li: number) => { let d = out.get(li); if (!d) out.set(li, d = { runs: [], folds: [], notes: [] }); return d; };
  const owner = new Map<number, Mark>(), last = new Map<Mark, number>();
  const lights = here.filter((p) => p.m.kind === 'highlight').sort((a, b) => a.m.made - b.m.made || a.from - b.from);
  for (const p of lights) for (let i = p.from; i < p.to; i++) owner.set(i, p.m);
  for (const [i, m] of owner) last.set(m, Math.max(last.get(m) ?? -1, i));
  for (const li of new Set([...owner.keys()].map((i) => words[i].line))) {
    if (li < lineFrom || li >= lineTo) continue;
    const { runs } = at(li);
    for (let i = lines[li].from; i < lines[li].to; i++) {
      const m = owner.get(i) ?? null, r = runs[runs.length - 1];
      if (r && r.m === m) r.to = i + 1; else runs.push({ m, from: i, to: i + 1, end: false });
      if (m && last.get(m) === i) runs[runs.length - 1].end = true;
    }
  }
  for (const p of here) {
    const li = words[p.to - 1].line;
    if (li < lineFrom || li >= lineTo) continue;
    if (p.m.kind === 'bookmark') at(li).folds.push(p.m);
    const links = linksOf(p.m);
    if (p.m.note.trim() || links.length) at(li).notes.push({ m: p.m, links });
  }
  return out;
}
