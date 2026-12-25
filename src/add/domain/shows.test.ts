import { describe, expect, it } from 'vitest';
import type { Book, Show } from '../../shared/api';
import { asLink, asName, bookName, episodeBook, epDate, findEpisodes, isBook, pickedAs, pickedLine, pickLine, showError, showLine, sources, wholeAs, wholeBook, wholeLine } from './shows';

const ep = (title: string, date = '', duration = 600) => ({ title, url: `https://a.b/${title}.mp3`, ext: 'mp3', date, duration, art: 'https://a.b/p.jpg' });
const show = (more: Partial<Show> = {}): Show => ({ url: 'https://a.b/feed', title: 'Planet Money', author: 'NPR', art: '', serial: false, find: '', episodes: [ep('Two', 'Wed, 23 Dec 2026 17:00:00 +0000', 1151), ep('São One', 'Sat, 19 Dec 2026 01:01:03 +0000', 2149)], ...more });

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

describe('a LibriVox book as one', () => {
  const book = (title: string, episodes = [ep('Letter 1', '', 600), ep('Letter 2', '', 1200)]) => show({ title, author: 'LibriVox', art: 'https://a.b/c.jpg', serial: true, episodes });
  // titles as LibriVox's feeds had them on 2026-12-25
  it('takes title and author apart', () => {
    const of = (t: string) => { const n = bookName(book(t)); return [n.title, n.author]; };
    expect(of('Letters of Two Brides by Honoré de Balzac (1799 - 1850)')).toEqual(['Letters of Two Brides', 'Honoré de Balzac']);
    expect(of('Count of Monte Cristo, The by Alexandre Dumas (1802 - 1870)')).toEqual(['The Count of Monte Cristo', 'Alexandre Dumas']);
    expect(of('Story of Doctor Dolittle (version 3), The by Hugh Lofting (1886 - 1947)')).toEqual(['The Story of Doctor Dolittle (version 3)', 'Hugh Lofting']);
    expect(of('Blue Review, Number 1, The by Various')).toEqual(['The Blue Review, Number 1', 'Various']);
    expect(of('Zumalacárregui by  Benito Pérez Galdós (1843 - 1920)')).toEqual(['Zumalacárregui', 'Benito Pérez Galdós']);
    expect(of('Stories by the Fire by Ann Lee (c. 1800 - )')).toEqual(['Stories by the Fire', 'Ann Lee']);
    expect(of('Old Tales by Ann Lee ( - )')).toEqual(['Old Tales', 'Ann Lee']);
    expect(of('Old Tales by A. L. (Ann Lee)')).toEqual(['Old Tales', 'A. L. (Ann Lee)']);
    expect(of('Old Tales')).toEqual(['Old Tales', '']);
  });
  it('leaves the titles of other shows alone', () => {
    expect(bookName(show({ title: 'Stand by Me' }))).toEqual({ title: 'Stand by Me', author: '' });
    expect(bookName(show({ title: 'Stand by Me', serial: true, episodes: [ep('1')] })).title).toBe('Stand by Me');
  });
  it('is one book with a chapter per part', () => {
    const b = book('Letters by Ann Lee (1800 - 1850)');
    expect(wholeBook(b)).toEqual({ source: 'https://a.b/feed', title: 'Letters', author: 'Ann Lee', site: 'LibriVox', duration: 1800, art: 'https://a.b/c.jpg', chapters: [{ title: 'Letter 1', start: 0 }, { title: 'Letter 2', start: 600 }], parts: [{ title: 'Letter 1', url: 'https://a.b/Letter 1.mp3', ext: 'mp3', duration: 600 }, { title: 'Letter 2', url: 'https://a.b/Letter 2.mp3', ext: 'mp3', duration: 1200 }] });
    expect(wholeAs(b)).toEqual({ title: 'Letters', author: 'Ann Lee', site: 'LibriVox', duration: 1800, chapters: wholeBook(b).chapters, show: null });
    expect(wholeLine(b)).toBe('Ann Lee · 30 min · 2 chapters');
    expect(wholeBook(book('Letters by Ann Lee', [ep('1', '', 0), ep('2')])).chapters).toEqual([]);
  });
  it('of one part is a plain audio file', () => {
    const b = book('Letter by Ann Lee', [ep('Letter')]);
    expect(wholeBook(b)).toEqual({ source: 'https://a.b/Letter.mp3', ext: 'mp3', title: 'Letter', author: 'Ann Lee', site: 'LibriVox', duration: 600, art: 'https://a.b/c.jpg', chapters: [] });
    expect(wholeLine(b)).toBe('Ann Lee · 10 min');
  });
  it('marks its parts as had', () => {
    const had = sources([{ source: 'x' }, { source: 'https://a.b/feed', parts: wholeBook(book('B')).parts }] as Book[]);
    expect([...had]).toEqual(['x', 'https://a.b/feed', 'https://a.b/Letter 1.mp3', 'https://a.b/Letter 2.mp3']);
  });
});

it('errors about shows get their own title', () => {
  expect(showError('Spotify doesn’t let other apps get its audio. Most shows are also outside Spotify.')).toEqual({ title: 'Spotify doesn’t let other apps get its audio', text: 'Most shows are also outside Spotify.' });
  expect(showError('The list this show publishes is broken or empty.')?.title).toBe('Couldn’t read the show’s episodes');
  expect(showError('This video is private.')).toBeNull();
});
