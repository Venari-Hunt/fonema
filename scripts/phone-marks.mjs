// Marks made on the phone, in mock mode (docs/mock.md): a held word's menu, the sheet of a mark, its note, Undo, the Marks list.
// node scripts/phone-marks.mjs [folder for screenshots] [book id]   (needs `npm run mock` running and a book with audio; about 15 s)
import { BASE, openPage } from './page.mjs';

const list = await (await fetch(`${BASE}mock-books/_list`)).json();
const book = process.argv[3] ?? (list.find((b) => /bohemia/i.test(b.id)) ?? list.find((b) => b.audio)).id;
const p = await openPage('phone-marks', process.argv[2]);
const { run, is, ok, press, item, menuOf, type, shot, size, until, key } = p;
const marks = (more = '') => run(`(async () => (await window.__TAURI_INTERNALS__.invoke('get_book', { id: ${JSON.stringify(book)} })).marks${more})()`);
/** the nth word that stands whole between the top bar and the player */
const word = (n) => run(`(() => { const all = [...document.querySelectorAll('.lines .w[data-i]')].filter((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 180 && r.width > 12; }); return +all[Math.floor(all.length * ${n})].dataset.i; })()`);
/** what of the sheet is off the screen, or too small for a thumb */
const OUT = `(() => { const d = document.querySelector('.mk-bar'), b = d.getBoundingClientRect();
  return [...(Math.abs(b.bottom - innerHeight) > 1 || b.left > 0 || b.right < innerWidth ? ['sheet'] : []),
    ...[...d.querySelectorAll('button, textarea')].filter((e) => { const r = e.getBoundingClientRect(); return r.height < 44 || r.right > innerWidth || r.left < 0; }).map((e) => e.getAttribute('aria-label') || e.textContent)]; })()`;

try {
  await size(390, 844);
  await p.go(`?fresh&phone&open=${encodeURIComponent(book)}`, `!!document.querySelector('.lines .w')`);
  await p.until('false', 800);
  const before = (await marks()).length;

  const w = await word(0.7);
  await menuOf(`.w[data-i="${w}"]`);
  ok('a held word offers to highlight and to bookmark', await run(`[...document.querySelectorAll('.menu-item use')].filter((u) => /(tag|bookmark)$/.test(u.getAttribute('href'))).length === 2`));
  await shot('1-menu');
  await item('tag');
  ok('the sentence is highlighted', await until(`!!document.querySelector('.mk-h .w[data-i="${w}"], .mk-h[data-i="${w}"]')`));
  await is('and a message says so, with Undo and a note', `document.querySelectorAll('.lib-toast .toast-side .btn').length`, 2);
  await shot('2-made');
  ok('it is saved', (await marks()).length === before + 1);

  await press('.lib-toast .toast-side .btn', 0);
  ok('Add a note opens the sheet on the field', await until(`document.activeElement?.closest('.mk-bar') && document.activeElement.tagName === 'TEXTAREA'`));
  await is('the sheet is whole, for a thumb', OUT, []);
  await is('the marked words are above it', `(() => { const r = document.querySelector('.mk-h.is-open').getBoundingClientRect(); return r.top > 40 && r.bottom < document.querySelector('.mk-bar').getBoundingClientRect().top; })()`, true);
  await type('from the bus'); await until('false', 600);
  await shot('3-sheet');
  ok('the note is saved', (await marks()).some((x) => x.note === 'from the bus'));
  await press('.mk-dot', 2); await until('false', 300);
  ok('and another label', (await marks()).some((x) => x.note === 'from the bus' && x.label === 'l3'));
  await key('Escape');
  await is('Back closes the sheet, not the book', `[!!document.querySelector('.mk-bar'), !!document.querySelector('.s-reader')]`, [false, true]);
  await shot('4-note');

  await press('.mk-note');
  await is('a tap on the note opens it, without the keyboard', `[!!document.querySelector('.mk-bar'), document.activeElement.tagName !== 'TEXTAREA']`, [true, true]);
  await press('.lines .w', 3);
  await is('a tap on the text closes it and plays nothing', `[!!document.querySelector('.mk-bar'), document.querySelector('.s-key.go use').getAttribute('href').endsWith('play')]`, [false, true]);

  await menuOf(`.w[data-i="${w}"]`);
  await item('pencil');
  ok('held again, the highlight can be changed', await until(`!!document.querySelector('.mk-bar')`));
  await press('.mk-acts .btn-danger');
  ok('Remove takes it away', await until(`!document.querySelector('.mk-h .w[data-i="${w}"], .mk-h[data-i="${w}"]')`) && (await marks()).length === before);
  await press('.lib-toast .toast-side .btn');
  ok('and Undo brings it back with its note', await until(`!!document.querySelector('.mk-note')`) && (await marks()).some((x) => x.note === 'from the bus'));

  await menuOf(`.w[data-i="${await word(0.2)}"]`);
  await item('bookmark');
  ok('a line is bookmarked', await until(`!!document.querySelector('.mk-fold')`) && (await marks()).length === before + 2);
  await press('.mk-fold');
  ok('a tap on its corner opens it', await until(`!!document.querySelector('.mk-bar')`));
  await press('.mk-shut');
  await is('its cross closes it', `!!document.querySelector('.mk-bar')`, false);

  await press('.ph-top [aria-haspopup="menu"]'); await item('bookmark');
  ok('the Marks list has them', await until(`document.querySelectorAll('.mk-panel .mk-row').length >= 2`));
  await shot('5-list');
  await press('.mk-panel .mk-row > .btn-icon');
  ok('and changes one', await until(`!!document.querySelector('.mk-bar')`));
  await is('over the list', `(() => { const r = document.querySelector('.mk-bar').getBoundingClientRect(); return !!document.elementFromPoint(r.left + 30, r.top + 60).closest('.mk-bar'); })()`, true);
  await is('whole there too', OUT, []);
  await shot('6-list-sheet');
  await key('Escape');
  await is('Back closes the sheet and leaves the list', `[!!document.querySelector('.mk-bar'), !!document.querySelector('.mk-panel')]`, [false, true]);
  await key('Escape');

  // the MARK key: a tap bookmarks the line being heard, holding it highlights its sentence
  const hold = async (ms) => { const [x, y] = await run(`(() => { const r = document.querySelector('.mk-key').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await until('false', ms); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); await until('false', 400); };
  let had = await marks();
  await hold(700);
  let now = await marks();
  ok('MARK held highlights the sentence', now.length === had.length + 1 && now.some((m) => m.kind === 'highlight' && !had.some((h) => h.id === m.id)));
  await menuOf('.mk-key');
  await is('and Android\'s long press opens no menu over it', `!!document.querySelector('.menu')`, false);
  await shot('9-key');
  await press('.lib-toast .toast-side .btn', 1); await until('false', 300);
  had = await marks(); await hold(60); now = await marks();
  ok('a tap bookmarks the line', now.length === had.length + 1 && now.some((m) => m.kind === 'bookmark' && !had.some((h) => h.id === m.id)));
  await press('.ph-top [aria-haspopup="menu"]'); await shot('10-more'); await item('bed');
  await is('Read from bed is in More', `document.documentElement.dataset.big`, 'on');
  await shot('11-bed'); await press('.ph-top [aria-haspopup="menu"]'); await item('check');
  await is('and turns off there', `document.documentElement.dataset.big ?? 'off'`, 'off');

  await size(844, 390); await press('.mk-note');
  await is('on its side it fits', OUT, []);
  await shot('7-side'); await key('Escape');
  await size(360, 640); await press('.mk-note');
  await is('and on a small phone', OUT, []);
  await shot('8-small');
  await p.end();
} catch (e) { await p.end(e); }
