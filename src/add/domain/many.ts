import type { Book, LeftOut, NewBook, SeenFile } from '../../shared/api';
import { plainText } from '../../shared/find';
import { T } from '../../text';

/** Many files at once, sorted into books before anything is added. What is not sure is asked (`maybe`), never joined quietly. */
export type NewOne = {
  id: number; title: string; author: string;
  /** in the order they are heard: one is a plain book, more are its parts */
  audio: SeenFile[];
  text?: SeenFile;
  /** the book this one may be the text of */
  maybe?: number;
  /** the library has it already: that book's id */
  here?: string;
};
export type Sorted = { books: NewOne[]; left: LeftOut[] };

/** Audio longer than this on average is a whole book, not a part of one; with a name of its own each, half of it is. */
const LONG = 3 * 3600;
/** When a book comes in several kinds of file, the one with the most to show is kept. */
const BEST = ['epub', 'azw3', 'azw', 'mobi', 'prc', 'fb2', 'fbz', 'docx', 'html', 'htm', 'xhtml', 'rtf', 'txt', 'pdf'];
/** Fewer words than this in a folder of books is a "read me", not a book; on its own it can still be added. */
const SHORT = 300;
/** Dropped or picked together: one audio and one text go into Add book's own two places; a single file into one of them. */
export const isMany = (kinds: ('audio' | 'text' | '')[]) => kinds.length > 2 || kinds.includes('') || (kinds.length === 2 && kinds[0] === kinds[1]);

/** What stands before the number of a part; "Book 2" and "Volume 2" are books of their own. */
const PART = '\\b(?:part|parte|pt|disc|disco|disk|cd|chapter|cap[ií]tulo|chap|cap|track|faixa|section|se[cç][aã]o|side|lado)(?![\\p{L}])';
const PART_WORD = new RegExp(PART, 'iu');
const DISC = new RegExp(`^\\s*${PART}[\\s._#-]*(\\d{1,3})\\s*$`, 'iu');
const NOISE = /\b(?:unabridged|full|complete|completo|audio ?books?|audiolivros?|librivox)\b/g;
/** Folders that say nothing about what is in them. */
const ANY_FOLDER = /^(?:|[a-z]:|downloads?|desktop|área de trabalho|documents?|documentos|music|músicas?|audio|audio ?books?|audiolivros?|books?|livros?|ebooks?|new folder.*|nova pasta.*|te?mp)$/i;

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
/** "dom_casmurro_64kb.mp3" as "dom casmurro". */
const stem = (name: string) => name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\b\d+ ?kb(?:ps|it)?\b/gi, ' ');
const tidy = (s: string) => s.replace(/\s*[([][^)\]]*[)\]]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.,:–—-]+|[\s,:–—-]+$/g, '');
const words = (s: string) => plainText(tidy(s)).replace(NOISE, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
/** A title as it is compared: no accents, signs or spaces, nor an article before it. */
const key = (s: string) => { const w = words(s); return (w.length > 1 && /^(the|an?|os?|as|uma?)$/.test(w[0]) ? w.slice(1) : w).join(''); };
/** False only when both are told and neither has the other's last name. */
const mayBeOne = (a: string, b: string) => {
  const last = (s: string) => words(s.split(',')[0]).pop(), x = last(a), y = last(b);
  return !x || !y || words(a).includes(y) || words(b).includes(x);
};

const folders = (f: SeenFile) => f.path.split(/[\\/]/).slice(0, -1);
/** The folder the book is in; "CD 2" is only a part of one. */
const home = (f: SeenFile) => { const all = folders(f); return DISC.test(all[all.length - 1] ?? '') ? all.slice(0, -1) : all; };
const where = (f: SeenFile) => home(f).join('/');
const folderName = (f: SeenFile) => { const n = home(f).pop() ?? ''; return ANY_FOLDER.test(n) ? '' : tidy(n.replace(/_/g, ' ')); };
const disc = (f: SeenFile) => f.disc || +(DISC.exec(folders(f).pop() ?? '')?.[1] ?? 0);

const NUMBER = /\d+/g;
/** Where a file stands by its name: every number in it, the first one first. */
const numbers = (f: SeenFile) => [disc(f), ...(stem(f.name).match(NUMBER) ?? []).map(Number)];
const tracks = (f: SeenFile) => [disc(f), f.track];
const compare = (a: number[], b: number[]) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? -1) !== (b[i] ?? -1)) return (a[i] ?? -1) - (b[i] ?? -1); return 0; };
/** They count up: every one has a number, and none has another's. */
const countUp = (files: SeenFile[], by: (f: SeenFile) => number[]) => files.length > 1 && files.every((f) => by(f).some((n, i) => i && n)) && new Set(files.map((f) => by(f).join())).size === files.length;
const inOrder = (files: SeenFile[]) => {
  const by = countUp(files, tracks) && files.every((f) => f.track) ? tracks : numbers;
  return [...files].sort((a, b) => compare(by(a), by(b)) || natural(a.name, b.name));
};
const average = (files: SeenFile[]) => files.reduce((s, f) => s + f.duration, 0) / files.length;
const oneAuthor = (files: SeenFile[]) => files.every((f) => mayBeOne(f.author, files[0].author));
const saysPart = (files: SeenFile[]) => files.every((f) => PART_WORD.test(stem(f.name)));

const groups = <X>(all: X[], by: (x: X) => string) => {
  const m = new Map<string, X[]>();
  for (const x of all) { const k = by(x), g = m.get(k); if (g) g.push(x); else m.set(k, [x]); }
  return [...m];
};
/** What all of them say, or nothing. */
const agreed = (files: SeenFile[], of: (f: SeenFile) => string) => (files.every((f) => of(f) === of(files[0])) ? of(files[0]) : '');

/** The audio of one folder as books: the parts of one together. */
function joined(files: SeenFile[]): SeenFile[][] {
  const out: SeenFile[][] = [];
  let rest = files;
  const take = (g: SeenFile[]) => { out.push(inOrder(g)); rest = rest.filter((f) => !g.includes(f)); };
  // one album, its files numbered. Long ones may be the books of a series: only "part 2" says they are not
  for (const [album, g] of groups(rest, (f) => key(f.album))) if (album && oneAuthor(g) && (countUp(g, tracks) || countUp(g, numbers)) && (average(g) < LONG || saysPart(g))) take(g);
  // one name, only the numbers in it change
  for (const [, g] of groups(rest, (f) => `${numbers(f).length} ${key(stem(f.name).replace(NUMBER, ' '))}`)) if (countUp(g, numbers) && oneAuthor(g) && (average(g) < LONG || saysPart(g))) take(g);
  // a name of its own each, counted from the start with none left out
  for (const [, g] of groups(rest, (f) => key(stem(f.name).split(/\d/)[0]))) {
    const n = g.map((f) => numbers(f)[1] ?? -1).sort((a, b) => a - b);
    if (g.length > 2 && (n[0] === 0 || n[0] === 1) && n.every((x, i) => x === n[0] + i) && oneAuthor(g) && average(g) < LONG / 2) take(g);
  }
  return [...out, ...rest.map((f) => [f])];
}

/** What the names of the parts have in common: "Dune" from "Dune - part 1 of 9" and the like. */
function common(files: SeenFile[]): string {
  const all = files.map((f) => stem(f.name).match(NUMBER) ?? []), s = stem(files[0].name);
  let i = 0;
  const bare = s.replace(NUMBER, (n) => { const j = i++; return all.every((x) => x[j] === n) ? n : '\u0000'; })
    .replace(new RegExp(`(?:${PART})?[\\s.#-]*\\u0000(?:\\s*(?:of|de)\\s*\\d+)?`, 'giu'), ' ');
  const t = tidy(bare);
  return agreed(files, (f) => key(stem(f.name).replace(NUMBER, ' '))) && key(t) ? t : '';
}
/** File names that say nothing, as "audio.mp3" or "01.mp3": the folder may. */
const ANY_FILE = /^(?:audio|final|book|ebook|livro|track|faixa|\d+)?$/;
const ownName = (f: SeenFile) => f.title || (ANY_FILE.test(words(stem(f.name)).join('')) && folderName(f)) || tidy(stem(f.name)) || f.name;
const named = (files: SeenFile[]) => ({
  title: files.length === 1 ? ownName(files[0]) : (agreed(files, (f) => key(f.album)) && files[0].album) || common(files) || folderName(files[0]) || ownName(files[0]),
  author: agreed(files, (f) => f.author),
});

/** Every name a book may go by, in its tags, its file or its folder. */
const keys = (b: NewOne) => {
  const one = [...(b.audio.length === 1 ? b.audio : []), ...(b.text ? [b.text] : [])];
  const all = [b.title, ...one.flatMap((f) => [f.title, stem(f.name)]), ...(b.audio.length ? [b.audio[0].album] : []), ...(b.audio.length > 1 ? [folderName(b.audio[0])] : [])];
  return [...new Set(all.map(key).filter((k) => k.length > 1))];
};
const named1 = (a: NewOne, b: NewOne) => { const k = keys(b); return keys(a).some((x) => k.includes(x)); };
const isSame = (a: NewOne, b: NewOne) => mayBeOne(a.author, b.author) && named1(a, b);

/** How likely `t` is the text of `a`, 0 to 1. */
function alike(a: NewOne, t: NewOne): number {
  // the same title by someone else: audio files often name the narrator as their author
  if (!mayBeOne(a.author, t.author)) return named1(a, t) ? 0.7 : 0;
  const part = keys(a).flatMap((x) => keys(t).map((y) => { const [s, l] = x.length < y.length ? [x, y] : [y, x]; return s === l || (s.length > 3 && l.includes(s)) ? 0.6 + (0.4 * s.length) / l.length : 0; }));
  const wa = new Set(words(a.title)), wt = new Set(words(t.title)), both = [...wa].filter((w) => wt.has(w)).length;
  return Math.max(0, ...part, (2 * both) / (wa.size + wt.size || 1));
}

type Had = Pick<Book, 'id' | 'title' | 'author' | 'source' | 'textOnly' | 'parts'>;
/** The library's book this one is. One to read, without audio, is not the same as files that bring the audio. */
const inLibrary = (b: NewOne, library: Had[]) => {
  const k = keys(b), paths = b.audio.map((f) => f.path);
  return library.find((l) => paths.includes(l.source) || l.parts?.some((p) => paths.includes(p.url)) || (k.includes(key(l.title)) && mayBeOne(b.author, l.author) && !(l.textOnly && b.audio.length)))?.id;
};

/** The picked files as books, those with audio first, by title. */
export function sortFiles(files: SeenFile[], left: LeftOut[], library: Had[]): Sorted {
  const out = [...left], texts: NewOne[] = [];
  let id = 1;
  const audio = groups(files.filter((f) => f.kind === 'audio'), where).flatMap(([, g]) => joined(g)).map((g): NewOne => ({ id: id++, ...named(g), audio: g }));
  const best = (f: SeenFile) => BEST.indexOf(f.ext) + 1 || 99;
  for (const f of files.filter((x) => x.kind === 'text').sort((a, b) => best(a) - best(b) || natural(a.name, b.name))) {
    if (f.words < SHORT) { out.push({ name: f.name, why: 'short' }); continue; }
    const b: NewOne = { id: id++, title: ownName(f), author: f.author, audio: [], text: f };
    const had = texts.find((t) => isSame(t, b));
    if (had) out.push({ name: f.name, why: 'twice', of: had.text!.name }); else texts.push(b);
  }

  // first the sure ones, so that nothing is asked about a book that has its text
  const free = new Set(audio), lone: NewOne[] = [];
  for (const t of texts) {
    const fits = [...free].filter((a) => isSame(a, t));
    if (fits.length !== 1) { lone.push(t); continue; }
    free.delete(fits[0]);
    // a book knows its title and author better than an audio file does
    Object.assign(fits[0], { text: t.text, title: t.text!.title || fits[0].title, author: t.author || fits[0].author });
  }
  const only = (a: NewOne) => [...audio, ...lone].filter((b) => where((b.audio[0] ?? b.text)!) === where(a.audio[0])).length === 2;
  for (const t of lone) {
    const alone = (a: NewOne) => (where(a.audio[0]) === where(t.text!) && folderName(t.text!) && only(a) && mayBeOne(a.author, t.author) ? 0.6 : 0);
    t.maybe = [...free].map((a) => ({ id: a.id, n: Math.max(alike(a, t), alone(a)) })).filter((x) => x.n >= 0.6).sort((x, y) => y.n - x.n)[0]?.id;
  }

  const books = [...audio, ...lone].map((b) => ({ ...b, here: inLibrary(b, library) }));
  return { books: books.sort((a, b) => +!a.audio.length - +!b.audio.length || natural(a.title, b.title)), left: out };
}

/** Those not to add unless asked: the library has them, or has the book they may be the text of. */
export const hadAlready = (books: NewOne[]) => books.filter((b) => b.here || books.some((x) => x.id === b.maybe && x.here)).map((b) => b.id);

export const length = (b: Pick<NewOne, 'audio'>) => b.audio.reduce((s, f) => s + f.duration, 0);

/** `b` put into `a`: its audio after a's, its text when a has none. Null when both have one: a book has one text. */
export const put = (a: NewOne, b: NewOne): NewOne | null =>
  (a.text && b.text ? null : { ...a, audio: [...a.audio, ...b.audio], text: a.text ?? b.text, author: a.author || b.author, maybe: undefined });

/** Two made one by hand: files whose numbers go on from one to the other stand in that order, and a book file says the title and
 * author, as in sortFiles. The place and id stay a's. */
export function join(a: NewOne, b: NewOne): NewOne | null {
  const both = put(a, b);
  if (!both) return null;
  const audio = countUp(both.audio, tracks) || countUp(both.audio, numbers) ? inOrder(both.audio) : both.audio, t = both.text;
  return { ...both, audio, title: t?.title || (a.audio.length ? a : b).title, author: t?.author || both.author, here: a.here ?? b.here };
}

/** Each file as a book of its own; `from`: the first free id. */
export const apart = (b: NewOne, from: number): NewOne[] =>
  [...b.audio, ...(b.text ? [b.text] : [])].map((f, i) => ({ id: from + i, title: ownName(f), author: f.author || b.author, audio: f.kind === 'audio' ? [f] : [], ...(f.kind === 'text' && { text: f }) }));

/** What a part is called as a chapter: its own title or its file's name, when that says more than the book's title and a number. */
export function partTitle(b: NewOne, i: number): string {
  const f = b.audio[i], says = (t: string) => { const k = key(t.replace(new RegExp(PART, 'giu'), ' ').replace(NUMBER, ' ')); return !!k && ![b.title, f.album].some((x) => key(x.replace(NUMBER, ' ')) === k); };
  return [f.title, tidy(stem(f.name).replace(/^\s*\d+(?=[\s.-])/, ''))].find(says) ?? T.library.chapter(`${i + 1}`);
}

/** The book as Add book hands it over; one without audio is added by its file (`add_text_book`). */
export function asNew(b: NewOne): Pick<NewBook, 'source' | 'title' | 'author' | 'site' | 'duration' | 'chapters' | 'textFile' | 'parts'> {
  const duration = length(b), [first] = b.audio;
  const all = { source: first.path, title: b.title, author: b.author, site: 'Local file', duration, textFile: b.text?.path ?? '' };
  if (b.audio.length === 1) return { ...all, chapters: [] };
  let at = 0;
  const parts = b.audio.map((f, i) => ({ title: partTitle(b, i), url: f.path, ext: f.ext, duration: f.duration }));
  return { ...all, parts, chapters: parts.map((p) => { const c = { title: p.title, start: at }; at += p.duration; return c; }) };
}
