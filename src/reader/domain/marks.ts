import type { Mark, RawWord } from '../../shared/api';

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
