import { describe, expect, it } from 'vitest';
import type { Show } from '../../shared/api';
import { asLink, asName, episodeBook, epDate, findEpisodes, isBook, pickedAs, pickedLine, pickLine, showError, showLine } from './shows';

const ep = (title: string, date = '', duration = 600) => ({ title, url: `https://a.b/${title}.mp3`, ext: 'mp3', date, duration, art: 'https://a.b/p.jpg' });
const show = (more: Partial<Show> = {}): Show => ({ title: 'Planet Money', author: 'NPR', art: '', serial: false, find: '', episodes: [ep('Two', 'Wed, 23 Dec 2026 17:00:00 +0000', 1151), ep('São One', 'Sat, 19 Dec 2026 01:01:03 +0000', 2149)], ...more });

describe('the link field', () => {
  it('tells links from names', () => {
    expect(asLink(' https://youtu.be/abc ')).toBe('https://youtu.be/abc');
    expect(asLink('youtu.be/abc')).toBe('https://youtu.be/abc');
    for (const name of ['planet money', 'S.O.S', 'dune', 'and/or', '99% invisible']) { expect(asLink(name)).toBe(''); expect(asName(name)).toBe(name); }
    for (const not of ['', 'a', 'https:', 'https://you', 'youtu.be/abc']) expect(asName(not)).toBe('');
  });
});

describe('a show', () => {
  it('says how many and in which order', () => {
    expect(showLine(show())).toBe('NPR · 2 episodes, newest first');
    expect(showLine(show({ episodes: [...show().episodes].reverse() }))).toBe('NPR · 2 episodes');
    expect(showLine(show({ serial: true, episodes: [...show().episodes].reverse() }))).toBe('NPR · 2 episodes, first one first');
    expect(showLine(show({ author: '', episodes: [ep('x', 'x')] }))).toBe('1 episode');
    const book = show({ author: 'LibriVox', serial: true, episodes: [ep('Letter 1'), ep('Letter 2')] });
    expect(isBook(book)).toBe(true);
    expect(showLine(book)).toBe('LibriVox · 2 parts, in book order');
    expect(pickLine(book, [])).toBe('Tick the parts to add');
  });
  it('writes dates in one width and leaves out unreadable ones', () => {
    expect(epDate('Wed, 23 Dec 2026 12:00:00 +0000')).toBe('23 Dec 2026');
    expect(epDate('Wed, 16 Sep 2026 12:00:00 +0000')).toBe('16 Sep 2026');
    expect(epDate('yesterday')).toBe('');
    expect(epDate('')).toBe('');
  });
  it('finds an episode without its accents', () => {
    expect(findEpisodes(show(), 'sao').map((e) => e.title)).toEqual(['São One']);
    expect(findEpisodes(show(), '  ')).toHaveLength(2);
  });
});

describe('the picks', () => {
  const s = show();
  it('one episode is a book of its own', () => {
    expect(pickedAs(s, [s.episodes[0]])).toMatchObject({ title: 'Two', author: 'Planet Money', duration: 1151 });
    expect(pickedLine(s, [s.episodes[0]])).toBe('Planet Money · 23 Dec 2026 · 19 min');
    expect(episodeBook(s, s.episodes[0])).toEqual({ source: 'https://a.b/Two.mp3', title: 'Two', author: 'Planet Money', site: 'Podcast', duration: 1151, chapters: [], ext: 'mp3', art: 'https://a.b/p.jpg' });
  });
  it('several are summed up', () => {
    expect(pickLine(s, s.episodes)).toBe('2 episodes · 55 min');
    expect(pickedAs(s, s.episodes)).toMatchObject({ title: '2 episodes of Planet Money', duration: 3300 });
    expect(pickedLine(s, s.episodes)).toBe('55 min in all, one book each');
    const untold = s.episodes.map((e) => ({ ...e, duration: 0 }));
    expect(pickLine(s, untold)).toBe('2 episodes');
    expect(pickedLine(s, untold)).toBe('one book each');
  });
});

it('errors about shows get their own title', () => {
  expect(showError('Spotify doesn’t let other apps get its audio. Most shows are also outside Spotify.')).toEqual({ title: 'Spotify doesn’t let other apps get its audio', text: 'Most shows are also outside Spotify.' });
  expect(showError('The list this show publishes is broken or empty.')?.title).toBe('Couldn’t read the show’s episodes');
  expect(showError('This video is private.')).toBeNull();
});
