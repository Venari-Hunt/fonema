import { expect, test } from 'vitest';
import { only, sorted, tagged, tagIn, tagsOf, withTyped } from './order';

const b = (title: string, author = '', more: { openedAt?: number; createdAt?: number; tags?: string[]; finished?: boolean; grade?: number } = {}) => ({ title, author, openedAt: 0, createdAt: 0, ...more });
const titles = (list: { title: string }[]) => list.map((x) => x.title);

test('by title, without the article, numbers as numbers', () => {
  expect(titles(sorted([b('The Prince'), b('O Alienista'), b('Book 10'), b('Book 2'), b('Árvore'), b('A')], 'title'))).toEqual(['A', 'O Alienista', 'Árvore', 'Book 2', 'Book 10', 'The Prince']);
});

test('by author: the name they are known by, then the title; no author last', () => {
  expect(titles(sorted([b('Notes'), b('War', 'H. G. Wells'), b('Emma', 'Jane Austen'), b('Dom Casmurro', 'Machado de Assis'), b('The Time Machine', 'Wells, H. G.')], 'author'))).toEqual(['Dom Casmurro', 'Emma', 'War', 'The Time Machine', 'Notes']);
});

test('last opened first, then the newest of those never opened; the list given stays as it was', () => {
  const list = [b('old', '', { createdAt: 1 }), b('new', '', { createdAt: 9 }), b('read', '', { openedAt: 5 }), b('now', '', { openedAt: 7 })];
  expect(titles(sorted(list, 'opened'))).toEqual(['now', 'read', 'new', 'old']);
  expect(titles(sorted(list, 'added')).slice(0, 2)).toEqual(['new', 'old']);
  expect(titles(list)[0]).toBe('old');
});

test('the best first, those without stars as they were last opened', () => {
  expect(titles(sorted([b('none', '', { openedAt: 2 }), b('taken back', '', { openedAt: 3, grade: 0 }), b('good', '', { grade: 8 }), b('best', '', { grade: 9 })], 'grade'))).toEqual(['best', 'good', 'taken back', 'none']);
});

test('what is being read, what is finished, and one tag of them', () => {
  const list = [b('new'), b('going', '', { openedAt: 1, tags: ['Sleep'] }), b('done', '', { openedAt: 1, finished: true, tags: ['sleep', 'História'] }), b('again', '', { openedAt: 1, finished: false }), b('by hand', '', { finished: true })];
  expect(titles(only(list, 'all'))).toHaveLength(5);
  expect(titles(only(list, 'reading'))).toEqual(['going', 'again']);
  expect(titles(only(list, 'finished'))).toEqual(['done', 'by hand']);
  expect(titles(only(list, 'all', 'sleep'))).toEqual(['going', 'done']);
  expect(titles(only(list, 'finished', 'historia'))).toEqual(['done']);
  expect(tagsOf(list)).toEqual(['História', 'Sleep']);
});

test('tags typed: a comma between them, the "#" optional, one in use stays as it is written', () => {
  const all = ['Classics', 'História', 'to sleep'];
  expect(withTyped(['Classics'], ' #to  sleep, historia ,, new one, CLASSICS', all)).toEqual(['Classics', 'to sleep', 'História', 'new one']);
  expect(withTyped([], '', all)).toEqual([]);
  expect([tagIn([b('x', '', { tags: ['História'] })], 'historia'), tagIn([b('x')], 'gone'), tagIn([], '')]).toEqual(['História', '', '']);
  expect([tagged({ tags: ['To Sleep'] }, '#to sl'), tagged({ tags: ['To Sleep'] }, 'sleep'), tagged({ tags: ['a'] }, '#'), tagged({}, 'a')]).toEqual([true, true, false, false]);
});
