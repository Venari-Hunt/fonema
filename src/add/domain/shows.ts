import type { Book, Episode, Found, NewBook, Show } from '../../shared/api';
import { foundAt } from '../../shared/find';
import { num, span } from '../../shared/format';
import { LANG, T } from '../../text';
import { fromRust } from '../../text/rust';

/** The address in the link field, also one pasted without its "https://"; '' = something else, as a podcast's name. */
export const asLink = (text: string) => {
  const t = text.trim();
  if (/^https?:\/\/\S+\.\S+/.test(t)) return t;
  return /^[\w-]+(\.[\w-]+)+\/\S+$/.test(t) ? `https://${t}` : '';
};

/** A podcast's name to look for; '' while there is none, or an address is being typed. */
export const asName = (text: string) => {
  const t = text.trim();
  return t.length < 2 || asLink(t) || /^https?:/i.test(t) ? '' : t;
};

const day = (lang: string) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' });
const days = { en: day('en-GB'), pt: day('pt-BR') };
/** "23 Dec 2026" from the feed's "Wed, 23 Dec 2026 17:00:00 +0000"; '' when it can't be read. */
export const epDate = (raw: string) => {
  const d = new Date(raw);
  // some months are longer than three letters in this locale ("Sept"), and the dates stand in a column
  return !raw || isNaN(+d) ? '' : days[LANG].format(d).replace('Sept', 'Sep').replace(/ de |\./g, (x) => (x === '.' ? '' : ' '));
};

/** A LibriVox book: its feed has parts, told in order and without dates. */
export const isBook = (s: Show) => s.serial && s.episodes.every((e) => !e.date);
export const partWord = (s: Show, n: number) => (isBook(s) ? (n === 1 ? T.add.part : T.add.parts) : n === 1 ? T.add.episode : T.add.episodes);

/** A book's own title and author, from LibriVox's "Count of Monte Cristo, The by Alexandre Dumas (1802 - 1870)". */
export const bookName = (s: Show) => {
  const m = isBook(s) && s.author === 'LibriVox' ? /^(.+)\s+by\s+(.+)$/.exec(s.title) : null;
  const title = (m?.[1] ?? s.title).trim();
  const late = m && /^(.+), (The|An?)$/.exec(title);
  return { title: late ? `${late[2]} ${late[1]}` : title, author: m ? m[2].replace(/\s*\((?:[^()]*\d[^()]*|[^()\p{L}]*)\)$/u, '').trim() : '' };
};

/** "NPR · 355 episodes, newest first" */
export const showLine = (s: Show) => {
  const n = s.episodes.length;
  const order = n < 2 ? '' : isBook(s) ? T.add.inOrder : s.serial ? T.add.firstFirst : newestFirst(s) ? T.add.newestFirst : '';
  return [bookName(s).author, s.author, `${num(n)} ${partWord(s, n)}${order}`].filter(Boolean).join(' · ');
};
const newestFirst = (s: Show) => +new Date(s.episodes[0].date) >= +new Date(s.episodes[s.episodes.length - 1].date);

export const findEpisodes = (s: Show, find: string) => (find.trim() ? s.episodes.filter((e) => foundAt(e.title, find)) : s.episodes);

export const total = (picks: Episode[]) => picks.reduce((n, e) => n + e.duration, 0);

/** What the ticks come to: "3 episodes · 1 h 16 min". */
export const pickLine = (s: Show, picks: Episode[]) => {
  if (!picks.length) return isBook(s) ? T.add.tickParts : T.add.tickEps;
  return [`${picks.length} ${partWord(s, picks.length)}`, total(picks) ? span(total(picks)) : ''].filter(Boolean).join(' · ');
};

/** The picked episodes as the one thing Add book then talks about. */
export const pickedAs = (s: Show, picks: Episode[]): Found => {
  const one = picks.length === 1;
  return { title: one ? picks[0].title : (isBook(s) ? T.add.partsOf : T.add.manyOf)(picks.length, s.title), author: one ? s.title : '', site: 'Podcast', duration: total(picks), chapters: [], show: null };
};
export const pickedLine = (s: Show, picks: Episode[]) => {
  const long = total(picks) ? span(total(picks)) : '';
  if (picks.length === 1) return [s.title, epDate(picks[0].date), long].filter(Boolean).join(' · ');
  return [long && T.add.inAll(long), T.add.oneEach].filter(Boolean).join(', ');
};

/** An episode's part of the new book: the show stands as its author. */
export const episodeBook = (s: Show, e: Episode): Pick<NewBook, 'source' | 'title' | 'author' | 'site' | 'duration' | 'chapters' | 'ext' | 'art'> =>
  ({ source: e.url, title: e.title, author: s.title, site: 'Podcast', duration: e.duration, chapters: [], ext: e.ext, art: e.art });

/** All parts as one book, a chapter each. A book of one part is a plain audio file. */
export const wholeBook = (s: Show): Pick<NewBook, 'source' | 'title' | 'author' | 'site' | 'duration' | 'chapters' | 'ext' | 'art' | 'parts'> => {
  const { title, author } = bookName(s);
  const all = { title, author: author || s.author, site: s.author || 'Podcast', duration: total(s.episodes), art: s.art };
  if (s.episodes.length === 1) return { ...all, source: s.episodes[0].url, ext: s.episodes[0].ext, chapters: [] };
  let start = 0;
  // until the parts are here, by the lengths the feed tells (jobs.rs then puts the exact ones)
  const chapters = s.episodes.every((e) => e.duration) ? s.episodes.map((e) => { const c = { title: e.title, start }; start += e.duration; return c; }) : [];
  return { ...all, source: s.url, chapters, parts: s.episodes.map(({ title, url, ext, duration }) => ({ title, url, ext, duration })) };
};
export const wholeAs = (s: Show): Found => { const { title, author, site, duration, chapters } = wholeBook(s); return { title, author, site, duration, chapters, show: null }; };
export const wholeLine = (s: Show) => {
  const n = s.episodes.length;
  return [wholeAs(s).author, total(s.episodes) ? span(total(s.episodes)) : '', n > 1 ? T.library.chapters(n) : ''].filter(Boolean).join(' · ');
};

/** What the library has: each book's address, and those of its parts. */
export const sources = (books: Book[]) => new Set(books.flatMap((b) => [b.source, ...(b.parts ?? []).map((p) => p.url)]));

const TITLES: [string, 'failShow' | 'failName' | 'spotify'][] = [
  ['The list this show publishes', 'failShow'],
  ['Apple’s podcast list', 'failName'],
  [T.add.spotify, 'spotify'],
];
/** The alert's title and text for an error about a show (src-tauri/src/feed.rs, links.rs); null for any other. */
export const showError = (text: string) => {
  const t = TITLES.find(([start]) => text.startsWith(start));
  if (!t) return null;
  const rest = t[1] === 'spotify' ? text.slice(t[0].length + 2) : text;
  return { title: T.add[t[1]], text: fromRust(rest) };
};
