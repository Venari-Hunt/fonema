import type { Mark, RawWord } from '../../shared/api';

/**
 * Freehand ink, kept with the words it was drawn on and not with places on the screen: another text size, column width or
 * layout moves the words, and the ink goes with them.
 *
 * `words`: a line along words of one row (an underline, a ring around them). Every point belongs to a word, so where the
 * words break over two rows the line breaks too.
 * `box`: drawn over the text as one shape (a letter, a ring around a paragraph); it keeps its place in the box of its words.
 * `left`, `right`: drawn beside the text; it stays beside the row of its words, whatever word starts or ends that row now.
 */
export type Stroke = { on: 'words' | 'box' | 'left' | 'right'; /** first and last word */ a: number; b: number; /** see inkOf */ p: number[] };
export type Pt = [number, number];
/** A word on the page, px. em = its text size. */
export type Spot = { i: number; l: number; t: number; r: number; b: number; em: number };
export type Column = { l: number; r: number };

const ON = { w: 'words', b: 'box', l: 'left', r: 'right' } as const;
/** One stroke as text for book.json: `w0-4:` then its numbers. */
export const write = (s: Stroke) => `${s.on[0]}${s.a}-${s.b}:${s.p.join(' ')}`;
export function read(s: string): Stroke | null {
  const m = /^([wblr])(\d+)-(\d+):(-?\d+(?: -?\d+)*)$/.exec(s);
  if (!m) return null;
  const on = ON[m[1] as keyof typeof ON], p = m[4].split(' ').map(Number);
  return p.length % (on === 'words' ? 3 : 2) || +m[2] > +m[3] ? null : { on, a: +m[2], b: +m[3], p };
}

// inside a box a place is a share of it, so ink fits its words in another font; outside, a distance in ems. Both in thousandths
const K = 1000;
const put = (v: number, lo: number, hi: number, em: number) => Math.round(v < lo ? ((v - lo) / em) * K : v > hi ? K + ((v - hi) / em) * K : ((v - lo) / (hi - lo || 1)) * K);
const get = (n: number, lo: number, hi: number, em: number) => (n < 0 ? lo + (n / K) * em : n > K ? hi + ((n - K) / K) * em : lo + (n / K) * (hi - lo));

export const boxOf = (pts: Pt[]) => ({ l: Math.min(...pts.map((p) => p[0])), r: Math.max(...pts.map((p) => p[0])), t: Math.min(...pts.map((p) => p[1])), b: Math.max(...pts.map((p) => p[1])) });
const union = (ws: Spot[]) => ({ l: Math.min(...ws.map((w) => w.l)), r: Math.max(...ws.map((w) => w.r)), t: Math.min(...ws.map((w) => w.t)), b: Math.max(...ws.map((w) => w.b)) });
const sameRow = (a: Spot, b: Spot) => Math.abs(a.t + a.b - b.t - b.b) / 2 < 0.6 * Math.max(a.b - a.t, b.b - b.t);

/** The points that shape the line (Ramer–Douglas–Peucker): no other is further than `tol` from it. */
export function thin(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Set([0, pts.length - 1]), todo: [number, number][] = [[0, pts.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop()!;
    let far = tol, at = -1;
    for (let i = a + 1; i < b; i++) { const d = away(pts[i], pts[a], pts[b]); if (d > far) { far = d; at = i; } }
    if (at > 0) { keep.add(at); todo.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep.has(i));
}
/** How far a point is from the line between two others. */
export function away([x, y]: Pt, [ax, ay]: Pt, [bx, by]: Pt): number {
  const dx = bx - ax, dy = by - ay, k = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(x - ax - k * dx, y - ay - k * dy);
}

function rowsOf(spots: Spot[]): Spot[][] {
  const rows: Spot[][] = [];
  for (const s of [...spots].sort((a, b) => a.i - b.i)) { const r = rows[rows.length - 1]; if (r && sameRow(r[0], s) && s.l >= r[r.length - 1].l) r.push(s); else rows.push([s]); }
  return rows;
}
const least = <A,>(xs: A[], f: (x: A) => number) => xs.reduce((a, b) => (f(b) < f(a) ? b : a));

/** Ties a line just drawn to the words around it. `near`: the stroke before it in the same drawing; the letters of a word
 * written by hand share one place, or they would part when the text moves. */
export function pin(raw: Pt[], spots: Spot[], col: Column, near?: Stroke): Stroke | null {
  if (!raw.length || !spots.length) return null;
  const box = boxOf(raw), w = box.r - box.l, h = box.b - box.t, rows = rowsOf(spots), cy = (box.t + box.b) / 2;
  // a line under words is closer to the row below them than it looks: rows are entered from the top less easily than left at the bottom
  const row = least(rows, (r) => { const u = union(r); return h > 0.7 * r[0].em ? Math.abs(cy - (u.t + u.b) / 2) : cy < u.t ? u.t - cy + 0.4 * r[0].em : Math.max(0, cy - u.b); });
  const em = row[0].em, pts = thin(raw, em * 0.03);
  const shape = (on: Stroke['on'], a: number, b: number): Stroke | null => {
    const held = spots.filter((s) => s.i >= a && s.i <= b), first = held.find((s) => s.i === a);
    if (!first) return null;
    const u = union(held), edge = on === 'left' ? col.l : col.r;
    return { on, a, b, p: pts.flatMap(([x, y]) => [on === 'box' ? put(x, u.l, u.r, first.em) : Math.round(((x - edge) / first.em) * K), put(y, u.t, u.b, first.em)]) };
  };
  if (near && near.on !== 'words' && near.a === near.b && w < 3 * em && h < 3 * em) { const s = shape(near.on, near.a, near.a); if (s) return s; }

  const tall = rows.filter((r) => { const u = union(r); return Math.min(box.b, u.b) - Math.max(box.t, u.t) >= 0.6 * (u.b - u.t); });
  const side = box.r < col.l + 0.2 * em ? 'left' : box.l > col.r - 0.2 * em ? 'right' : null;
  if (side) {
    // a bar or a bracket along rows reaches from the first to the last of them, also when they become more rows
    if (tall.length > 1 && w < 1.5 * em) return shape(side, tall[0][0].i, tall[tall.length - 1].at(-1)!.i);
    const { i } = side === 'left' ? row[0] : row.at(-1)!;
    return shape(side, i, i);
  }
  const under = (s: Spot) => (s.l + s.r) / 2 >= box.l && (s.l + s.r) / 2 <= box.r;
  if (tall.length > 1) {
    const over = tall.flat().filter(under);
    if (over.length) return shape('box', Math.min(...over.map((s) => s.i)), Math.max(...over.map((s) => s.i)));
  }
  const over = row.filter(under);
  if (over.length < 2) { const { i } = over[0] ?? least(row, (s) => Math.max(0, s.l - box.r, box.l - s.r)); return shape('box', i, i); }
  const on = (x: number) => least(over, (s) => Math.max(0, s.l - x, x - s.r));
  const p: number[] = [], add = (s: Spot, x: number, y: number) => p.push(s.i - over[0].i, put(x, s.l, s.r, s.em), put(y, s.t, s.b, s.em));
  pts.forEach(([x, y], k) => {
    if (k) {
      // the edges of every word it passes, so it can break between any two of them
      const [x0, y0] = pts[k - 1], back = x < x0;
      const edges = over.flatMap((s) => [[s, s.l], [s, s.r]] as [Spot, number][]).filter(([, e]) => (back ? e > x && e < x0 : e > x0 && e < x)).sort((a, b) => (back ? b[1] - a[1] : a[1] - b[1]));
      for (const [s, e] of edges) add(s, e, y0 + ((y - y0) * (e - x0)) / (x - x0));
    }
    add(on(x), x, y);
  });
  return { on: 'words', a: over[0].i, b: over.at(-1)!.i, p };
}

/** Where a stroke is now: its pieces, px. Null while one of its words is not on the page. `scale` makes ink beside the text
 * smaller, for a margin with less room than the one it was drawn in. */
export function trace(s: Stroke, spot: (i: number) => Spot | undefined, col: Column, scale = 1): Pt[][] | null {
  if (s.on === 'words') {
    const out: Pt[][] = [];
    let was: Spot | null = null;
    for (let k = 0; k < s.p.length; k += 3) {
      const w = spot(Math.min(s.b, s.a + s.p[k]));
      if (!w) return null;
      if (!was || !sameRow(was, w)) out.push([]);
      out[out.length - 1].push([get(s.p[k + 1], w.l, w.r, w.em), get(s.p[k + 2], w.t, w.b, w.em)]);
      was = w;
    }
    // a corner of a ring that stayed alone on the other row
    return out.length > 1 ? out.filter((x) => x.length > 1) : out;
  }
  const held: Spot[] = [];
  for (let i = s.a; i <= s.b; i++) { const w = spot(i); if (w) held.push(w); }
  if (!held.length) return null;
  const u = union(held), em = held[0].em * scale, edge = s.on === 'left' ? col.l : col.r, pts: Pt[] = [];
  for (let k = 0; k < s.p.length; k += 2) pts.push([s.on === 'box' ? get(s.p[k], u.l, u.r, em) : edge + (s.p[k] / K) * em, get(s.p[k + 1], u.t, u.b, em)]);
  return [pts];
}

/** An SVG path through the points, its corners rounded no wider than `round` px. */
export function pathOf(pts: Pt[], round: number): string {
  const n = ([x, y]: Pt) => `${+x.toFixed(1)} ${+y.toFixed(1)}`;
  if (pts.length < 2) return pts.length ? `M${n(pts[0])}h.01` : '';
  let d = `M${n(pts[0])}`;
  for (let k = 1; k < pts.length - 1; k++) {
    const p = pts[k], toward = (q: Pt): Pt => { const far = Math.hypot(q[0] - p[0], q[1] - p[1]), m = far ? Math.min(far / 2, round) / far : 0; return [p[0] + (q[0] - p[0]) * m, p[1] + (q[1] - p[1]) * m]; };
    d += `L${n(toward(pts[k - 1]))}Q${n(p)} ${n(toward(pts[k + 1]))}`;
  }
  return d + `L${n(pts[pts.length - 1])}`;
}

/** Ink beside its words, or past the end of their row, says nothing about which of them it means. */
const beside = (s: Stroke) => s.on === 'left' || s.on === 'right' || (s.on === 'box' && s.a === s.b && !s.p.some((x, k) => k % 2 === 0 && x >= 0 && x <= K));

/** A drawing as a mark: new, or `old` with other strokes. The strokes count words of the whole book; the mark holds them
 * from its own first word, since only its words can be found again. A drawing beside the text quotes the line it stands by. */
export function drawing(words: RawWord[], lineOf: (i: number) => [number, number], strokes: Stroke[], label: string, old?: Mark): Mark {
  let from = Math.min(...strokes.map((s) => s.a)), to = Math.max(...strokes.map((s) => s.b)) + 1;
  if (strokes.every(beside)) { from = Math.min(from, lineOf(from)[0]); to = Math.max(to, lineOf(to - 1)[1]); }
  const ws = words.slice(from, to);
  return {
    id: crypto.randomUUID(), kind: 'ink', label, note: '', made: Math.floor(Date.now() / 1000), ...old,
    t0: ws[0][1], t1: Math.max(ws[0][1], ws[ws.length - 1][2]), text: ws.map((w) => w[0]).join(' '),
    ink: strokes.map((s) => write({ ...s, a: s.a - from, b: s.b - from })),
  };
}

/** A mark's strokes on the words [from, to) it was found at. Those can be more or fewer than it was drawn on, when the book
 * text spelled them another way: then every stroke keeps its share of the way. */
export function strokesOf(m: Pick<Mark, 'ink' | 'text'>, from: number, to: number): Stroke[] {
  const was = Math.max(1, m.text.split(/\s+/).filter(Boolean).length), now = to - from;
  const at = (k: number) => Math.min(now - 1, was === now ? k : Math.round((k * (now - 1)) / Math.max(1, was - 1)));
  return (m.ink ?? []).flatMap((x) => {
    const s = read(x);
    if (!s) return [];
    const a = at(s.a), b = at(s.b);
    return [{ ...s, a: from + a, b: from + b, p: s.on === 'words' && was !== now ? s.p.map((v, k) => (k % 3 ? v : at(s.a + v) - a)) : s.p }];
  });
}
