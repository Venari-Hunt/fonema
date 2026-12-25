import type { Mark } from '../shared/api';
import { toneOf } from '../shared/labels';
import { T } from '../text';
import { away, boxOf, pathOf, trace, type Column, type Pt, type Spot, type Stroke } from './domain/ink';

/** A drawing on the page: its strokes on words of the whole book. */
export type Ink = { m: Mark; strokes: Stroke[] };
const SVG = 'http://www.w3.org/2000/svg';
const HOST = '.blk, .bk-body';
/** Line width, ems: ink keeps its weight beside bigger text. */
export const NIB = 0.1;

const spotOf = (el: HTMLElement, x: number, y: number): Spot => {
  const r = el.getBoundingClientRect();
  return { i: +el.dataset.i!, l: r.left + x, t: r.top + y, r: r.right + x, b: r.bottom + y, em: parseFloat(getComputedStyle(el).fontSize) };
};
/** The edges of the text a word stands in. */
function columnOf(el: Element, x: number): Column {
  const line = el.closest<HTMLElement>('.txt'), own = line && getComputedStyle(line).display !== 'inline' ? line : el.closest<HTMLElement>('.bk-body, .lines')!;
  const r = own.getBoundingClientRect();
  return { l: r.left + x, r: r.right + x };
}
/** Places on the page itself, which scrolling does not change. */
export function pageOrigin(page: HTMLElement) {
  const r = page.getBoundingClientRect();
  return { x: page.scrollLeft - r.left, y: page.scrollTop - r.top };
}

/** The words on the rows around a line just drawn (its points are places on the page), and the edges of their text. */
export function wordsNear(page: HTMLElement, pts: Pt[]): { spots: Spot[]; col: Column } {
  const o = pageOrigin(page), box = boxOf(pts), reach = page.clientHeight / 2;
  let els: HTMLElement[] = [], spots: Spot[] = [];
  for (const host of page.querySelectorAll(`.lines :is(${HOST})`)) {
    const r = host.getBoundingClientRect();
    if (r.bottom + o.y < box.t - reach || r.top + o.y > box.b + reach) continue;
    const ws = [...host.querySelectorAll<HTMLElement>('.w[data-i]')];
    els = els.concat(ws);
    spots = spots.concat(ws.map((el) => spotOf(el, o.x, o.y)));
  }
  if (!spots.length) return { spots, col: { l: 0, r: 0 } };
  const cy = (box.t + box.b) / 2, k = spots.reduce((a, s, i) => (Math.abs((s.t + s.b) / 2 - cy) < Math.abs((spots[a].t + spots[a].b) / 2 - cy) ? i : a), 0);
  return { spots, col: columnOf(els[k], o.x) };
}

/** Where each drawing's strokes are, from its svg's corner: for the eraser. */
const traced = new WeakMap<Element, Pt[][][]>();

/** Draws the ink on the page. Each drawing stands in the block of its first word, so text above it that gets its real height
 * later moves both. The svgs are ours and not React's: a new block is empty, and one that stays keeps them. */
export function drawInk(page: HTMLElement, inks: Ink[]) {
  const old = new Map([...page.querySelectorAll<SVGSVGElement>('svg.ink')].map((s) => [s.dataset.m!, s]));
  if (!inks.length) { old.forEach((s) => s.remove()); return; }
  const els = new Map<number, HTMLElement>();
  page.querySelectorAll<HTMLElement>('.lines .w[data-i]').forEach((el) => els.set(+el.dataset.i!, el));
  const pg = page.getBoundingClientRect();
  // first every svg in its place, then all measuring, then all drawing: the page is laid out once
  const jobs = inks.flatMap(({ m, strokes }) => {
    const first = els.get(Math.min(...strokes.map((s) => s.a))), host = first?.closest(HOST);
    if (!first || !host) return [];
    let svg = old.get(m.id);
    if (svg?.parentElement !== host) {
      svg?.remove();
      svg = document.createElementNS(SVG, 'svg');
      svg.setAttribute('class', 'ink');
      svg.dataset.m = m.id;
      svg.append(document.createElementNS(SVG, 'title'), document.createElementNS(SVG, 'path'), document.createElementNS(SVG, 'path'));
      host.append(svg);
    }
    old.delete(m.id);
    svg.style.setProperty('--mk', toneOf(m.label));
    return [{ svg, first, strokes }];
  });
  old.forEach((s) => s.remove());
  const drawn = jobs.map(({ svg, first, strokes }) => {
    const o = svg.getBoundingClientRect(), col = columnOf(first, 0), known = new Map<number, Spot | undefined>();
    const spot = (i: number) => { if (!known.has(i)) { const el = els.get(i); known.set(i, el && spotOf(el, 0, 0)); } return known.get(i); };
    const em = spot(+first.dataset.i!)!.em;
    const at = (scale: number) => strokes.map((s) => trace(s, spot, col, scale) ?? []);
    // beside the text there may be less room than when it was drawn: smaller first, then over the text's edge
    const over = (all: Pt[][][]) => { const pts = all.flat(2); if (!pts.length) return { less: 0, more: 0 }; const b = boxOf(pts); return { less: pg.left + 8 - b.l, more: b.r - (pg.left + page.clientWidth - 8) }; };
    const room = (side: 'left' | 'right') => {
      const reach = Math.max(0, ...strokes.filter((s) => s.on === side).flatMap((s) => s.p.filter((_, k) => k % 2 === 0)).map((x) => ((side === 'left' ? -x : x) / 1000) * em));
      return reach ? (side === 'left' ? col.l - pg.left - 8 : pg.left + page.clientWidth - 8 - col.r) / reach : 1;
    };
    let all = at(Math.min(1, Math.max(0.5, Math.min(room('left'), room('right')))));
    const { less, more } = over(all), dx = less > 0 ? less : more > 0 ? -more : 0;
    all = all.map((s) => s.map((p) => p.map(([x, y]): Pt => [x + dx - o.left, y - o.top])));
    return { svg, em, all };
  });
  for (const { svg, em, all } of drawn) {
    traced.set(svg, all);
    const d = all.flat().map((p) => pathOf(p, em * 0.3)).join('');
    const [title, hit, line] = svg.children;
    title.textContent = T.marks.inkTip;
    hit.setAttribute('class', 'hit');
    for (const p of [hit, line]) p.setAttribute('d', d);
    line.setAttribute('stroke-width', String(em * NIB));
    hit.setAttribute('stroke-width', String(Math.max(12, em * NIB * 3)));
  }
}

/** The drawings whose lines the eraser touches between two places on the screen, each with the strokes it takes. */
export function inkUnder(page: HTMLElement, a: Pt, b: Pt, reach: number): { id: string; strokes: number[] }[] {
  return [...page.querySelectorAll<SVGSVGElement>('svg.ink')].flatMap((svg) => {
    const o = svg.getBoundingClientRect(), from: Pt = [a[0] - o.left, a[1] - o.top], to: Pt = [b[0] - o.left, b[1] - o.top];
    const touched = (p: Pt[]) => p.some((q, k) => away(q, from, to) < reach || (k > 0 && (away(from, p[k - 1], q) < reach || away(to, p[k - 1], q) < reach || cross(from, to, p[k - 1], q))));
    const strokes = (traced.get(svg) ?? []).flatMap((s, k) => (s.some(touched) ? [k] : []));
    return strokes.length ? [{ id: svg.dataset.m!, strokes }] : [];
  });
}
const turn = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const cross = (a: Pt, b: Pt, c: Pt, d: Pt) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
