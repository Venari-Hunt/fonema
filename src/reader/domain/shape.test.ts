import { describe, expect, it } from 'vitest';
import { orp, shape, wordAt } from './shape';
import type { RawWord } from '../../shared/api';

const words = (text: string, v = 0, t0 = 0): RawWord[] =>
  text.split(' ').map((w, i) => [w, t0 + i * 0.4, t0 + i * 0.4 + 0.3, v]);
const lineText = (r: ReturnType<typeof shape>) =>
  r.lines.map((l) => '  '.repeat(l.ind) + r.words.slice(l.from, l.to).map((w) => w.w).join(' '));

describe('shape', () => {
  it('puts each sentence on its own line and steps clauses in', () => {
    const r = shape(words('His manner was not effusive. With hardly a word spoken, but with a kindly eye, he waved me to an armchair.'));
    expect(lineText(r)).toEqual([
      'His manner was not effusive.',
      'With hardly a word spoken,',
      '  but with a kindly eye,',
      '  he waved me to an armchair.',
    ]);
  });

  it('flags words that flip the meaning and marks names', () => {
    const r = shape(words('I have seldom heard Sherlock Holmes mention her. It wasn’t love.'));
    expect(r.words.filter((w) => w.neg).map((w) => w.w)).toEqual(['seldom', 'wasn’t']);
    expect(r.words.filter((w) => w.nm).map((w) => w.w)).toEqual(['Sherlock', 'Holmes']);
  });

  it('starts a line with a label where the voice changes', () => {
    const r = shape([...words('Seven! I answered.', 1), ...words('Indeed, I should have thought a little more.', 2, 2)]);
    expect(r.lines.map((l) => [l.v, l.label])).toEqual([[1, true], [1, false], [2, true]]);
    expect(r.words[3].s).toBe(2);
  });

  it('breaks long lines', () => {
    const r = shape(words('one two three four five six seven eight nine ten eleven twelve thirteen.'));
    expect(r.lines.length).toBe(2);
    expect(r.lines[1].ind).toBe(1);
  });

  it('keeps sentence numbers for the bright set', () => {
    const r = shape(words('A b. C d e. F'));
    expect(r.words.map((w) => w.s)).toEqual([0, 0, 1, 1, 1, 2]);
  });
});

describe('wordAt', () => {
  it('finds the word being spoken', () => {
    const w = [{ t: 1 }, { t: 2 }, { t: 3 }];
    expect(wordAt(w, 0.5)).toBe(-1);
    expect(wordAt(w, 2.5)).toBe(1);
    expect(wordAt(w, 9)).toBe(2);
  });
});

describe('orp', () => {
  it('picks the key letter by length, past a quote', () => {
    expect(orp('a')).toBe(0);
    expect(orp('word')).toBe(1);
    expect(orp('“Wedlock')).toBe(3);
    expect(orp('predominates')).toBe(3);
  });
});
