import { describe, expect, it } from 'vitest';
import type { Book, DiaryEntry } from '../../shared/api';
import { bareEnd, bars, byKey, dayOf, lastReview, linesOf, momentOf, placeOf, yearOf } from './diary';

const at = (day: string) => new Date(`${day}T12:00`).getTime() / 1000;
const e = (day: string, more: Partial<DiaryEntry> = {}): DiaryEntry => ({ id: at(day), on: at(day), done: true, at: 0, again: false, grade: 0, text: '', ...more });
const b = (id: string, diary?: DiaryEntry[], more: Partial<Book> = {}) => ({ id, diary, ...more }) as Book;

describe('diary', () => {
  it('has every line, the newest first, also of books without any', () => {
    const lines = linesOf([b('a', [e('2026-11-02'), e('2026-12-20')]), b('b'), b('c', [e('2026-12-20', { id: at('2026-12-20') + 1 })])]);
    expect(lines.map((l) => [l.book.id, dayOf(l.entry.on)])).toEqual([['c', '2026-12-20'], ['a', '2026-12-20'], ['a', '2026-11-02']]);
  });
  it('puts what is said after the end on the line the end got', () => {
    const end = e('2026-12-20', { grade: 8 }), said = e('2026-12-01', { done: false, at: 30, text: 'Slow.' });
    expect(bareEnd(b('a', [said, end], { finished: true }))).toBe(end);
    expect(lastReview(b('a', [said, end]))).toBe(said);
    // started again, said already, still being read, or no line at all: a new one
    expect([b('a', [end]), b('a', [{ ...end, text: 'Good.' }], { finished: true }), b('a', [said], { finished: true }), b('a', undefined, { finished: true })].map(bareEnd)).toEqual([undefined, undefined, undefined, undefined]);
  });
  it('is never at 0% or 100% while reading', () => {
    expect([0, 50, 100].map((t) => placeOf({ duration: 100 }, t))).toEqual([1, 50, 99]);
  });
  it('keeps the moment of a day left as it was', () => {
    const was = at('2026-12-20') + 60;
    expect([momentOf('2026-12-20', '2026-12-28', was), momentOf('2026-12-28', '2026-12-28', was), momentOf('2026-12-19', '2026-12-28', was), momentOf('2026-12-28', '2026-12-28')]).toEqual([was, 0, at('2026-12-19'), 0]);
  });
  it('counts the year and the stars', () => {
    const lines = linesOf([b('a', [e('2025-12-31'), e('2026-01-01', { again: true, text: 'Yes.' }), e('2026-02-01', { done: false, at: 9, text: 'Hm.' })])]);
    expect(yearOf(lines, '2026')).toEqual({ done: 1, again: 1, reviews: 2 });
    expect(bars([{ grade: 1 }, { grade: 10 }, { grade: 10 }, { grade: 0 }, {}])).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 2]);
  });
  it('sets stars by the keys', () => {
    expect([['ArrowRight', 9], ['ArrowRight', 10], ['ArrowDown', 0], ['3', 1], ['0', 8], ['End', 2], ['6', 2], ['a', 2]].map(([k, n]) => byKey(k as string, n as number))).toEqual([10, 10, 0, 6, 0, 10, null, null]);
  });
});
