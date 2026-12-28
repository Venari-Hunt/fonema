/** `?shelf` of mock mode: a made-up library of public-domain books, for the checks of the book list (scripts/order.mjs, scripts/many.mjs). */
import type { Book, DiaryEntry, LeftOut, SeenFile } from '../shared/api';

const DAY = 86400, NOW = Date.UTC(2026, 11, 27) / 1000;
// title, author, voices, seconds (0 = a text), % read, opened and added (days ago, 0 = never opened), collection, tags, color, finished
const BOOKS: [string, string, number, number, number, number, number, string, string[], string, true?][] = [
  ['Dom Casmurro', 'Machado de Assis', 1, 31270, 38, 0.1, 12, '', ['Portuguese', 'classics'], 'violet'],
  ['A Study in Scarlet', 'Arthur Conan Doyle', 6, 17342, 100, 3, 40, 'Sherlock Holmes', ['detective'], 'info', true],
  ['The Sign of the Four', 'Arthur Conan Doyle', 7, 16367, 100, 9, 39, 'Sherlock Holmes', ['detective'], 'positive', true],
  ['The Hound of the Baskervilles', 'Arthur Conan Doyle', 9, 22855, 12, 1, 30, 'Sherlock Holmes', ['detective', 'to sleep'], 'negative'],
  ['Memórias Póstumas de Brás Cubas', 'Machado de Assis', 0, 0, 71, 2, 21, '', ['Portuguese', 'classics'], 'warning'],
  ['Alice’s Adventures in Wonderland', 'Lewis Carroll', 12, 9991, 20, 15, 60, '', ['classics', 'to sleep'], 'info', true],
  ['Pride and Prejudice', 'Jane Austen', 14, 41709, 5, 5, 6, '', ['classics'], 'negative'],
  ['The Time Machine', 'H. G. Wells', 1, 12044, 0, 0, 1, '', ['science fiction'], 'violet'],
  ['The War of the Worlds', 'H. G. Wells', 1, 21673, 0, 0, 1.1, '', ['science fiction'], 'positive'],
  ['The Voyage of the Beagle', 'Charles Darwin', 0, 0, 24, 7, 25, '', ['nonfiction'], 'warning'],
  ['Frankenstein', 'Mary Shelley', 5, 30400, 100, 28, 80, '', ['classics', 'science fiction'], 'positive', true],
  ['The Prince', 'Niccolò Machiavelli', 0, 0, 0, 0, 4, '', ['nonfiction'], 'info'],
];

/** which: how many of the first ones, or a word of the titles wanted; '' is all */
export const shelf = (which: string): Book[] => BOOKS.filter(([title], i) => !which || (+which ? i < +which : title.includes(which))).map(([title, author, voices, secs, at, opened, added, collection, tags, tone, finished], i) => {
  const duration = secs || 28000;
  return {
    id: `shelf-${i}`, title, author, site: 'Local file', source: `C:\\mock\\${title}.mp3`, audio: secs ? 'audio.opus' : '', textFile: secs ? '' : 'book.epub', ...(!secs && { textOnly: true }),
    duration, chapters: [], language: 'auto', findSpeakers: true, waitAll: false, status: 'ready', error: '', progress: 1, transcribedTo: duration,
    voices: Array.from({ length: voices }, () => ({ name: '', color: '', secs: 60, sample: 0, mergedInto: null })), showNames: 'change', layout: '', firstOpened: true, startAt: 0,
    position: (duration * at) / 100, readAt: 0, marks: [], openedAt: opened ? NOW - opened * DAY : 0, createdAt: NOW - added * DAY, tone, collection, tags, ...(finished && { finished }),
    cover: '', textShare: 0, textNote: '', speed: 300, compressed: true, audioSaved: 0,
  };
});

// book, day, half stars, how far (0 = finished), read before, review: the approved mock's (proto/mock-review.src.html)
const DIARY: [string, string, number, number, boolean, string][] = [
  ['The Time Machine', '2026-12-28', 0, 0, false, ''],
  ['Dom Casmurro', '2026-12-27', 8, 38, false, 'Bentinho tells this as if to win a case, and forgets that I am the jury. No idea yet who to believe.'],
  ['A Study in Scarlet', '2026-12-25', 8, 0, false, 'Holmes arrives whole on the first page. The Utah half drags, but the ending pays for it.'],
  ['The Sign of the Four', '2026-12-19', 9, 0, true, ''],
  ['Alice’s Adventures in Wonderland', '2026-12-13', 7, 0, false, 'Better out loud than on paper: twelve voices make the tea party what it should be.\nThe trial goes on too long.'],
  ['Frankenstein', '2026-11-30', 10, 0, true, 'The creature speaks better than anyone else in the book. That is the horror of it.'],
  ['Frankenstein', '2026-11-22', 9, 21, false, 'Second time through, and the letters at the start make sense now.'],
];
const LIKED = ['Dom Casmurro', 'The Sign of the Four', 'Frankenstein'];

export const shelfDiary = (books: Book[]) => {
  DIARY.forEach(([title, day, grade, at, again, text], i) => {
    const b = books.find((x) => x.title === title);
    if (!b) return;
    const on = new Date(`${day}T12:00`).getTime() / 1000;
    b.diary = [{ id: on + i, on, done: !at, at, again, grade, text }, ...(b.diary ?? [])];
    b.grade ??= grade;
    b.liked = LIKED.includes(title);
    if (!at) b.finished = true;
    if (title === 'The Time Machine') b.position = b.duration;
  });
};

/** What src-tauri/src/diary.rs does with a change, as far as the page can tell; takes its parts out of the patch. */
export const diaryPatch = (b: Book, patch: Record<string, unknown>) => {
  const now = Date.now() / 1000, last = () => b.diary?.at(-1);
  const add = (e: DiaryEntry) => { b.diary = [...(b.diary ?? []).filter((x) => x.id !== e.id), e].sort((x, y) => x.on - y.on || x.id - y.id); };
  const { entry, dropEntry, readAgain } = patch as { entry?: DiaryEntry; dropEntry?: number; readAgain?: boolean };
  for (const k of ['entry', 'dropEntry', 'readAgain']) delete patch[k];
  if (patch.finished === true && !b.finished) add({ id: now, on: now, done: true, at: 0, again: !!b.diary?.some((e) => e.done), grade: b.grade ?? 0, text: '' });
  if (patch.finished === false && last()?.done && !last()!.text) b.diary = b.diary!.slice(0, -1);
  if (patch.grade !== undefined && last()?.done && !last()!.text) add({ ...last()!, grade: patch.grade as number });
  if (entry) {
    const e = { ...entry, id: entry.id || now, on: entry.on || now };
    add(e);
    if (last()!.id === e.id) b.grade = e.grade;
    if (e.done) b.finished = true;
  }
  if (dropEntry) b.diary = b.diary?.filter((e) => e.id !== dropEntry);
  if (readAgain) Object.assign(b, { finished: false, position: 0, readAt: 0 });
};

const DIR = 'D:\\Audiobooks';
const heard = (path: string, minutes: number, more: Partial<SeenFile> = {}): SeenFile => ({ path: `${DIR}\\${path}`, name: path.split('\\').pop()!, ext: path.split('.').pop()!, kind: 'audio', title: '', author: '', album: '', track: 0, disc: 0, duration: minutes * 60, words: 0, ...more });
const text = (path: string, more: Partial<SeenFile> = {}): SeenFile => ({ ...heard(path, 0), kind: 'text', words: 60000, ...more });
const parts = (n: number, name: string, more: Partial<SeenFile>) => Array.from({ length: n }, (_, i) => heard(`${name}\\${String(i + 1).padStart(2, '0')} - ${name}.mp3`, 9 + ((i * 7) % 11), { track: i + 1, album: name, ...more }));
/** What `?many` finds in the files dropped or picked: the approved mock's folder (proto/mock-many.src.html). */
export const looked = (v: string): { files: SeenFile[]; left: LeftOut[] } => {
  const left: LeftOut[] = [{ name: 'cover.jpg', why: 'picture' }, { name: 'Old book.azw3', why: 'error', text: 'This Kindle book is copy-protected (DRM): only the shop’s own app can open it.' }];
  if (v === 'none') return { files: [], left: [{ name: 'notes.xlsx', why: 'kind' }, ...left] };
  if (v === 'parts') return { files: [...parts(40, 'The Voyage of the Beagle', { author: 'Charles Darwin' }), text('The Voyage of the Beagle\\Voyage of the Beagle.epub', { title: 'The Voyage of the Beagle', author: 'Charles Darwin' })], left: [] };
  return { files: [
    heard('Dom Casmurro.m4b', 521, { title: 'Dom Casmurro', author: 'Machado de Assis' }), text('dom_casmurro.epub', { title: 'Dom Casmurro', author: 'Machado de Assis' }), text('dom_casmurro.pdf', { title: 'Dom Casmurro' }),
    ...parts(16, 'The Time Machine', { author: 'H. G. Wells' }), text('timemachine_wells.epub'), text('Frankenstein.azw3', { title: 'Frankenstein', author: 'Mary Shelley' }),
    heard('study in scarlet.mp3', 289, { title: 'A Study in Scarlet, read for the evenings by a very patient voice', author: 'Arthur Conan Doyle' }),
    heard('Pride and Prejudice.mp3', 695, { title: 'Pride and Prejudice', author: 'Jane Austen' }), text('Pride and Prejudice.epub', { title: 'Pride and Prejudice', author: 'Jane Austen' }),
  ], left };
};
