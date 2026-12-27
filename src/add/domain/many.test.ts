import { describe, expect, it } from 'vitest';
import type { SeenFile } from '../../shared/api';
import { apart, asNew, hadAlready, isMany, join, partTitle, put, sortFiles, type Sorted } from './many';

const H = 3600;
const file = (path: string, more: Partial<SeenFile> = {}): SeenFile => {
  const name = path.split('/').pop()!, ext = name.split('.').pop()!.toLowerCase(), kind = ['mp3', 'm4b', 'opus'].includes(ext) ? 'audio' : 'text';
  return { path, name, ext, kind, title: '', author: '', album: '', track: 0, disc: 0, duration: kind === 'audio' ? 900 : 0, words: kind === 'text' ? 50000 : 0, ...more };
};
const count = (n: number, name: (i: string) => string, more: (i: number) => Partial<SeenFile> = () => ({})) => Array.from({ length: n }, (_, i) => file(name(`${i + 1}`.padStart(2, '0')), more(i + 1)));
const sort = (files: SeenFile[], library: Parameters<typeof sortFiles>[2] = []) => sortFiles(files, [], library);
/** "Dune (3 audio + epub)" */
const say = (s: Sorted) => s.books.map((b) => `${b.title} (${[b.audio.length && `${b.audio.length} audio`, b.text?.ext].filter(Boolean).join(' + ')}${b.maybe ? `, of ${s.books.find((x) => x.id === b.maybe)!.title}?` : ''}${b.here ? ', here' : ''})`);

describe('parts of one book', () => {
  it('count up with one name', () => {
    for (const name of [(i: string) => `D:/x/Dune ${i}.mp3`, (i: string) => `D:/x/${i} - Dune.mp3`, (i: string) => `D:/x/Dune - part ${+i} of 12.mp3`, (i: string) => `D:/x/dune_${i}_64kb.mp3`, (i: string) => `D:/x/Dune (Disc 1) ${i}.mp3`]) {
      const s = sort(count(12, name).reverse());
      expect(s.books).toHaveLength(1);
      expect(s.books[0].title.toLowerCase()).toBe('dune');
      expect(s.books[0].audio.map((f) => f.name)).toEqual(count(12, name).map((f) => f.name));
    }
  });
  it('go by their number, not by the letters of it', () => {
    const s = sort([10, 2, 1, 9].map((i) => file(`D:/x/Dune ${i}.mp3`)));
    expect(s.books[0].audio.map((f) => f.name)).toEqual(['Dune 1.mp3', 'Dune 2.mp3', 'Dune 9.mp3', 'Dune 10.mp3']);
  });
  it('have an album, and tracks that say the order', () => {
    const s = sort(['C', 'A', 'B'].map((n, i) => file(`D:/x/${n}.mp3`, { album: 'Dune (Unabridged)', author: 'Frank Herbert', track: 3 - i, title: n })));
    expect(say(s)).toEqual(['Dune (Unabridged) (3 audio)']);
    expect(s.books[0].author).toBe('Frank Herbert');
    expect(s.books[0].audio.map((f) => f.track)).toEqual([1, 2, 3]);
  });
  it('have only numbers, or a name each: the folder names the book', () => {
    expect(say(sort(count(5, (i) => `D:/Books/Dom Casmurro/${i}.mp3`)))).toEqual(['Dom Casmurro (5 audio)']);
    const names = ['The Boy', 'The Desert', 'Spice'].map((n, i) => file(`D:/Books/Dune/0${i + 1} - ${n}.mp3`));
    expect(say(sort(names))).toEqual(['Dune (3 audio)']);
    expect(say(sort([file('D:/Books/Dom Casmurro/audio.mp3'), file('D:/Books/Emma/audio.mp3'), file('D:/Books/Emma/book.epub')]))).toEqual(['Dom Casmurro (1 audio)', 'Emma (1 audio + epub)']);
    // loose in a folder for anything
    expect(sort(count(3, (i) => `C:/Users/x/Downloads/${i}.mp3`)).books[0].title).toBe('01');
  });
  it('are on discs', () => {
    const s = sort([...count(2, (i) => `D:/Books/Dune/CD 2/${i}.mp3`), ...count(2, (i) => `D:/Books/Dune/CD 1/${i}.mp3`)]);
    expect(say(s)).toEqual(['Dune (4 audio)']);
    expect(s.books[0].audio.map((f) => f.path.slice(14))).toEqual(['CD 1/01.mp3', 'CD 1/02.mp3', 'CD 2/01.mp3', 'CD 2/02.mp3']);
  });
  it('are not the books of a series', () => {
    const long = { duration: 12 * H };
    expect(say(sort([file('D:/x/Dune 1.m4b', long), file('D:/x/Dune 2.m4b', long)]))).toEqual(['Dune 1 (1 audio)', 'Dune 2 (1 audio)']);
    expect(sort(count(3, (i) => `D:/x/Saga ${i}.m4b`, (i) => ({ ...long, album: 'Dune Saga', track: i }))).books).toHaveLength(3);
    // "part" says it, however long
    expect(say(sort([file('D:/x/Dune part 1.m4b', long), file('D:/x/Dune part 2.m4b', long)]))).toEqual(['Dune (2 audio)']);
  });
  it('are not books that only stand together', () => {
    expect(sort([file('D:/x/Dune.mp3'), file('D:/x/Emma.mp3'), file('D:/x/1984.mp3')]).books).toHaveLength(3);
    // one is missing, so they may be anything
    expect(sort(['01 - Dune', '02 - Emma', '05 - Persuasion'].map((n) => file(`D:/x/${n}.mp3`))).books).toHaveLength(3);
    expect(sort([file('D:/a/Dune 1.mp3'), file('D:/b/Dune 2.mp3')]).books).toHaveLength(2);
  });
});

describe('audio and its text', () => {
  it('are one book by title, whatever the spelling', () => {
    expect(say(sort([file('D:/x/Dom Casmurro.m4b'), file('D:/x/dom_casmurro.epub', { title: 'Dom Casmurro', author: 'Machado de Assis' })]))).toEqual(['Dom Casmurro (1 audio + epub)']);
    const s = sort([file('D:/x/Memórias Póstumas.mp3'), file('D:/y/memorias-postumas.epub')]);
    expect(s.books).toHaveLength(1);
    expect(sort([file('D:/x/01.mp3', { album: 'The Time Machine' }), file('D:/x/tm.epub', { title: 'Time Machine' })]).books).toHaveLength(1);
  });
  it('are asked about when the names are only close', () => {
    expect(say(sort([...count(16, (i) => `D:/x/${i} - The Time Machine.mp3`), file('D:/x/timemachine_wells.epub')]))).toEqual(['The Time Machine (16 audio)', 'timemachine wells (epub, of The Time Machine?)']);
    // the narrator as the author
    expect(say(sort([file('D:/x/Dune.mp3', { author: 'Scott Brick' }), file('D:/x/Dune.epub', { author: 'Frank Herbert' })]))).toEqual(['Dune (1 audio)', 'Dune (epub, of Dune?)']);
    // alone together in a folder
    expect(say(sort([file('D:/Books/Emma JA/em_jcl_v2.mp3'), file('D:/Books/Emma JA/austen158.epub')]))[1]).toContain('of em jcl v2?');
    // two fit
    expect(sort([file('D:/a/Dune.mp3'), file('D:/b/Dune.mp3'), file('D:/x/Dune.epub')]).books.filter((b) => b.maybe)).toHaveLength(1);
  });
  it('are left apart when they are other books', () => {
    expect(say(sort([file('D:/x/Dune.mp3'), file('D:/x/Dune.epub'), file('D:/x/Dune Messiah.epub'), file('D:/x/Emma.epub')]))).toEqual(['Dune (1 audio + epub)', 'Dune Messiah (epub)', 'Emma (epub)']);
    expect(say(sort([file('D:/x/Persuasion.mp3', { author: 'Jane Austen' }), file('D:/x/The Art of Persuasion.epub', { author: 'Bob Burg' })]))).toEqual(['Persuasion (1 audio)', 'The Art of Persuasion (epub)']);
  });
  it('keep the best of several kinds of file, and say so', () => {
    const s = sort([file('D:/x/Dune.pdf'), file('D:/x/Dune.epub'), file('D:/x/Dune.mobi')]);
    expect(say(s)).toEqual(['Dune (epub)']);
    expect(s.left).toEqual([{ name: 'Dune.mobi', why: 'twice', of: 'Dune.epub' }, { name: 'Dune.pdf', why: 'twice', of: 'Dune.epub' }]);
  });
  it('do not take a note for a book', () => {
    const s = sort([file('D:/x/Dune.mp3'), file('D:/x/read me.txt', { words: 40 })]);
    expect(say(s)).toEqual(['Dune (1 audio)']);
    expect(s.left).toEqual([{ name: 'read me.txt', why: 'short' }]);
  });
});

const had = (more: object) => [{ id: 'dune', title: 'Dune', author: 'Frank Herbert', source: 'D:/x/Dune.mp3', ...more }];
it('knows what the library has', () => {
  expect(say(sort([file('E:/y/dune.mp3')], had({})))).toEqual(['dune (1 audio, here)']);
  expect(say(sort([file('D:/x/Dune.mp3')], had({ title: 'My own name for it' })))).toEqual(['Dune (1 audio, here)']);
  expect(say(sort([file('E:/y/Dune.mp3', { author: 'Someone Else' })], had({})))).toEqual(['Dune (1 audio)']);
  // one to read, and now its audio
  expect(say(sort([file('E:/y/Dune.mp3')], had({ source: '', textOnly: true })))).toEqual(['Dune (1 audio)']);
  expect(say(sort([file('E:/y/Dune.epub')], had({ source: '', textOnly: true })))).toEqual(['Dune (epub, here)']);
});
it('does not tick what the library has, nor a file that may be its text', () => {
  const s = sort([file('E:/y/dune.mp3'), file('E:/y/dune_herbert.txt'), file('E:/y/Emma.epub')], had({}));
  expect(say(s)).toEqual(['dune (1 audio, here)', 'dune herbert (txt, of dune?)', 'Emma (epub)']);
  expect(hadAlready(s.books)).toEqual(s.books.slice(0, 2).map((b) => b.id));
  expect(join(s.books[0], s.books[1])?.here).toBe(s.books[0].here);
});

describe('by hand', () => {
  const s = sort([...count(2, (i) => `D:/x/Dune ${i}.mp3`), file('D:/x/Emma.epub'), file('D:/x/Persuasion.epub')]);
  const [dune, emma, persuasion] = s.books;
  it('two are put together, but a book has one text', () => {
    const one = put(dune, emma)!;
    expect(one).toMatchObject({ id: dune.id, title: 'Dune', text: { name: 'Emma.epub' } });
    expect(put(one, persuasion)).toBeNull();
  });
  it('made one by hand: numbers that go on keep their order, whichever was first', () => {
    const [d1, d2] = [sort([1, 2].map((i) => file(`D:/x/Dune 0${i}.mp3`))).books[0], sort([3, 4].map((i) => file(`D:/x/Dune 0${i}.mp3`))).books[0]];
    expect(join(d2, d1)!.audio.map((f) => f.name)).toEqual(['Dune 01.mp3', 'Dune 02.mp3', 'Dune 03.mp3', 'Dune 04.mp3']);
    const [x, y] = [sort([file('D:/x/End.mp3')]).books[0], sort([file('D:/x/Begin.mp3')]).books[0]];
    expect(join(x, y)!.audio.map((f) => f.name)).toEqual(['End.mp3', 'Begin.mp3']);
  });
  it('made one by hand: the book file says title and author, from either side; without them the audio does', () => {
    const heard = sort([file('D:/x/tm.mp3', { title: 'The Time Machine', author: 'Some Narrator' })]).books[0];
    const text = sort([file('D:/y/wells.epub', { title: 'The Time Machine: An Invention', author: 'H. G. Wells' })]).books[0], bare = sort([file('D:/y/wells.epub')]).books[0];
    for (const both of [join(heard, text)!, join(text, heard)!]) expect([both.title, both.author, both.audio.length, both.text?.ext]).toEqual(['The Time Machine: An Invention', 'H. G. Wells', 1, 'epub']);
    for (const both of [join(heard, bare)!, join(bare, heard)!]) expect([both.title, both.author]).toEqual(['The Time Machine', 'Some Narrator']);
    expect(join(text, bare)).toBeNull();
  });
  it('one audio and one text are Add book’s own; more, or a folder, are many', () => {
    expect([isMany(['audio']), isMany(['text']), isMany(['audio', 'text']), isMany(['text', 'audio'])]).toEqual([false, false, false, false]);
    expect([isMany(['']), isMany(['audio', 'audio']), isMany(['text', 'text']), isMany(['audio', 'text', 'text']), isMany(['audio', ''])]).toEqual([true, true, true, true, true]);
  });
  it('one is taken apart', () => {
    expect(apart(put(dune, emma)!, 50).map((b) => [b.id, b.title, b.audio.length, b.text?.ext])).toEqual([[50, 'Dune 01', 1, undefined], [51, 'Dune 02', 1, undefined], [52, 'Emma', 0, 'epub']]);
  });
});

describe('what is added', () => {
  it('has a chapter for each part', () => {
    const [b] = sort([file('D:/Dune/01 - The Boy.mp3', { duration: 60 }), file('D:/Dune/02 - Dune.mp3', { duration: 90 }), file('D:/Dune/03 - Chapter 9.mp3', { title: 'Spice' })]).books;
    expect([0, 1, 2].map((i) => partTitle(b, i))).toEqual(['The Boy', 'Chapter 2', 'Spice']);
    const n = asNew(b);
    expect(n.chapters).toEqual([{ title: 'The Boy', start: 0 }, { title: 'Chapter 2', start: 60 }, { title: 'Spice', start: 150 }]);
    expect(n.parts!.map((p) => [p.url, p.ext])).toEqual([['D:/Dune/01 - The Boy.mp3', 'mp3'], ['D:/Dune/02 - Dune.mp3', 'mp3'], ['D:/Dune/03 - Chapter 9.mp3', 'mp3']]);
    expect(n).toMatchObject({ title: 'Dune', source: 'D:/Dune/01 - The Boy.mp3', duration: 1050, textFile: '' });
  });
  it('is a plain book when it is one file', () => {
    expect(asNew(sort([file('D:/x/Dune.mp3'), file('D:/x/Dune.epub')]).books[0])).toEqual({ source: 'D:/x/Dune.mp3', title: 'Dune', author: '', site: 'Local file', duration: 900, chapters: [], textFile: 'D:/x/Dune.epub' });
  });
});
