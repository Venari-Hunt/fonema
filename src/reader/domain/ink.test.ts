import { describe, expect, it } from 'vitest';
import type { RawWord } from '../../shared/api';
import { away, boxOf, drawing, pathOf, pin, read, strokesOf, thin, trace, write, type Pt, type Spot, type Stroke } from './ink';
import { spanOf } from './marks';

/** A page of `n` words, each 4 em wide with 1 em between, that break into rows of `row` words; 2 em from row to row. */
const page = (n: number, row: number, em = 20): Spot[] => Array.from({ length: n }, (_, i) => {
  const x = 100 + (i % row) * 5 * em, y = 50 + Math.floor(i / row) * 2 * em;
  return { i, l: x, r: x + 4 * em, t: y, b: y + 1.2 * em, em };
});
const col = (row: number, em = 20) => ({ l: 100, r: 100 + row * 5 * em });
const at = (ws: Spot[]) => (i: number) => ws.find((w) => w.i === i);
const line = (a: Pt, b: Pt, n = 20): Pt[] => Array.from({ length: n + 1 }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
const ring = (x: number, y: number, w: number, h: number): Pt[] => Array.from({ length: 41 }, (_, k) => [x + (w / 2) * Math.cos((k / 20) * Math.PI), y + (h / 2) * Math.sin((k / 20) * Math.PI)]);
/** Every point drawn is near one of the points it was drawn from. */
const near = (got: Pt[], from: Pt[], tol: number) => got.every((p) => from.some((q, k) => k > 0 && away(p, from[k - 1], q) < tol));

const wide = page(12, 6);

describe('pin and trace', () => {
  it('an underline comes back where it was drawn', () => {
    const under = line([100, 78], [480, 78]), s = pin(under, wide, col(6))!;
    expect(s).toMatchObject({ on: 'words', a: 0, b: 3 });
    const got = trace(s, at(wide), col(6))!;
    expect(got).toHaveLength(1);
    expect(near(got[0], under, 0.5)).toBe(true);
  });
  it('and breaks with its words, each still underlined from edge to edge', () => {
    const s = pin(line([100, 78], [480, 78]), wide, col(6))!, slim = page(12, 2), got = trace(s, at(slim), col(2))!;
    expect(got.map(boxOf)).toEqual([{ l: 100, r: 280, t: 78, b: 78 }, { l: 100, r: 280, t: 118, b: 118 }]);
  });
  it('a line under words belongs to them, not to the row below', () => {
    expect(pin(line([300, 85], [480, 86]), wide, col(6))).toMatchObject({ a: 2, b: 3 });
  });
  it('grows with the text', () => {
    const s = pin(line([100, 78], [480, 78]), wide, col(6))!, got = trace(s, at(page(12, 6, 40)), col(6, 40))!;
    expect(boxOf(got[0])).toEqual({ l: 100, r: 860, t: 106, b: 106 });
  });
  it('a ring around three words opens where they break', () => {
    const r = ring(340, 62, 310, 40), s = pin(r, wide, col(6))!;
    expect(s).toMatchObject({ on: 'words', a: 1, b: 3 });
    expect(near(trace(s, at(wide), col(6))!.flat(), r, 1.5)).toBe(true);
    expect(new Set(trace(s, at(page(12, 2)), col(2))!.map((p) => boxOf(p).t < 85)).size).toBe(2);
  });
  it('a ring around one word stays around it', () => {
    const s = pin(ring(240, 62, 110, 40), wide, col(6))!;
    expect(s).toMatchObject({ on: 'box', a: 1, b: 1 });
    const b = boxOf(trace(s, at(page(12, 1)), col(1))!.flat());
    expect((b.l + b.r) / 2).toBeCloseTo(140, 0);
    expect((b.t + b.b) / 2).toBeCloseTo(102, 0);
  });
  it('a ring around both rows holds every word of them', () => {
    const s = pin(ring(390, 82, 640, 110), wide, col(6))!;
    expect(s).toMatchObject({ on: 'box', a: 0, b: 11 });
    const slim = page(12, 3), b = boxOf(trace(s, at(slim), col(3))!.flat());
    expect(b.l < 100 && b.r > 380 && b.t < 50 && b.b > slim[11].b).toBe(true);
  });
  it('ink in the margin stays in the margin, by the row of its word', () => {
    const s = pin(ring(60, 100, 30, 30), wide, col(6))!;
    expect(s).toMatchObject({ on: 'left', a: 6, b: 6 });
    const b = boxOf(trace(s, at(page(12, 5)), col(5))!.flat());
    expect(b.r).toBeCloseTo(75, 0);
    expect((b.t + b.b) / 2).toBeCloseTo(100, 0);
  });
  it('right of the text it keeps its distance from the text’s edge', () => {
    const s = pin(ring(740, 62, 30, 30), wide, col(6))!;
    expect(s).toMatchObject({ on: 'right', a: 5, b: 5 });
    expect(boxOf(trace(s, at(page(12, 3)), col(3))!.flat()).l).toBeCloseTo(425, 0);
  });
  it('a bar along rows grows with them', () => {
    const s = pin(line([85, 50], [85, 112]), wide, col(6))!;
    expect(s).toMatchObject({ on: 'left', a: 0, b: 11 });
    const b = boxOf(trace(s, at(page(12, 2)), col(2))!.flat());
    expect([b.l, b.t]).toEqual([85, 50]);
    expect(b.b).toBeGreaterThan(260);
  });
  it('the letters of one note share a place', () => {
    const first = pin(ring(150, 80, 14, 14), wide, col(6))!, next = pin(ring(210, 80, 14, 14), wide, col(6), first)!;
    expect(next).toMatchObject({ on: 'box', a: first.a, b: first.a });
  });
  it('a dot is a stroke, and a page without words takes none', () => {
    const s = pin([[140, 60]], wide, col(6))!, got = trace(s, at(wide), col(6))!;
    expect(got[0][0][0]).toBeCloseTo(140, 0);
    expect(pathOf(got[0], 6)).toMatch(/^M140 60h/);
    expect(pin([[1, 1]], [], col(6))).toBeNull();
  });
  it('words that are not on the page draw nothing', () => {
    expect(trace(pin(line([100, 78], [480, 78]), wide, col(6))!, () => undefined, col(6))).toBeNull();
  });
  it('a smaller margin takes smaller ink', () => {
    const s = pin(ring(60, 100, 30, 30), wide, col(6))!, b = boxOf(trace(s, at(wide), col(6), 0.5)!.flat());
    expect(b.l).toBeCloseTo(100 - 55 / 2, 0);
  });
});

describe('saved strokes', () => {
  const s: Stroke = { on: 'words', a: 0, b: 4, p: [0, -12, 980, 4, 1000, 1100] };
  it('read back as written', () => {
    expect(write(s)).toBe('w0-4:0 -12 980 4 1000 1100');
    for (const x of [s, { on: 'box', a: 2, b: 2, p: [1, 2] }, { on: 'left', a: 0, b: 1, p: [-5, 6] }, { on: 'right', a: 0, b: 0, p: [5, 6] }] as Stroke[]) expect(read(write(x))).toEqual(x);
  });
  it('what is no stroke is null', () => { for (const x of ['', 'w0-4:', 'x0-1:1 2', 'w0-1:1 2', 'b0-1:1', 'b3-1:1 2', 'b0-1:1 2.5']) expect(read(x)).toBeNull(); });
});

describe('a drawing as a mark', () => {
  const words = 'the spice must flow said the baron to his nephew in the dark'.split(' ').map((w, i): RawWord => [w, i, i + 0.8, 0]);
  const lineOf = (i: number): [number, number] => (i < 4 ? [0, 4] : [4, 13]);
  it('quotes the words it is on, and counts from the first of them', () => {
    const m = drawing(words, lineOf, [{ on: 'words', a: 1, b: 3, p: [0, 0, 0, 2, 1000, 0] }], 'l1');
    expect(m).toMatchObject({ kind: 'ink', text: 'spice must flow', t0: 1, t1: 3.8, label: 'l1', ink: ['w0-2:0 0 0 2 1000 0'] });
    expect(strokesOf(m, ...spanOf(words, m)!)).toEqual([{ on: 'words', a: 1, b: 3, p: [0, 0, 0, 2, 1000, 0] }]);
  });
  it('beside the text it quotes the line it stands by', () => {
    const m = drawing(words, lineOf, [{ on: 'left', a: 6, b: 6, p: [-900, 0] }], '');
    expect(m.text).toBe('said the baron to his nephew in the dark');
    expect(m.ink).toEqual(['l2-2:-900 0']);
  });
  it('goes on with more strokes and keeps what it was', () => {
    const old = { ...drawing(words, lineOf, [{ on: 'box', a: 6, b: 6, p: [500, 500] }], 'l2'), note: 'who?' };
    const m = drawing(words, lineOf, [...strokesOf(old, 6, 7), { on: 'box', a: 4, b: 4, p: [1, 1] }], 'l2', old);
    expect(m).toMatchObject({ id: old.id, note: 'who?', made: old.made, text: 'said the baron', ink: ['b2-2:500 500', 'b0-0:1 1'] });
  });
  it('keeps its share of the way when the words became more', () => {
    const m = { text: 'one two three', ink: ['w0-2:0 0 0 2 1000 0', 'b1-1:1 2'] };
    expect(strokesOf(m, 10, 15)).toEqual([{ on: 'words', a: 10, b: 14, p: [0, 0, 0, 4, 1000, 0] }, { on: 'box', a: 12, b: 12, p: [1, 2] }]);
  });
});

it('thin keeps corners and drops what lies between', () => {
  expect(thin([...line([0, 0], [50, 0]), ...line([50, 0], [50, 50]).slice(1)], 0.5)).toEqual([[0, 0], [50, 0], [50, 50]]);
});
