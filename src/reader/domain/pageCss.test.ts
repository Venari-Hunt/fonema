import { expect, test } from 'vitest';
import { classes, declare, scaled, selector } from './pageCss';

const none = new Set<string>();

test('a book shapes its page but never colors it, moves off it or loads anything', () => {
  expect(declare('text-indent', '1.5em', none)).toBe('1.5em');
  expect(declare('text-align', 'justify', none)).toBe('justify');
  for (const [p, v] of [['color', 'red'], ['background-color', '#fff'], ['position', 'fixed'], ['z-index', '9'], ['transform', 'scale(9)'], ['opacity', '0'], ['content', 'url("x.png")'], ['list-style-image', 'url(x)'], ['display', 'flex']]) expect(declare(p, v, none), p).toBeNull();
});

test('absolute lengths follow the text size, relative ones and quoted text stay', () => {
  expect(scaled('12pt')).toBe('calc(16 * var(--bk-px))');
  expect(scaled('0px')).toBe('0');
  expect(scaled('1.2em 5%')).toBe('1.2em 5%');
  expect(scaled('"10px"')).toBe('"10px"');
  expect(declare('font-size', 'x-large', none)).toBe('calc(24 * var(--bk-px))');
});

test("a book's own font gets its own name", () => {
  expect(declare('font-family', '"My Serif", Georgia, serif', new Set(['my serif']))).toBe('"bk my serif", Georgia, serif');
});

test('selectors stay inside the page, with the book names marked', () => {
  expect(selector('p.first', '.r')).toBe('.r p.bk-first');
  expect(selector('body > h1, #top', '.r')).toBe('.r .bk-body > h1, .r #bk-top');
  expect(selector('html', '.r')).toBe('.r .bk-html');
  expect(selector(':is(h1, h2) + p', '.r')).toBe('.r :is(h1, h2) + p');
});

test("the words' own elements never count as the book's", () => {
  expect(selector('p > *', '.r')).toBe('.r p > :where(:not(x-w))');
  expect(selector('span:first-child', '.r')).toBe('.r span:nth-child(1 of :not(x-w))');
});

test('attribute selectors follow the names the page uses', () => {
  expect(selector('[class~="calibre"]', '.r')).toBe('.r [class~="bk-calibre"]');
  expect(selector('[epub\\:type="chapter"]', '.r')).toBe('.r [data-type="chapter"]');
  expect(selector('a[href=".x"]', '.r')).toBe('.r a[href=".x"]');
});

test('classes marks each name', () => {
  expect(classes(' a  b-2 ')).toBe('bk-a bk-b-2');
  expect(classes(undefined)).toBe('');
});
