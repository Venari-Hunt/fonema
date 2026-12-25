import { expect, test } from 'vitest';
import { drawPart, findPage, heardOf, lastPage, noteName, noteOf, pageAt, pageRange, pieces, type Doc, type Draw, type PNode } from './page';

/** Marks every word of a text as the book's, as epub.rs does. */
const w = (s: string) => s.replace(/\S+/g, (x) => `\u0001${x}`);
const words = (n: PNode): number => (typeof n === 'string' ? n.split('\u0001').length - 1 : (n.slice(2) as PNode[]).reduce((s, k) => s + words(k), 0));
const doc = (...pages: PNode[][]): Doc => {
  let at = 0;
  const sections = pages.map((kids, i) => { const n = kids.reduce((s, k) => s + words(k), 0); const s = { file: `${i}.xhtml`, at, n, sheets: [], attrs: {}, kids }; at += n; return s; });
  return { v: 1, words: at, sheets: [], sections, files: {} };
};
const all = (d: Doc) => heardOf(d, [[0, 0, d.words]]);
/** What is drawn, as short text: tag(kids), and +from-to for words the book lacks. */
const show = (ds: Draw[]): string => ds.map((d) => (d.k === 'text' ? d.pieces.map((p) => p.text).join('') : d.k === 'extra' ? `+${d.from}-${d.to}` : `${d.tag}(${show(d.kids)})`)).join('');
const drawn = (d: Doc, heard: Int32Array, from: number, to: number) => drawPart(d, heard, from, to).map((s) => show(s.kids));

test('heardOf maps book words to heard words and leaves the skipped ones out', () => {
  expect([...heardOf({ words: 6 }, [[0, 1, 2], [5, 4, 1]])]).toEqual([-1, 0, 1, -1, 5, -1]);
});

test('pieces keeps the space after a word out of it', () => {
  expect(pieces('\u0001Hello \u0001world.', 4, -1)).toEqual({ out: [{ text: 'Hello', word: 4 }, { text: ' ', word: -1 }, { text: 'world.', word: 5 }], at: 6, open: 5 });
});

test('pieces goes on with a word that an element cut, as a drop cap does', () => {
  const cap = pieces('\u0001P', 0, -1);
  expect(pieces('aul \u0001lay', cap.at, cap.open).out).toEqual([{ text: 'aul', word: 0 }, { text: ' ', word: -1 }, { text: 'lay', word: 1 }]);
});

test('an ornament is drawn but is no word', () => {
  expect(pieces('\u0002* * *', 3, 2)).toEqual({ out: [{ text: '* * *', word: -1 }], at: 3, open: -1 });
});

test('a part shows whole paragraphs, so one its edge cuts is in both parts', () => {
  const d = doc([['p', 0, w('one two')], ['p', 0, w('three four')], ['p', 0, w('five six')]]);
  expect(drawn(d, all(d), 0, 3)).toEqual(['p(one two)p(three four)']);
  expect(drawn(d, all(d), 3, 6)).toEqual(['p(three four)p(five six)']);
});

test('a heading the reader skips stays, a long unread part goes', () => {
  const licence = w(Array(60).fill('licence').join(' '));
  const d = doc([['h1', 0, w('Loomings')], ['p', 0, w('Call me')]], [['p', 0, licence], ['p', 0, w('Ishmael now')]]);
  const heard = heardOf(d, [[0, 1, 2], [2, 63, 2]]);
  expect(drawn(d, heard, 0, 4)).toEqual(['h1(Loomings)p(Call me)', 'p(Ishmael now)']);
});

test('a page with nothing heard is left out', () => {
  const d = doc([['p', 0, w('copyright page')]], [['p', 0, w('the story')]]);
  expect(drawn(d, heardOf(d, [[0, 2, 2]]), 0, 2)).toEqual(['p(the story)']);
});

test('words the book lacks go after the paragraph they follow, or open the page', () => {
  const d = doc([['div', 0, ['p', 0, w('one two')], ['p', 0, w('three four')]]]);
  expect(drawn(d, heardOf(d, [[1, 0, 2], [5, 2, 2]]), 0, 7)).toEqual(['+0-1div(p(one two)+3-5p(three four))']);
});

test('words the book lacks never land inside a table or a list', () => {
  const d = doc([['ul', 0, ['li', 0, w('one')], ['li', 0, w('two')]]]);
  expect(drawn(d, heardOf(d, [[0, 0, 1], [2, 1, 1]]), 0, 3)).toEqual(['ul(li(one)li(two))+1-2']);
});

test('a part the book has nothing of still shows what is said', () => {
  const d = doc([['p', 0, w('one')]]);
  expect(drawn(d, heardOf(d, []), 0, 3)).toEqual(['+0-3']);
});

test('every heard word is drawn once', () => {
  const d = doc([['p', 0, w('a b c')], ['blockquote', 0, ['p', 0, w('d e')], ['p', 0, w('f')]]]);
  const got: number[] = [];
  const walk = (x: Draw) => { if (x.k === 'text') x.pieces.forEach((p) => p.word >= 0 && got.push(p.word)); else if (x.k === 'el') x.kids.forEach(walk); else for (let i = x.from; i < x.to; i++) got.push(i); };
  drawPart(d, heardOf(d, [[0, 0, 2], [4, 3, 3]]), 0, 9).forEach((s) => s.kids.forEach(walk));
  expect(got.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test('pageAt names the page a word is on', () => {
  const pages: [number, string][] = [[3, 'ix'], [10, '1'], [20, '2']];
  expect([0, 3, 9, 10, 99].map((i) => pageAt(pages, i))).toEqual(['', 'ix', 'ix', '1', '2']);
  expect(pageAt(undefined, 5)).toBe('');
});

test('lastPage is the last one with a number', () => {
  expect(lastPage([[3, 'ix'], [10, '1'], [20, '782'], [30, 'A1']])).toBe('782');
  expect(lastPage([[3, 'ix']])).toBe('');
  expect(lastPage(undefined)).toBe('');
});

test('findPage takes a number, a roman numeral in any case, and the page before a gap', () => {
  const pages: [number, string][] = [[0, 'xi'], [3, 'xii'], [10, '3'], [20, '4'], [30, '7'], [40, 'A1']];
  const name = (typed: string) => pages[findPage(pages, typed)]?.[1];
  expect(['4', ' 4 ', '04', 'XII', 'a1', '5', '6', '7'].map(name)).toEqual(['4', '4', '4', 'xii', 'A1', '4', '4', '7']);
  expect(['', '1', '8', '-4', '4.5', 'xx', '4a'].map((t) => findPage(pages, t))).toEqual([-1, -1, -1, -1, -1, -1, -1]);
});

test('findPage in a book whose numbers start again takes the first', () => {
  expect(findPage([[0, '1'], [5, '2'], [9, '1'], [14, '3']], '1')).toBe(0);
});

test('pageRange is the numbered pages, or all when none has a number', () => {
  expect(pageRange([[0, 'xii'], [10, '3'], [20, '782'], [30, 'A1']])).toEqual(['3', '782']);
  expect(pageRange([[0, 'i'], [10, 'ii']])).toEqual(['i', 'ii']);
  expect(findPage([[0, 'i'], [10, 'ii']], '1')).toBe(-1);
});

const ref = (k: number, label: string): PNode => ['sup', { frame: true }, ['a', { ref: k }, `\u0002${label}`]];
const back = (label: string): PNode => ['a', { back: true }, `\u0002${label}`];
/** Two paragraphs with a number each, and their notes at the end: 0-3 and 4-6 are the text, 7-8 and 9-10 the notes. */
const noted = () => doc([['p', 0, w('one two'), ref(0, '1'), '. ', w('three four')], ['p', 0, w('five'), ref(1, '2'), w(' six seven')], ['hr', 0], ['section', 0, ['h3', 0, w('Notes')], ['p', { note: 0 }, back('1'), '\u0002. ', w('first note')], ['p', { note: 1 }, back('2'), ' ', w('second note')]]]);

test('a number in a word leaves the word whole, and glows with nothing', () => {
  const d = noted(), [s] = drawPart(d, heardOf(d, [[0, 0, 7]]), 0, 7);
  const p = s.kids[0] as Draw & { k: 'el' };
  expect(p.kids.flatMap((k) => (k.k === 'text' ? k.pieces : [])).filter((x) => x.text.trim())).toEqual([{ text: 'one', word: 0 }, { text: 'two', word: 1 }, { text: '.', word: 1 }, { text: 'three', word: 2 }, { text: 'four', word: 3 }]);
});

test('notes the audio skips are not on the page, nor their heading and rule', () => {
  const d = noted();
  expect(drawn(d, heardOf(d, [[0, 0, 7]]), 0, 7)).toEqual(['p(one twosup(a(1)). three four)p(fivesup(a(2)) six seven)']);
});

test('notes read aloud stand after the paragraph they are heard in, in the order heard', () => {
  const d = noted();
  // both after the first sentence, then the text goes on; between them a word the book lacks
  const heard = heardOf(d, [[0, 0, 2], [2, 8, 2], [5, 10, 2], [7, 2, 5]]);
  expect(drawn(d, heard, 0, 12)).toEqual(['p(one twosup(a(1)). three four)p(a(1). first note)+4-5p(a(2) second note)p(fivesup(a(2)) six seven)']);
});

test('a note of a list is a paragraph of its own when it is read', () => {
  const d = doc([['p', 0, w('one two'), ref(0, '1')], ['ol', 0, ['li', { note: 0 }, ['p', 0, w('the note')]], ['li', { note: 1 }, w('not read')]]], [['p', 0, w('three')]]);
  expect(drawn(d, heardOf(d, [[0, 0, 4], [4, 6, 1]]), 0, 5)).toEqual(['p(one twosup(a(1)))div(p(the note))', 'p(three)']);
});

test('noteOf gives a note without its number and its way back', () => {
  const d = doc([
    ['p', 0, w('one'), ref(0, '[1]'), ref(1, '*'), ref(2, '3')],
    ['div', { note: 0 }, '\n ', ['p', 0, '\u0002[', back('1'), '\u0002] ', w('From the '), ['i', 0, w('French.')], '\n'], ['p', 0, w('See '), ref(2, '3'), ' ', back('↩')]],
    ['p', { note: 1 }, w('* (Not) a list')],
    ['table', 0, ['tr', { note: 2 }, ['td', 0, w('3.')], ['td', 0, w('3 cats'), ['span', { type: 'pagebreak' }, '\u000212'], ['br', 0], ['img', { src: 'a.png', alt: 'A cat' }]]]],
  ]);
  expect(noteOf(d, 0)).toEqual([['From the ', { tag: 'i', kids: ['French.'] }], ['See ', { ref: 2, label: '3' }]]);
  expect(noteOf(d, 1)).toEqual([['(Not) a list']]);
  expect(noteOf(d, 2)).toEqual([['3 cats', { tag: 'br', kids: [] }, { src: 'a.png', alt: 'A cat' }]]);
  expect(noteOf(d, 9)).toEqual([]);
});

test('noteName drops what only frames a number', () => {
  expect(['[12]', '(a)', 'Note 3', '*', ' 4 ', 'Notebook'].map(noteName)).toEqual(['12', 'a', '3', '*', '4', 'Notebook']);
});
