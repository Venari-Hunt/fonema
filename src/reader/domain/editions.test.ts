import { describe, expect, it } from 'vitest';
import { besideOf, pairEditions, sentenceOf, sentencesOf, SURE, type Sentence } from './editions';

const split = (s: string) => s.split(' ');
const texts = (words: string[], sents: Sentence[]) => sents.map((s) => words.slice(s.from, s.to).join(' '));

describe('sentencesOf', () => {
  it('ends one at a full stop, not at a title or an initial', () => {
    const w = split('Mr. Holmes met J. Watson. “Who is it?” he said. He left.');
    expect(texts(w, sentencesOf(w, new Set()))).toEqual(['Mr. Holmes met J. Watson.', '“Who is it?” he said.', 'He left.']);
  });
  it('ends one with its paragraph', () => {
    const w = split('CHAPTER ONE The rain fell. It was cold.');
    const s = sentencesOf(w, new Set([0, 2]));
    expect(texts(w, s)).toEqual(['CHAPTER ONE', 'The rain fell.', 'It was cold.']);
    expect(s.map((x) => x.para)).toEqual([true, true, false]);
  });
  it('has every word once', () => {
    const w = split('no stop at all here'), s = sentencesOf(w, new Set());
    expect(s).toEqual([{ from: 0, to: 5, para: true }]);
    expect(sentencesOf([], new Set())).toEqual([]);
  });
});

/** The same numbers every run. */
const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const SYL = split('ba ce di fo gu la me ni po ru sa te vi zo ka he jo lu mi xa');
/** A made-up book of n sentences: a few common words, many rare ones, names. Each word also has a "translation" of its own. */
function book(n: number, seed: number) {
  const r = dice(seed), word = (k: number, salt: number) => { const d = dice(k * 7919 + salt); return Array.from({ length: 2 + Math.floor(d() * 2.5) }, () => SYL[Math.floor(d() * SYL.length)]).join(''); };
  const sents: number[][] = Array.from({ length: n }, () => Array.from({ length: 4 + Math.floor(r() * r() * 30) }, () => Math.floor(r() ** 3 * 2500)));
  const say = (s: number[], salt: number) => s.map((k) => (k % 97 === 5 ? `N${word(k, 1)}` : word(k, salt)));
  return { sents, say };
}
/** One text: its sentences given as groups of the book's sentence numbers; a group is one printed sentence. */
function print(groups: number[][], sents: number[][], say: (s: number[], salt: number) => string[], salt: number) {
  const words: string[] = [], of: number[][] = [], s: Sentence[] = [];
  groups.forEach((g, i) => { const from = words.length; g.forEach((k) => words.push(...say(sents[k], salt))); words[words.length - 1] += '.'; s.push({ from, to: words.length, para: i % 5 === 0 }); of.push(g); });
  return { words, s, of };
}
/** The share of the sentences of A laid beside one that says the same. */
function right(pairs: ReturnType<typeof pairEditions>['pairs'], a: number[][], b: number[][]) {
  let good = 0, all = 0;
  const inB = new Set(b.flat());
  for (const [i, n, j, m] of pairs) for (let x = i; x < i + n; x++) for (const k of a[x]) { if (!inB.has(k)) continue; all++; if (b.slice(j, j + m).some((g) => g.includes(k))) good++; }
  return good / all;
}

describe('pairEditions', () => {
  const N = 900, { sents, say } = book(N, 7), one = Array.from({ length: N }, (_, k) => [k]);
  const a = print(one, sents, say, 1);

  it('pairs a translation that joins, leaves out and adds sentences', () => {
    const r = dice(3), groups: number[][] = [];
    for (let k = 0; k < N; k++) { const x = r(); if (x < 0.04) continue; if (x < 0.14 && k + 1 < N) groups.push([k, ++k]); else groups.push([k]); }
    // a page only this edition has
    const more = book(12, 99), b = print(groups, sents, say, 2), extra = print(Array.from({ length: 12 }, (_, k) => [k]), more.sents, more.say, 2);
    const at = 400, w = b.s[at].from, n = extra.words.length;
    const words = [...b.words.slice(0, w), ...extra.words, ...b.words.slice(w)];
    const s = [...b.s.slice(0, at), ...extra.s.map((x) => ({ ...x, from: x.from + w, to: x.to + w })), ...b.s.slice(at).map((x) => ({ ...x, from: x.from + n, to: x.to + n }))];
    const of = [...b.of.slice(0, at), ...extra.of.map(() => [-1]), ...b.of.slice(at)];
    const { pairs, sure } = pairEditions(a.words, a.s, words, s);
    expect(right(pairs, a.of, of)).toBeGreaterThan(0.95);
    expect(sure).toBeGreaterThan(SURE);
    // every sentence of both, once, in order
    let i = 0, j = 0;
    for (const [x, n1, y, m] of pairs) { expect([x, y]).toEqual([i, j]); i += n1; j += m; }
    expect([i, j]).toEqual([a.s.length, s.length]);
  });
  it('finds the part of a longer book', () => {
    const part = print(one.slice(500, 700), sents, say, 2), { pairs, sure } = pairEditions(part.words, part.s, a.words, a.s);
    expect(right(pairs, part.of, a.of)).toBeGreaterThan(0.9);
    expect(sure).toBeGreaterThan(SURE);
  });
  it('knows two books that have nothing to do with each other', () => {
    const o = book(700, 1234), b = print(one.slice(0, 700), o.sents, o.say, 5);
    expect(pairEditions(a.words, a.s, b.words, b.s).sure).toBeLessThan(SURE);
  });
  it('takes very short texts', () => {
    const w = split('One.'), s = sentencesOf(w, new Set());
    expect(pairEditions(w, s, w, s).pairs).toEqual([[0, 1, 0, 1]]);
  });
});

describe('besideOf', () => {
  const sents = (n: number, paras: number[]): Sentence[] => Array.from({ length: n }, (_, k) => ({ from: k * 10, to: k * 10 + 10, para: paras.includes(k) }));
  const sa = sents(4, [0, 2]), sb = sents(7, [0, 3, 5]);
  // the other edition has sentences 2 and 6 for itself
  const pairs: [number, number, number, number][] = [[0, 1, 0, 1], [1, 1, 1, 1], [2, 0, 2, 1], [2, 1, 3, 2], [3, 1, 5, 1], [4, 0, 6, 1]];
  const pairA = Int32Array.from([0, 1, 3, 4]);

  it('finds the sentence of a word', () => { expect([0, 9, 10, 39].map((w) => sentenceOf(sa, w))).toEqual([0, 0, 1, 3]); });
  it('gives whole paragraphs, and what stands between', () => {
    expect(besideOf(pairs, pairA, sa, sb, 0, 20)).toEqual([0, 3]);
    expect(besideOf(pairs, pairA, sa, sb, 30, 40)).toEqual([5, 7]);
  });
  it('is empty with nothing to show', () => { expect(besideOf(pairs, pairA, sa, sb, 5, 5)).toEqual([0, 0]); expect(besideOf([], pairA, [], [], 0, 5)).toEqual([0, 0]); });
});
