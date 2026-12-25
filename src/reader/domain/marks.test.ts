import { describe, expect, it } from 'vitest';
import type { RawWord } from '../../shared/api';
import { bookmark, drawMarks, highlight, place, sentenceAt, spanOf } from './marks';
import { shape } from './shape';

const say = (text: string, t0 = 0, step = 0.5): RawWord[] => text.split(' ').map((w, i) => [w, t0 + i * step, t0 + i * step + 0.4, 0]);
const at = (ws: RawWord[], s: [number, number] | null) => s && ws.slice(...s).map((w) => w[0]).join(' ');

const heard = say('to sherlock homes she is always the woman i have seldom heard him mention her');
const mark = highlight(heard, 3, 8);

describe('spanOf', () => {
  it('finds the words it was made on', () => {
    expect(mark.text).toBe('she is always the woman');
    expect(spanOf(heard, mark)).toEqual([3, 8]);
  });
  it('survives a book text match: other spelling, punctuation and word count before it', () => {
    const book = say('To Sherlock Holmes , she is always THE woman. I have seldom heard him mention her', 0, 0.48);
    expect(at(book, spanOf(book, mark))).toBe('she is always THE woman.');
  });
  it('follows its words when a sync fix moves them', () => {
    const moved = heard.map(([w, a, b, v]): RawWord => [w, a + 20, b + 20, v]);
    expect(spanOf(moved, mark)).toEqual([3, 8]);
  });
  it('takes the nearest of repeated words', () => {
    const twice = [...say('i said no and then', 0), ...say('i said no again', 10)];
    expect(spanOf(twice, highlight(twice, 5, 8))).toEqual([5, 8]);
    expect(spanOf(twice, highlight(twice, 0, 3))).toEqual([0, 3]);
  });
  it('falls back to the time when the words were replaced', () => {
    const other = heard.map((w, i): RawWord => (i === 3 ? ['Shea', w[1], w[2], w[3]] : w));
    expect(spanOf(other, mark)).toEqual([3, 8]);
  });
  it('never vanishes: a time between two words takes the next one', () => {
    expect(spanOf([['a', 0, 1, 0], ['b', 9, 10, 0]], { kind: 'highlight', t0: 4, t1: 5, text: 'gone' })).toEqual([1, 2]);
  });
  it('waits for a part that is not transcribed yet', () => {
    expect(spanOf([], mark)).toBeNull();
    expect(spanOf(heard.slice(0, 2), mark)).toBeNull();
  });
  it('puts a bookmark on the word at its moment, also inside a pause or after the last word starts', () => {
    expect(spanOf(heard, bookmark(1.5, ''))).toEqual([3, 4]);
    expect(spanOf(heard, bookmark(1.2, ''))).toEqual([3, 4]);
    const n = heard.length;
    expect(spanOf(heard, bookmark(heard[n - 1][1] + 0.2, ''))).toEqual([n - 1, n]);
  });
  it('is quick on a long book', () => {
    const long = Array.from({ length: 175_000 }, (_, i): RawWord => [`w${i % 900}`, i * 0.35, i * 0.35 + 0.3, 0]);
    const marks = Array.from({ length: 500 }, (_, i) => highlight(long, i * 340, i * 340 + 12));
    const t = performance.now();
    for (const m of marks) expect(spanOf(long, m)![1] - spanOf(long, m)![0]).toBe(12);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('drawMarks', () => {
  const raw = say('He was still, as ever, deeply attracted. He had risen out of his dreams.');
  const { words, lines } = shape(raw);
  const draw = (...ms: Parameters<typeof place>[1]) => drawMarks(place(raw, ms), words, lines, 0, lines.length);
  const text = (r: { from: number; to: number }) => words.slice(r.from, r.to).map((w) => w.w).join(' ');

  it('cuts a line at the highlight, and ends it once over all its lines', () => {
    const runs = [...draw(highlight(raw, 1, 6))].flatMap(([, d]) => d.runs);
    expect(runs.filter((r) => r.m).map(text).join(' ')).toBe('was still, as ever, deeply');
    expect(runs.filter((r) => r.end).length).toBe(1);
    expect(runs.map(text).join(' ')).toContain('He was');
  });
  it('shows the newest where two overlap, and the older one still ends where it is seen', () => {
    const old = { ...highlight(raw, 0, 4), made: 1 }, fresh = { ...highlight(raw, 2, 6), made: 2 };
    const runs = [...draw(fresh, old)].flatMap(([, d]) => d.runs).filter((r) => r.m);
    expect(runs.filter((r) => r.m === old).map(text).join(' ')).toBe('He was');
    expect(runs.filter((r) => r.end).map((r) => r.m)).toEqual([old, fresh]);
  });
  it('puts what a mark is linked to beside it, with or without a note', () => {
    const h = highlight(raw, 0, 2);
    const out = drawMarks(place(raw, [h]), words, lines, 0, lines.length, (m) => (m.id === h.id ? ['Vidas Secas'] : []));
    expect([...out.values()].flatMap((d) => d.notes)).toEqual([{ m: h, links: ['Vidas Secas'] }]);
  });

  it('folds the line being read, also from inside its last word, and puts each note once', () => {
    const b = { ...bookmark(words[lines[1].to - 1].t + 0.3, ''), note: 'here' };
    expect(draw(b).get(1)).toEqual({ runs: [], folds: [b], notes: [{ m: b, links: [] }] });
    const h = { ...highlight(raw, 0, words.length), note: 'all of it' };
    expect([...draw(h).values()].filter((d) => d.notes.length).length).toBe(1);
    expect(draw(h).get(lines.length - 1)!.notes).toEqual([{ m: h, links: [] }]);
  });
  it('draws only the part on screen', () => {
    const h = highlight(raw, 0, words.length);
    expect([...drawMarks(place(raw, [h]), words, lines, 1, 2).keys()]).toEqual([1]);
    expect(drawMarks([], words, lines, -1, 0).size).toBe(0);
  });
  it('finds the sentence a word is in', () => {
    const [from, to] = sentenceAt(words, 9);
    expect(text({ from, to })).toBe('He had risen out of his dreams.');
  });
});
