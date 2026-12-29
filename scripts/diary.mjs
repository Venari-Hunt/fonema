// Stars, reviews and the diary in mock mode (docs/mock.md), with real keys and clicks in a headless Edge.
// node scripts/diary.mjs [folder for screenshots]   (needs `npm run mock` running; FONEMA_LANG=pt-BR in Portuguese)
import { BASE, openPage } from './page.mjs';

const p = await openPage('diary', process.argv[2]);
const { run, is, ok, press, key, type, shot, size, menuOf, item, until } = p;
// the made-up diary ends on this day
await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const D = Date, by = new D('2026-12-28T15:00').getTime() - D.now(); window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(D.now() + by); } static now() { return D.now() + by; } }; }` });
const NAV = (n) => press('.s-top .s-nav button', n);
const LAST = `window.mockCalls.at(-1)`;
const ROWS = `[...document.querySelectorAll('.d-row')].map((e) => [e.querySelector('.d-day').textContent, e.querySelector('b').textContent])`;
const SHUT = `!document.querySelector('dialog[open]')`;
const SAVED = `document.querySelector('.s-own .rate-keys, .s-mine .rate-keys').getAttribute('aria-valuenow')`;
const text = (css) => run(`document.querySelector(${JSON.stringify(css)})?.textContent`);
/** A click on star n (from 1), on its left or right half, with the mouse. */
const star = async (n, side = 'right', css = '.s-own') => {
  const [x, y] = await run(`(() => { const r = document.querySelectorAll('${css} .rate-keys > span')[${n - 1}].getBoundingClientRect(); return [r.left + r.width * ${side === 'left' ? 0.25 : 0.75}, r.top + r.height / 2]; })()`);
  for (const t of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type: t, x, y, button: t === 'mouseMoved' ? 'none' : 'left', clickCount: t === 'mouseMoved' ? 0 : 1 });
  await new Promise((r) => setTimeout(r, 150));
};
/** What is wider than its place (an icon button's empty edge may hang out), or stands over the thing beside it. */
const OUT = `(() => { const bad = document.documentElement.scrollWidth > innerWidth ? ['page'] : []; for (const row of document.querySelectorAll('.d-in, .d-head, .s-own, .rev-main .rate, .rev-dlg .dialog-foot, .s-top')) { const r = [...row.children].flatMap((e) => (e.matches('.s-nav, .bar-tools') ? [...e.children] : [e])).map((e) => e.getBoundingClientRect()).filter((r) => r.width); r.forEach((a, i) => { if (a.right > row.getBoundingClientRect().right + 17) bad.push(row.className + ' ' + i + ' sticks out'); r.slice(i + 1).forEach((b) => { if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(row.className + ' ' + i + ' overlaps'); }); }); } return bad; })()`;

try {
  await p.go('?fresh&shelf&diary&hero=Casmurro', `document.querySelectorAll('.s-bk').length === 12`);
  await is('the book being read keeps its numbers, with its stars and heart under them', `[!!document.querySelector('.s-read'), !!document.querySelector('.s-resume'), ${SAVED}, document.querySelector('.s-own .like').getAttribute('aria-pressed')]`, [true, true, '4', 'true']);
  await is('and what was said last', `document.querySelector('.s-rev p').textContent.startsWith('Bentinho')`, true);
  await is('finished books show their stars in the list', `[...document.querySelectorAll('.s-bk .stars')].length`, 4);
  await shot('1-reading');
  await star(3, 'left');
  await is('the left half of a star is a half', `[${LAST}, ${SAVED}]`, [{ grade: 5 }, '2.5']);
  await star(3, 'left');
  await is('the same again takes them off', `[${LAST}.grade, ${SAVED}]`, [0, '0']);
  await run(`document.querySelector('.s-own .rate-keys').focus()`); await key('ArrowUp'); await key('ArrowUp'); await key('ArrowUp');
  await is('the arrows set them, half by half', `[${LAST}.grade, document.querySelector('.s-own .rate-keys').ariaValueText.replace(',', '.').slice(0, 3)]`, [3, '1.5']);
  await press('.s-own .like');
  await is('the heart goes', `[${LAST}, document.querySelector('.s-own .like').getAttribute('aria-pressed')]`, [{ liked: false }, 'false']);

  await press('.s-own .btn');
  await is('the window: still reading, the text has the focus', `[document.querySelector('.rev-dlg [aria-pressed="true"]') === document.querySelector('.rev-dlg .segmented button'), document.activeElement.tagName, /38%/.test(document.querySelector('.rev-when').textContent)]`, [true, 'TEXTAREA', true]);
  await type('Now I doubt him.'); await star(5, 'left', '.rev-dlg'); await shot('2-window');
  ok('the number stands beside the stars', /^4[.,]5$/.test(await text('.rev-dlg output')), await text('.rev-dlg output'));
  await press('.rev-dlg .btn-primary'); await until(SHUT);
  await is('saved as a line at 38%', `(({ entry: e }) => [e.id, e.done, e.at, e.grade, e.text])(${LAST})`, [0, false, 38, 9, 'Now I doubt him.']);
  await is('and the book has its stars and its words', `[${SAVED}, document.querySelector('.s-rev p').textContent]`, ['4.5', 'Now I doubt him.']);
  await press('.s-rev .btn'); await shot('3-edit'); await press('.rev-dlg .foot-say .btn'); await until(SHUT);
  await is('Remove takes the line back', `[!!${LAST}.dropEntry, document.querySelector('.s-rev p').textContent.startsWith('Bentinho')]`, [true, true]);
  await press('.s-own .btn'); await type('x'); await key('Escape');
  await is('Esc closes it and nothing is saved', `[${SHUT}, 'dropEntry' in ${LAST}]`, [true, true]);
  const WORDS = `document.querySelector('.rev-dlg textarea').value`;
  await press('.s-own .btn'); await is('what was typed is there again', WORDS, 'x'); await press('.rev-dlg .dialog-foot > .btn'); await until(SHUT);
  await press('.s-own .btn'); await is('Cancel lets go of it', WORDS, ''); await key('Escape');

  await p.go('?fresh&shelf&diary&hero=Time', `document.querySelectorAll('.s-bk').length === 12`);
  await is('a finished book has no numbers and no resume', `[!!document.querySelector('.s-read, .s-ruler, .s-resume, .s-rev'), document.querySelectorAll('.s-meta span').length, document.querySelectorAll('.s-own .btn').length]`, [false, 2, 2]);
  await shot('4-finished');
  await star(4);
  await press('.s-own .btn');
  await is('its window has the day and no Remove', `[document.querySelector('.rev-when [type="date"]').value, document.querySelector('.rev-when [type="checkbox"]').checked, !!document.querySelector('.foot-say .btn')]`, ['2026-12-28', false, false]);
  await is('and the stars given outside', `document.querySelector('.rev-dlg .rate-keys').getAttribute('aria-valuenow')`, '4');
  await type('Eloi, Morlocks, and tea.'); await shot('5-window-finished'); await press('.rev-dlg .btn-primary'); await until(SHUT);
  await NAV(1);
  await is('the words are on the line its end got, not on a second one', `${ROWS}.filter(([, t]) => t === 'The Time Machine')`, [['28', 'The Time Machine']]);
  await is('the diary: newest first, each month once', `[${ROWS}.length, document.querySelectorAll('.d-row:not(.same)').length, ${ROWS}[1]]`, [7, 2, ['27', 'Dom Casmurro']]);
  await is('the year adds up', `[...document.querySelectorAll('.d-side dd')].map((e) => +e.textContent)`, [5, 2, 6]);
  await is('and so do the stars', `[...document.querySelectorAll('.d-bars i')].map((e) => Math.round(parseFloat(e.style.height)))`, [0, 0, 0, 0, 0, 0, 33, 100, 33, 33]);
  await shot('6-days');
  await press('.d-head .tab', 1);
  await is('Reviews has only lines with words', `document.querySelectorAll('.d-rev').length`, 6);
  await shot('7-reviews');
  await press('.d-rev > .btn', 2);
  await run(`(() => { const e = document.querySelector('.rev-when [type="date"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '2026-11-25'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await press('.rev-dlg .btn-primary'); await until(SHUT); await press('.d-head .tab', 0);
  await is('another day moves its line', `${ROWS}.at(-2)`, ['25', 'A Study in Scarlet']);
  await run(`(() => { const e = document.querySelector('.s-find input'); e.focus(); })()`); await type('prince');
  await is('finding from the diary goes to the books', `[...document.querySelectorAll('.s-list .s-bk b')].map((e) => e.textContent)`, ['The Prince']);
  await key('Escape');

  await menuOf('.s-list .s-bk', await run(`[...document.querySelectorAll('.s-list .s-bk')].findIndex((e) => e.textContent.includes('Pride'))`)); await shot('8-menu'); await item('#i-pen');
  await is('right-click reviews any book', `document.querySelector('.rev-main > b').textContent`, 'Pride and Prejudice'); await key('Escape');
  await press('.s-sort'); await press('[role="menuitemradio"]', 1);
  await is('Grade puts the best first', `[...document.querySelectorAll('.s-list .s-bk:not(.s-col *) b')].map((e) => e.textContent).slice(0, 3)`, ['Frankenstein', 'The Time Machine', 'Dom Casmurro']);
  await press('.s-sort'); await press('[role="menuitemradio"]', 0);

  for (const [w, h] of [[960, 1032], [1106, 800], [1280, 720], [1920, 1080]]) {
    await size(w, h);
    await p.go(`?fresh&shelf&diary&hero=Alice&${w}`, `!!document.querySelector('.s-own')`); await is(`the book's page fits at ${w}`, OUT, []); await shot(`9-book-${w}`);
    await press('.s-own .btn'); await is(`the window fits at ${w}`, OUT, []); await key('Escape');
    await NAV(1); await is(`the diary fits at ${w}`, OUT, []); await shot(`9-days-${w}`);
  }
  await size(1440, 900);
  await p.go('?fresh&shelf&screen=diary', `!!document.querySelector('.d-none')`); await shot('10-empty');
  await press('.d-head .tab', 1); await is('empty, it says how a line gets there', `document.querySelectorAll('.d-none p').length`, 1);

  const books = await (await fetch(`${BASE}mock-books/_list`)).json(), real = books.find((b) => b.cover && b.status === 'ready') ?? books.find((b) => b.status === 'ready');
  if (!real) console.log('skip the reader: no book in the books folder');
  else {
    await p.go(`?fresh&open=${encodeURIComponent(real.id)}`, `!!document.querySelector('.s-mine')`);
    await until(`document.querySelectorAll('.w').length > 20`);
    const MODE = `document.querySelector('.s-reader').dataset.screen`, was = await run(MODE);
    await star(4, 'left', '.s-mine');
    await is('stars while reading', `[${LAST}.grade, ${SAVED}]`, [7, '3.5']);
    await press('.s-mine > .btn'); await type('bdh 123 '); await run(`document.querySelector('.rev-dlg .rate-keys').focus()`); await key('ArrowUp'); await shot('11-reader-window');
    await is('the reader’s own keys wait behind the window', `[${MODE}, !!document.querySelector('.s-reader.playing, .mk-pen'), document.querySelector('.rev-dlg .rate-keys').getAttribute('aria-valuenow')]`, [was, false, '4']);
    await press('.rev-dlg .btn-primary'); await until(SHUT);
    await is('a review while reading has its place', `(({ entry: e }) => [e.done, e.at >= 1 && e.at <= 99, e.text])(${LAST})`, [false, true, 'bdh 123']);
    await shot('12-reader');
    for (const [w, h] of [[960, 1032], [1106, 800], [1440, 700]]) { await size(w, h); await is(`the reader's top row fits at ${w}`, OUT, []); await shot(`13-reader-${w}`); }
    await size(1440, 900); await NAV(2);
    await is('from the reader to the diary, with the real cover', `[${ROWS}.length, document.querySelectorAll('.d-in > :is(img.cover, .gen)').length]`, [1, 1]); await shot('14-real');
    await NAV(0); await until(`!!document.querySelector('.s-bk.cur')`); await menuOf('.s-bk.cur'); await item('circle-check');
    await is('marked as finished, it has a line of its own', `[!!document.querySelector('.s-resume'), document.querySelectorAll('.s-own .btn').length]`, [false, 2]);
    await press('.s-own .btn-ghost'); await until(`!!document.querySelector('.s-mine')`);
    await is('Read it again opens it at its start', `[window.mockCalls.some((c) => c.readAgain === true), document.querySelector('.player [data-pos]')?.textContent ?? '']`, [true, '0:00']);
    await NAV(0); await until(`!!document.querySelector('.s-own')`);
    await is('it is being read, and the diary keeps the first time', `[document.querySelectorAll('.s-own .btn').length, document.querySelector('.s-rev p').textContent]`, [1, 'bdh 123']);
  }
  // the phone: a thumb needs 44 px
  const SMALL = `[...document.querySelectorAll('.s-own :is(button, .rate-keys > span), .s-rev button, .rev-dlg :is(button, .rate-keys > span, .input), .d-in .btn, .d-rev .btn, .s-top button')].map((e) => [e.textContent.trim() || e.className, e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.height < 44 || r.width < 44)).map(([t, r]) => t + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))`;
  for (const [w, h] of [[390, 844], [360, 780], [844, 390]]) {
    await size(w, h); await p.go(`?fresh&shelf&diary&hero=Alice&phone&${w}`, `document.querySelectorAll('.s-bk').length === 12`);
    await is(`phone ${w}: the book's page`, `[${OUT}, ${SMALL}]`, [[], []]); await shot(`15-phone-${w}`);
    await press('.s-rev .btn'); await is(`phone ${w}: the window, Save in reach`, `[${OUT}, ${SMALL}, (() => { const d = document.querySelector('.rev-dlg'); d.scrollTop = 1e6; const r = document.querySelector('.rev-dlg .btn-primary').getBoundingClientRect(); return r.bottom <= innerHeight; })()]`, [[], [], true]); await shot(`16-phone-window-${w}`);
    await star(5, 'right', '.rev-dlg'); await press('.rev-dlg .btn-primary'); await until(SHUT);
    await is(`phone ${w}: saved`, `${LAST}.entry.grade`, 10);
    await NAV(1); await is(`phone ${w}: the days`, `[${ROWS}.length, ${OUT}, ${SMALL}]`, [7, [], []]); await shot(`17-phone-days-${w}`);
    await press('.d-head .tab', 1); await is(`phone ${w}: the reviews`, `[document.querySelectorAll('.d-rev').length, ${OUT}, ${SMALL}]`, [5, [], []]); await shot(`18-phone-reviews-${w}`);
  }
  if (real) {
    await size(390, 844); await p.go(`?fresh&phone&open=${encodeURIComponent(real.id)}`, `!!document.querySelector('.ph-top')`); await until(`document.querySelectorAll('.w').length > 20`);
    await run(`[...document.querySelectorAll('.ph-top .btn')].at(-1).click()`); await p.item('#i-pen');
    await is('phone, reading: More has the window', `!!document.querySelector('.rev-dlg[open]')`, true); await shot('19-phone-reader');
  }
  await p.end();
} catch (e) { await p.end(e); }
