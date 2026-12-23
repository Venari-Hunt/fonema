import { describe, expect, it } from 'vitest';
import { cleanLabels, labelVars, nameOf, START } from './labels';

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
