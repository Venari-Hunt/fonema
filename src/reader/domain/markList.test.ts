import { describe, expect, it } from 'vitest';
import type { Mark } from '../../shared/api';
import { foundAt } from '../../shared/find';
import { findMarks, listMarks, NO_FILTER, sectionsOf } from './markList';

const mark = (id: string, t0: number, more: Partial<Mark> = {}): Mark => ({ id, kind: 'highlight', t0, t1: t0 + 1, label: 'a', note: '', text: id, made: 0, ...more });
const labels = [{ id: 'a', name: 'Question', color: 'info' }, { id: 'b', name: '', color: 'negative' }, { id: 'c', name: 'Unused', color: 'teal' }];
const sections = [{ title: 'One', start: 0 }, { title: 'Two', start: 100 }];
const marks = [
  mark('late', 150, { label: 'b' }),
  mark('early', 5, { text: 'A canção de São Paulo', note: 'who sings?' }),
  mark('fold', 120, { kind: 'bookmark', label: '' }),
];
const ids = (f: Partial<typeof NO_FILTER>) => listMarks(marks, labels, sections, { ...NO_FILTER, ...f }).groups.flatMap((g) => g.marks.map((m) => m.id));

describe('the marks list', () => {
  it('is in book order, under the chapter each mark is in', () => {
    const l = listMarks(marks, labels, sections, NO_FILTER);
    expect(l.groups.map((g) => [g.title, g.marks.map((m) => m.id)])).toEqual([['One', ['early']], ['Two', ['fold', 'late']]]);
    expect(l.shown).toBe(3);
  });
  it('filters by kind; a note is a mark with words in it', () => {
    expect(ids({ kind: 'highlight' })).toEqual(['early', 'late']);
    expect(ids({ kind: 'bookmark' })).toEqual(['fold']);
    expect(ids({ kind: 'note' })).toEqual(['early']);
  });
  it('finds words, notes, label names and colors, with or without accents', () => {
    expect(ids({ find: 'cancao' })).toEqual(['early']);
    expect(ids({ find: 'SINGS' })).toEqual(['early']);
    expect(ids({ find: 'question' })).toEqual(['early']);
    expect(ids({ find: 'red' })).toEqual(['late']);
    expect(ids({ find: 'no label' })).toEqual(['fold']);
    expect(ids({ find: 'nothing here' })).toEqual([]);
  });
  it('has a chip for each label in use, counting what the other filters leave', () => {
    const l = listMarks(marks, labels, sections, { ...NO_FILTER, kind: 'note' });
    expect(l.chips.map((c) => [c.label.id, c.count])).toEqual([['a', 1], ['b', 0]]);
    expect(ids({ only: new Set(['b']) })).toEqual(['late']);
    expect(ids({ only: new Set(['a', 'b']) })).toEqual(['early', 'late']);
  });
  it('a chosen label no mark has any more hides nothing', () => {
    expect(ids({ only: new Set(['c']) })).toEqual(['early', 'fold', 'late']);
  });
  it('names the parts of a book without chapters by their time', () => {
    expect(sectionsOf([{ title: 'Book', start: 0 }], [{ start: 0, end: 1800 }, { start: 1800, end: 2000 }]).map((s) => s.title)).toEqual(['0:00 – 30:00', '30:00 – 33:20']);
    expect(sectionsOf(sections, [])).toBe(sections);
  });
});

describe('marks across the library', () => {
  const books = [{ id: 'one', marks }, { id: 'two', marks: [mark('question', 9, { label: '' })] }];
  it('finds them book by book, in book order', () => {
    expect(findMarks(books, labels, 'question').map((x) => [x.book.id, x.mark.id])).toEqual([['one', 'early'], ['two', 'question']]);
    expect(findMarks(books, labels, 'sao paulo').map((x) => x.mark.id)).toEqual(['early']);
  });
  it('one letter is not a search yet', () => {
    expect(findMarks(books, labels, 'q ')).toEqual([]);
  });
});

describe('where the found words stand', () => {
  it('gives the characters of the text itself', () => {
    expect(foundAt('A canção', 'cao')).toEqual([5, 8]);
    expect(foundAt('cafe\u0301 com', 'café')).toEqual([0, 5]);
    expect(foundAt('abc', ' ')).toBeNull();
    expect(foundAt('abc', 'x')).toBeNull();
  });
});
