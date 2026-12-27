// Many files at once in mock mode (docs/mock.md), with real keys and clicks in a headless Edge: the list, its question, joining, splitting, adding.
// node scripts/many.mjs [folder for screenshots]   (needs `npm run mock` running; FONEMA_LANG=pt-BR in Portuguese)
import { openPage } from './page.mjs';

const p = await openPage('many', process.argv[2]);
const { run, is, ok, press, key, shot, size, until } = p;
const rows = `[...document.querySelectorAll('.many > li')].map((e) => [e.querySelector('.list-title').textContent, e.querySelector('.mb-on, input').checked])`;
const names = `[...document.querySelectorAll('.many > li .list-title')].map((e) => e.textContent)`;
const sub = (n) => `document.querySelectorAll('.many > li .list-sub')[${n}].textContent`;
const drop = (paths) => run(`window.mockDrop(${JSON.stringify(paths)})`);
const listed = `!!document.querySelector('.many, .many-left')`;
const SCARLET = 'A Study in Scarlet, read for the evenings by a very patient voice';
/** What sticks out of the window, or of what it is in; and the columns that don't line up. */
const OUT = `(() => { const d = document.querySelector('.dlg'), w = d.getBoundingClientRect(), body = d.querySelector('.dlg-body');
  const bad = [...d.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w.right + 1 || r.left < w.left - 1); }).map((e) => e.className);
  const x = (css) => new Set([...d.querySelectorAll(css)].map((e) => Math.round(e.getBoundingClientRect().left))).size;
  const foot = d.querySelector('.dialog-foot').getBoundingClientRect();
  return [...bad, ...(body.scrollWidth > body.clientWidth ? ['body'] : []), ...(w.top < 0 || w.bottom > innerHeight || foot.bottom > innerHeight ? ['window'] : []), ...['.mb .cover', '.mb .fd-main', '.mb .btn-icon'].filter((c) => x(c) > 1)]; })()`;

try {
  await p.go('?fresh&shelf=Pride&many&adds', `document.querySelectorAll('.s-bk').length === 1`);
  await drop(['D:\\Audiobooks']);
  ok('a folder dropped on the library opens the window', await until(`!!document.querySelector('.dlg .many-bar')`));
  ok('and is sorted', await until(listed));
  await is('into these books, the one in the library unticked', rows, [[SCARLET, true], ['Dom Casmurro', true], ['Pride and Prejudice', false], ['The Time Machine', true], ['Frankenstein', true], ['timemachine wells', true]]);
  ok('what each is made of', /8 h 41 min.*EPUB/.test(await run(sub(1))) && /^(Already|Já)/.test(await run(sub(2))) && /16 /.test(await run(sub(3))), await run(sub(3)));
  await is('what is left out says why', `[...document.querySelectorAll('.many-left li')].map((e) => e.querySelector('b').textContent + (/: .{5}/.test(e.textContent) ? '' : '?'))`, ['cover.jpg', 'Old book.azw3', 'dom_casmurro.pdf']);
  await is('the focus is in the window', `document.querySelector('.dlg').contains(document.activeElement)`, true);
  await shot('1-list');
  await press('.many-left summary'); await run(`document.querySelector('.many-left').scrollIntoView({ block: 'end' })`); await shot('2-left-out');
  await is('nothing sticks out at 1440', OUT, []);
  for (const [w, h] of [[960, 1032], [1280, 800], [1920, 1080], [800, 600]]) { await size(w, h); await is(`nor at ${w}`, OUT, []); await shot(`3-${w}`); }
  await size(1440, 900);

  const before = await run(`document.querySelector('.foot-say').textContent`);
  await press('.many input', 1);
  ok('unticked, its hours are not counted', (await run(`document.querySelector('.foot-say').textContent`)) !== before && /3|4/.test(await run(`document.querySelector('.dialog-foot .btn-primary').textContent`)));
  await press('.many input', 1);
  await is('one question, about the text with the odd name', `[document.querySelectorAll('.mb-ask').length, document.querySelector('.mb-ask b').textContent]`, [1, 'The Time Machine']);
  await run(`document.querySelector('.mb-ask').scrollIntoView({ block: 'center' })`); await shot('4-question');
  await press('.mb-ask .btn');
  await is('yes: one book, open, with its text last', `[${names}.length, document.querySelectorAll('.mb-files li').length, document.querySelector('.mb-files li:last-child span').textContent, document.querySelectorAll('.mb-ask').length]`, [5, 17, 'timemachine_wells.epub', 0]);
  await run(`document.querySelector('.mb-in').scrollIntoView({ block: 'center' })`); await shot('5-files'); await is('its files stay in line', OUT, []);

  await press('.mb-in .btn', 1);
  await is('it may join only one that has no other text', `[...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent.trim())`, [SCARLET]);
  await shot('6-join'); await key('Escape');
  await is('Esc closes the menu, not the window', `[!!document.querySelector('.menu'), !!document.querySelector('.dlg')]`, [false, true]);
  await press('.mb-in .btn', 0);
  await is('taken apart, each file is a book', `${names}.length`, 4 + 17);
  await press('.scrim'); ok('a click beside it closes it', await until(`!document.querySelector('.dlg')`));

  await press('.s-add'); await press('.dlg .segmented button', 1); await shot('7-pick'); await press('.dlg .drop');
  ok('picking many files does the same', await until(`document.querySelectorAll('.many > li').length === 6`));
  await press('.mb-ask .btn', 1);
  await is('no: two books, no question', `[${names}.length, document.querySelectorAll('.mb-ask').length]`, [6, 0]);
  await run(`document.querySelector('.many input').focus()`); await key(' ');
  await is('Space unticks', `document.querySelector('.many input').checked`, false); await key(' ');
  await press('.dialog-foot .btn-primary'); ok('Add closes the window', await until(`!document.querySelector('.dlg')`));
  await is('the ticked ones went in, with parts and text', `window.mockAll.map((b) => [b.title, b.parts?.length ?? 0, b.textFile.split('\\\\').pop()])`, [[SCARLET, 0, ''], ['Dom Casmurro', 0, 'dom_casmurro.epub'], ['The Time Machine', 16, '']]);
  await is('and the one to read', `window.mockTexts.map((x) => x.split('\\\\').pop())`, ['Frankenstein.azw3', 'timemachine_wells.epub']);

  await p.go('?fresh&shelf=Pride&many&adds=2', `document.querySelectorAll('.s-bk').length === 1`);
  await drop(['D:\\a.mp3', 'D:\\b.mp3']); await until(listed); await size(1280, 800); await run(`document.querySelector('.dlg-body').scrollTo(0, 9999)`); await press('.dialog-foot .btn-primary');
  ok('one that can’t be added says why, in sight', await until(`(() => { const a = document.querySelector('.dlg .alert'); return a && a.getBoundingClientRect().top >= document.querySelector('.dlg-body').getBoundingClientRect().top; })()`)); await size(1440, 900); await shot('8-failed');
  await is('the one before it left the list, it is still there', names + `.slice(0, 2)`, ['Dom Casmurro', 'Pride and Prejudice']);
  await press('.dialog-foot .btn-primary'); ok('adding again goes on with the rest', await until(`!document.querySelector('.dlg')`));
  await is('nothing went in twice', `window.mockAll.map((b) => b.title).filter((t) => t.startsWith('A Study')).length`, 1);

  await drop(['D:\\a.mp3']); ok('one audio file is one book, as before', await until(`document.querySelector('.dlg .drop.has .list-title')?.textContent === 'a.mp3'`));
  await drop(['D:\\a.epub']); ok('its text goes with it', await until(`document.querySelectorAll('.dlg .drop.has').length === 2`)); await shot('9-one'); await key('Escape');
  await drop(['D:\\a.mp3', 'D:\\a.epub']); ok('both at once too', await until(`document.querySelectorAll('.dlg .drop.has').length === 2`)); await key('Escape');

  for (const v of ['parts', 'none', 'looking', 'error']) {
    await p.go(`?fresh&shelf=Pride&many=${v}`, `document.querySelectorAll('.s-bk').length === 1`); await drop(['D:\\x']);
    ok(`${v} shows`, await until({ parts: `document.querySelectorAll('.many > li').length === 1`, none: `document.querySelectorAll('.many-left[open] li').length === 3`, looking: `/3/.test(document.querySelector('.many-say')?.textContent) || /\\d/.test(document.querySelector('.many-say')?.textContent)`, error: `!!document.querySelector('.dlg .alert')` }[v]));
    await p.until('false', 250); await shot(`10-${v}`); await is(`${v}: nothing sticks out`, OUT, []);
  }
  await p.end();
} catch (e) { await p.end(e); }
