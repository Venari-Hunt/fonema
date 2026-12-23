import { describe, expect, it } from 'vitest';
import changelog from '../../../CHANGELOG.md?raw';
import notices from '../../../THIRD_PARTY_NOTICES.md?raw';
import { FIRST, parseChangelog, visibleNews } from './changelog';
import { MODELS, PARTS } from './credits';
import { issueLink, MAX_LINK, messageText, type Report } from './message';

const day = (date: string, n: number) => ({ date, items: Array.from({ length: n }, (_, i) => ({ lead: `${date} ${i}`, rest: '' })) });
const report: Report = { words: 'The glow stops', version: '0.1.130', windows: 'Windows 11 (26300)', gpu: 'GeForce RTX 3060', log: [] };
const body = (url: string) => new URL(url).searchParams.get('body')!;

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

describe('the message', () => {
  it('says what it is and leaves an empty log out', () => {
    expect(messageText(report)).toBe('The glow stops\n\nFonema 0.1.130 · Windows 11 (26300) · NVIDIA GeForce RTX 3060');
    expect(messageText({ ...report, words: ' ', gpu: '', log: ['a', 'b'] })).toBe('(your words go here)\n\nFonema 0.1.130 · Windows 11 (26300) · no NVIDIA card\n\nLast log lines\na\nb');
  });
  it('fills a GitHub issue, log in a code fence', () => {
    const r = issueLink({ ...report, log: ['one', 'two'] });
    expect(r).toMatchObject({ lines: 2, paste: false });
    expect(new URL(r.url).searchParams.get('title')).toBe('The glow stops');
    expect(body(r.url)).toContain('```\none\ntwo\n```');
  });
  it('keeps the newest log lines a link can hold', () => {
    const log = Array.from({ length: 50 }, (_, i) => `2026-12-23 09:41:${i} book 3f2a: line ${i}`);
    const r = issueLink({ ...report, log });
    expect(r.url.length).toBeLessThanOrEqual(MAX_LINK);
    expect(r.lines).toBeGreaterThan(5);
    expect(r.lines).toBeLessThan(50);
    expect(body(r.url)).toContain('line 49');
    expect(body(r.url)).not.toContain('line 0\n');
  });
  it('asks for a paste when the words alone are too long', () => {
    const r = issueLink({ ...report, words: 'ação '.repeat(400) });
    expect(r.paste).toBe(true);
    expect(r.url.length).toBeLessThanOrEqual(MAX_LINK);
  });
  it('makes a link Windows takes, whatever was typed', () => {
    for (const words of ['It’s "odd" <b> & \'x\' {y} | \\ ^ `', `${'a'.repeat(69)}😀😀`, '\uD83D']) expect(issueLink({ ...report, words }).url).toMatch(/^https:\/\/[^\s"'<>\\^`{|}]+$/);
  });
});

it('credits the same places as the notices file', () => {
  const missing = [...MODELS, ...PARTS].filter((c) => c.url !== 'https://developer.nvidia.com/cuda-toolkit' && !notices.includes(c.url));
  expect(missing.map((c) => c.name)).toEqual([]);
});
