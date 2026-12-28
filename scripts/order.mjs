// The library's order, filters, tags and Finished in mock mode (docs/mock.md), with real keys and clicks in a headless Edge.
// node scripts/order.mjs [folder for screenshots]   (needs `npm run mock` running; FONEMA_LANG=pt-BR in Portuguese)
import { openPage } from './page.mjs';

const p = await openPage('order', process.argv[2]);
const { run, is, ok, press, key, type, shot, size, menuOf, item } = p;
const TITLES = `[...document.querySelectorAll('.s-list .s-bk b')].map((e) => e.textContent)`;
const COUNT = `document.querySelector('.s-hd span b')?.textContent`;
const FIRST3 = `${TITLES}.slice(0, 3)`;
const sort = async (n) => { await press('.s-sort'); await press('[role="menuitemradio"]', n); };
const row = (t) => run(`[...document.querySelectorAll('.s-list .s-bk')].findIndex((e) => e.querySelector('b').textContent === ${JSON.stringify(t)})`);
const side = (t) => `[...document.querySelectorAll('.s-list .s-bk')].find((e) => e.querySelector('b').textContent === ${JSON.stringify(t)}).lastElementChild.textContent.trim()`;
const find = async (t) => { await run(`(() => { const e = document.querySelector('.s-find input'); e.focus(); e.select(); })()`); await type(t); };
/** What sticks out of the book list, or lies over its neighbor in the heading. */
const OUT = `(() => { const a = document.querySelector('.s-books').getBoundingClientRect(), bad = [...document.querySelectorAll('.s-books *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > a.right + 9; }).map((e) => e.className); const [x, y] = [...document.querySelectorAll('.has-sort > *')].map((e) => e.getBoundingClientRect()); return [...bad, ...(y && x.right > y.left ? ['heading'] : []), ...[...document.querySelectorAll('.s-show button')].filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent), ...(document.documentElement.scrollWidth > innerWidth ? ['page'] : [])]; })()`;

try {
  await p.go('?fresh&shelf', `document.querySelectorAll('.s-bk').length === 12`);
  await run(`localStorage.removeItem('fonema-sort')`);
  await p.go('?fresh&shelf&again', `document.querySelectorAll('.s-bk').length === 12`);
  await is('last opened first, also inside a collection', FIRST3, ['The Hound of the Baskervilles', 'A Study in Scarlet', 'The Sign of the Four']);
  await is('after it the books in none', `${TITLES}.slice(3, 6)`, ['Dom Casmurro', 'Memórias Póstumas de Brás Cubas', 'Pride and Prejudice']);
  await shot('1-library');
  const label = await run(`document.querySelector('.s-sort').textContent`);
  await sort(3);
  await is('by title, without The and A', `${TITLES}.slice(0, 2).concat(${TITLES}.slice(3, 5))`, ['The Hound of the Baskervilles', 'The Sign of the Four', 'Alice’s Adventures in Wonderland', 'Dom Casmurro']);
  ok('the button says so', (await run(`document.querySelector('.s-sort').textContent`)) !== label);
  await sort(4);
  await is('by author', `${TITLES}.slice(3, 5)`, ['Dom Casmurro', 'Memórias Póstumas de Brás Cubas']);
  await sort(2);
  await is('the newest', `${TITLES}.slice(3, 5)`, ['The Time Machine', 'The War of the Worlds']);

  await press('.s-show button', 2);
  await is('Finished shows them alone, in one list', `[${COUNT}, document.querySelectorAll('.s-col').length, document.querySelectorAll('.s-list .s-bk').length]`, ['04', 0, 4]);
  await shot('2-finished');
  await press('.s-show button', 1);
  await is('Reading: opened and not finished', `${TITLES}.length`, 5);
  await menuOf('.s-list .s-bk', await row('Pride and Prejudice')); await shot('3-menu'); await item('circle-check');
  await is('a book marked as finished leaves Reading', `${TITLES}.includes('Pride and Prejudice')`, false);
  await press('.s-show button', 2);
  await is('and is in Finished', `${TITLES}.includes('Pride and Prejudice')`, true);
  await menuOf('.s-list .s-bk', await row('Pride and Prejudice')); await item('undo-2');
  await is('Not finished takes it back', `${TITLES}.includes('Pride and Prejudice')`, false);
  await press('.s-show button', 0);
  await is('one being read again tells how far', side('Alice’s Adventures in Wonderland'), '20%');
  ok('one at its end says Finished', /Finished|Terminado/.test(await run(side('Frankenstein'))));

  await run(`document.querySelector('.s-sort').focus({ focusVisible: true })`); await key('Enter');
  ok('the menu opens by the keyboard, on its first line', await run(`document.activeElement === document.querySelector('[role="menuitemradio"]')`));
  await shot('4-order'); await key('Escape');
  ok('Esc gives the focus back', await run(`document.activeElement === document.querySelector('.s-sort')`));
  await press('.s-sort'); await press('[role="menuitemradio"]', 5);
  await is('one tag: its books, with the way back', `[document.querySelector('.s-only span').textContent.endsWith('#classics'), ${COUNT}]`, [true, '05']);
  await shot('5-tag');
  await press('.s-show button', 2);
  await is('a tag and Finished together', `${TITLES}.sort()`, ['Alice’s Adventures in Wonderland', 'Frankenstein']);
  await find('prince');
  await is('finding looks in every book', TITLES, ['The Prince']);
  await find('#to sleep');
  await is('a tag can be typed', `${TITLES}.length`, 2);
  await key('Escape');
  await press('.s-only button'); await press('.s-show button', 0);
  await is('Show all brings back every book', `${TITLES}.length`, 12);

  await menuOf('.s-list .s-bk', await row('The Prince')); await item('tag');
  ok('the box for a new tag has the focus', await run(`document.activeElement === document.querySelector('.tag-dlg input.input')`));
  await is('its own tags are ticked', `[...document.querySelectorAll('.tag-dlg :checked')].map((e) => e.parentElement.textContent.trim())`, ['nonfiction']);
  await shot('6-tags'); await type(' #Politics, CLASSICS'); await key('Enter');
  await is('Enter saves; one in use keeps its way of writing', `window.mockCalls.at(-1).tags`, ['nonfiction', 'Politics', 'classics']);
  await is('the window closes', `!!document.querySelector('dialog[open]')`, false);
  await press('.s-sort');
  await is('the new tag is in the menu', `[...document.querySelectorAll('[role="menuitemradio"]')].map((e) => e.textContent.trim()).includes('#Politics')`, true);
  await run(`[...document.querySelectorAll('[role="menuitemradio"]')].find((e) => e.textContent.trim() === '#Politics').click()`);
  await menuOf('.s-list .s-bk'); await item('tag'); await run(`[...document.querySelectorAll('.tag-dlg label')].find((e) => e.textContent.trim() === 'Politics').click()`); await press('.tag-dlg .btn-primary');
  await is('with its last tag gone, the list is every book again', `${TITLES}.length`, 12);

  await sort(3); await press('.s-show button', 1);
  await press('.s-top .s-nav button', 2); await p.until(`!document.querySelector('.s-books')`); await press('.s-top .s-nav button', 0); await p.until(`!!document.querySelector('.s-show')`);
  await is('order and filter are kept through another screen', `[document.querySelector('.s-show [aria-pressed="true"]') === document.querySelectorAll('.s-show button')[1], ${COUNT}]`, [true, '05']);
  await p.go('?shelf', `document.querySelectorAll('.s-bk').length === 12`);
  await is('a new start shows every book, in the same order', `${TITLES}[3]`, 'Alice’s Adventures in Wonderland');

  await press('.s-sort'); await press('[role="menuitemradio"]', 0);
  for (const [w, h] of [[960, 1032], [1280, 800], [1920, 1080], [1440, 900]]) { await size(w, h); await is(`nothing sticks out at ${w}`, OUT, []); await shot(`7-${w}`); }
  await size(960, 400); await press('.s-sort');
  ok('a long menu stays in a low window', await run(`(() => { const r = document.querySelector('.menu').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`)); await shot('8-low'); await key('Escape');
  await size(1440, 900);
  await p.go('?fresh&shelf=4', `document.querySelectorAll('.s-bk').length === 4`);
  await is('four books need no tools', `!!document.querySelector('.s-sort, .s-show')`, false);
  await size(390, 844); await p.go('?fresh&shelf&phone', `document.querySelectorAll('.s-bk').length === 12`);
  await run(`document.querySelector('.s-sort').scrollIntoView()`); await is('the phone has them too, big enough for a thumb', `[document.querySelector('.s-sort').offsetHeight >= 44, ${OUT}]`, [true, []]); await shot('9-phone');
  await p.end();
} catch (e) { await p.end(e); }
