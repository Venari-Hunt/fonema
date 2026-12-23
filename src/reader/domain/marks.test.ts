import { describe, expect, it } from 'vitest';
import type { RawWord } from '../../shared/api';
import { bookmark, highlight, spanOf } from './marks';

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
