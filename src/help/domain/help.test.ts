import { describe, expect, it } from 'vitest';
import changelog from '../../../CHANGELOG.md?raw';
import notices from '../../../THIRD_PARTY_NOTICES.md?raw';
import { FIRST, parseChangelog, visibleNews } from './changelog';
import { MODELS, PARTS } from './credits';

const day = (date: string, n: number) => ({ date, items: Array.from({ length: n }, (_, i) => ({ lead: `${date} ${i}`, rest: '' })) });

describe('what’s new', () => {
  it('splits a line at its lead and leaves Internal lines out', () => {
    expect(parseChangelog('# Changelog\r\n\r\n## 2026-12-23\r\n\r\n- Offline: add book says so. More.\r\n- Internal: tests\r\n- Try again is a button. It was hidden.\r\n- Short\r\n\r\n## 2026-12-22\n\n- Internal: only\n'))
      .toEqual([{ date: '2026-12-23', items: [{ lead: 'Offline', rest: 'Add book says so. More.' }, { lead: 'Try again is a button', rest: 'It was hidden.' }, { lead: 'Short', rest: '' }] }]);
  });
  it('reads Fonema’s own changelog, newest first', () => {
    const days = parseChangelog(changelog).map((d) => d.date);
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((d) => /^\d{4}-\d\d-\d\d$/.test(d))).toBe(true);
    expect(days).toEqual([...days].sort().reverse());
  });
  it('opens on five, then the whole day, then day by day', () => {
    const all = [day('c', 7), day('b', 2), day('a', 1)];
    const at = (n: number) => { const v = visibleNews(all, n); return [v.days.flatMap((d) => d.items).length, v.more]; };
    expect(at(0)).toEqual([FIRST, { date: 'c', count: 7 }]);
    expect(at(1)).toEqual([7, { date: 'b', count: 0 }]);
    expect(at(2)).toEqual([9, { date: 'a', count: 0 }]);
    expect(at(3)).toEqual([10, null]);
  });
  it('never offers a press that shows nothing new', () => {
    const all = [day('b', 2), day('a', 1)];
    expect(visibleNews(all, 0)).toEqual({ days: [all[0]], more: { date: 'a', count: 0 } });
    expect(visibleNews(all, 1)).toEqual({ days: all, more: null });
    expect(visibleNews([], 0)).toEqual({ days: [], more: null });
  });
});

it('credits the same places as the notices file', () => {
  const missing = [...MODELS, ...PARTS].filter((c) => c.url !== 'https://developer.nvidia.com/cuda-toolkit' && !notices.includes(c.url));
  expect(missing.map((c) => c.name)).toEqual([]);
});
