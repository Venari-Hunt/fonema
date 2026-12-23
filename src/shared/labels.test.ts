import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addLabel, cleanLabels, editLabel, getLabels, initLabels, joinLabels, labelVars, nameOf, removeLabel, START } from './labels';

vi.mock('./api', () => ({ api: { saveLabels: () => Promise.resolve() } }));

describe('labels', () => {
  it('starts with five colors without a name', () => {
    expect(cleanLabels(null)).toEqual(START);
    expect(cleanLabels({})).toEqual(START);
    expect(START.list.map(nameOf)).toEqual(['Orange', 'Green', 'Blue', 'Red', 'Violet']);
  });
  it('drops what it could not draw and keeps the rest', () => {
    const l = cleanLabels({ list: [{ id: 'a', name: 'Question', color: '#12ab9F' }, { id: 'x;y', name: '', color: 'info' }, { id: 'b', name: '', color: 'url(x)' }], last: 'b' });
    expect(l).toEqual({ list: [{ id: 'a', name: 'Question', color: '#12ab9F' }], last: 'a' });
  });
  it('an emptied list stays empty', () => {
    expect(cleanLabels({ list: [], last: 'l1' })).toEqual({ list: [], last: '' });
  });
  it('names a mark without a label, and one whose label is gone', () => {
    expect(nameOf(undefined)).toBe('No label');
    expect(nameOf({ id: 'a', name: '  ', color: '#112233' })).toBe('Custom color');
  });
  it('gives tones and picked colors as CSS colors', () => {
    expect(labelVars([{ id: 'a', name: '', color: 'info' }, { id: 'b', name: '', color: '#112233' }])).toEqual({ '--mk-a': 'var(--color-info)', '--mk-b': '#112233' });
  });
});

describe('changing labels', () => {
  beforeEach(() => initLabels(null));
  it('a new one takes a color no label has, and an id of its own', () => {
    const a = addLabel(), b = addLabel();
    expect(nameOf(a)).toBe('Teal');
    expect(new Set(getLabels().list.map((l) => l.id)).size).toBe(7);
    expect(b.id).not.toBe(a.id);
    expect(cleanLabels(getLabels())).toEqual(getLabels());
  });
  it('removing one is undone in its place, also after another change', () => {
    editLabel('l1', { name: 'Question' });
    const undo = removeLabel('l1');
    expect(getLabels().list.map((l) => l.id)).toEqual(['l2', 'l3', 'l4', 'l5']);
    expect(getLabels().last).toBe('l2');
    editLabel('l2', { name: 'Beautiful' });
    undo();
    undo();
    expect(getLabels().list.map((l) => l.name)).toEqual(['Question', 'Beautiful', '', '', '']);
    expect(getLabels().last).toBe('l1');
  });
  it('the last one removed leaves none, and the next is the one in use', () => {
    START.list.forEach((l) => removeLabel(l.id));
    expect(getLabels()).toEqual({ list: [], last: '' });
    expect(getLabels().last).toBe('');
    const l = addLabel();
    expect(getLabels()).toEqual({ list: [l], last: l.id });
  });
  it('a file’s labels win and mine stay', () => {
    const mine = { list: [{ id: 'l1', name: 'Mine', color: 'info' }, { id: 'n1', name: 'Only here', color: 'teal' }], last: 'n1' };
    const file = { list: [{ id: 'l1', name: 'Theirs', color: 'violet' }], last: 'l1' };
    expect(joinLabels(mine, file)).toEqual({ list: [file.list[0], mine.list[1]], last: 'l1' });
  });
});
