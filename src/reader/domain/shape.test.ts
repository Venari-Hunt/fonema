import { describe, expect, it } from 'vitest';
import { audioOnly, orp, shape, wordAt } from './shape';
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

  it('marks what only the audio says', () => {
    // the book's own words: all but "He looked up." and "to you"
    const runs: [number, number, number][] = [[0, 0, 4], [7, 4, 4], [13, 8, 3]];
    expect(audioOnly(runs, 16)).toEqual([[4, 7], [11, 13]]);
    expect(audioOnly(runs, 18).at(-1)).toEqual([16, 18]);
    expect(audioOnly(undefined, 16)).toEqual([]);
    const raw = words('He is in here. He looked up. Did I not say to you that you waited?');
    const r = shape(raw, undefined, undefined, audioOnly(runs, 16));
    const said = r.lines.filter((l) => l.said).map((l) => [l.said, !!l.saidStart, l.para, raw.slice(l.from, l.to).map((w) => w[0]).join(' ')]);
    expect(said).toEqual([['own', true, true, 'He looked up.'], ['in', true, false, 'to you']]);
    // the book goes on in a paragraph of its own after a whole sentence, and in the same one after a few words
    expect(r.lines.find((l) => l.from === 7)).toMatchObject({ para: true });
    expect(r.lines.find((l) => l.from === 13)).toMatchObject({ para: false });
    expect(r.lines.find((l) => l.from === 13)?.said).toBeUndefined();
    expect(r.words.filter((w) => w.said)).toHaveLength(5);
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

describe('paragraphs', () => {
  const starts = (r: ReturnType<typeof shape>) => r.lines.filter((l) => l.para).map((l) => r.words[l.from].w);
  const sentence = (first: string, t0: number, v = 0) => words(first + ' of all he saw the old house again and went up the long road to it slowly.', v, t0);

  it('open at a long breath once the last one has some length, never inside a sentence', () => {
    const a = sentence('First', 0), b = sentence('Second', 8), c = sentence('Third', 18), d = sentence('Fourth', 26);
    // 17 words before Second is too short; Third comes after a breath; Fourth goes on at once
    expect(starts(shape([...a, ...b, ...c, ...d]))).toEqual(['First', 'Third']);
  });
  it('open where the voice or the quoted speaker changes', () => {
    expect(starts(shape([...words('Seven! I answered.', 1), ...words('Indeed so.', 2, 2)]))).toEqual(['Seven!', 'Indeed']);
    expect(starts(shape(words('“Where to?” “Baker Street.” He sat down. “Go.”')))).toEqual(['“Where', '“Baker']);
  });
  it('keep a sentence whole when its voice changes inside, and name the voice each one opens with', () => {
    const r = shape([...words('If your friend,', 2), ...words('she said,', 1, 2), ...words('would stop.', 2, 3), ...words('She sat.', 1, 4), ...words('Yes.', 1, 9), ...words('So,', 2, 10), ...words('he said.', 1, 11), ...words('I left.', 1, 14)]);
    expect(r.lines.filter((l) => l.para).map((l) => [r.words[l.from].w, l.v, l.paraLabel])).toEqual([['If', 2, true], ['She', 1, true], ['So,', 2, true]]);
  });
  it('are the book\'s own when it has them, also after a heading without a full stop', () => {
    const raw = words('Read by Sam. Chapter one The old woman, he said. She sat. And so it was.');
    const at = new Set([3, 5, 12]);
    const r = shape(raw, undefined, at);
    expect(starts(r)).toEqual(['Read', 'Chapter', 'The', 'And']);
    expect(lineText(r)).toContain('Chapter one');
    for (let cut = 1; cut < raw.length; cut++) expect(shape(raw, shape(raw.slice(0, cut), undefined, at), at).lines).toEqual(r.lines);
  });
  it('never grow without end', () => {
    const r = shape(words(Array(60).fill('He went on and on.').join(' ')));
    const at = r.lines.filter((l) => l.para).map((l) => l.from);
    expect(at).toEqual([0, 120, 240]);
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

describe('shape, piece by piece', () => {
  // two voices, gaps, names that run across a split, clauses and pauses: every split point must give the same layout
  const text = 'Sherlock Holmes said, “I never guess, because it is a shocking habit.” Watson looked at him, and nodded. '
    + 'But the man who came from Baker Street did not stop; he went on, although nobody asked him to, until Irene Adler spoke.';
  const raw: RawWord[] = [];
  for (let k = 0; k < 6; k++) {
    const t0 = raw.length ? raw[raw.length - 1][2] + (k % 2 ? 2 : 0.2) : 0;
    raw.push(...words(text, k % 3 === 2 ? 1 : 0, t0));
  }
  const strip = (s: ReturnType<typeof shape>) => ({ words: s.words, lines: s.lines });
  const whole = strip(shape(raw));

  it('matches shaping the whole book at once, whatever the split', () => {
    for (let cut = 1; cut < raw.length; cut++) expect(strip(shape(raw, shape(raw.slice(0, cut))))).toEqual(whole);
  });
  it('matches over many small pieces', () => {
    let s = shape(raw.slice(0, 7));
    for (let n = 7; n < raw.length; n += 7) s = shape(raw.slice(0, Math.min(raw.length, n + 7)), s);
    expect(strip(s)).toEqual(whole);
  });
  it('keeps finished lines as the same objects and leaves the old result alone', () => {
    const a = shape(raw.slice(0, 100));
    const before = JSON.stringify(strip(a));
    const b = shape(raw, a);
    expect(b.lines[0]).toBe(a.lines[0]);
    expect(b.words[50]).toBe(a.words[50]);
    expect(JSON.stringify(strip(a))).toBe(before);
  });
});
