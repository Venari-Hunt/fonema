import { describe, expect, it } from 'vitest';
import { findWords, flatten, hitText } from './findBook';

const words = 'Você disse “don’t go”, e ela foi. Era uma noite de verão muito clara na cidade velha.'.split(' ').map((w) => ({ w }));
const lines = [{ from: 0, to: 5 }, { from: 5, to: 7 }, { from: 7, to: words.length }];
const find = (q: string) => findWords(flatten(words), lines, q);

describe('find in book', () => {
  it('ignores accents, capitals and curly quotes', () => {
    expect(find('voce')).toEqual([{ line: 0, from: 0, to: 0 }]);
    expect(find('VERAO')).toHaveLength(1);
    expect(find("don't go")).toEqual([{ line: 0, from: 2, to: 3 }]);
  });
  it('finds words that go over the end of a line, however many spaces are typed', () => {
    expect(find('foi.  era')).toEqual([{ line: 1, from: 6, to: 7 }]);
    expect(hitText(words, lines, find('ela foi. era')[0])).toBe('ela foi. Era');
  });
  it('shows a line once, and a match far into it from close by', () => {
    expect(find('a').length).toBe(0);
    expect(find('de')).toHaveLength(1);
    expect(hitText(words, lines, find('clara')[0])).toBe('… de verão muito clara na cidade velha.');
  });
  it('finds nothing for what is not there, or for spaces', () => { expect(find('xyz')).toEqual([]); expect(find('   ')).toEqual([]); });
  it('takes every place in a long book, quickly', () => {
    const long = Array.from({ length: 200_000 }, (_, i) => ({ w: i % 100 ? 'word' : 'São' }));
    const ends = Array.from({ length: 20_000 }, (_, i) => ({ from: i * 10, to: i * 10 + 10 }));
    expect(findWords(flatten(long), ends, 'sao word')).toHaveLength(2000);
  });
});
