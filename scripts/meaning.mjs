// The meaning of words in mock mode (docs/mock.md, docs/dictionary.md): a real mouse and keyboard over DevTools in a headless
// Edge (muted). Asks for a word without a dictionary, downloads it, looks up words, forms and phrases by the bar, the right-click
// menu and the keys, in the page and in One word; closes it in every way. Screenshots of each.
// node scripts/meaning.mjs [folder for screenshots] [book id]   (needs `npm run mock` running; FONEMA_URL for another port)
// The words come from src/dev/dictionary.json, so the book must be The Sign of the Four, chapter 2 (LibriVox).
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-meaning-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/', BOOK = process.argv[3] ?? 'the-sign-of-the-four-chapter-2-dramatic-reading';
const PT = process.env.FONEMA_LANG === 'pt-BR';
const { port } = openEdge('meaning', AWAKE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (what, good, more = '') => { if (!good) failed++; console.log(`${good ? 'ok  ' : 'FAIL'} ${what}${good ? '' : ` ${JSON.stringify(more)}`}`); };

for (let i = 0; i < 50; i++) { await sleep(200); try { await fetch(`http://127.0.0.1:${port}/json`); break; } catch { /* starting */ } }
const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map(), errors = [];
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
  if (d.method === 'Page.screencastFrame') send('Page.screencastFrameAck', { sessionId: d.params.sessionId });
  if (d.method === 'Runtime.exceptionThrown') { const e = d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text; if (!e.includes('transformCallback')) errors.push(e); }
});
const send = (method, params = {}) => new Promise((r, no) => { const n = ++id, late = setTimeout(() => no(new Error(`${method} gave no answer in 10 s`)), 10000); pending.set(n, (d) => { clearTimeout(late); r(d); }); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const until = async (js, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await run(js)) return true; return false; };
const mouse = (type, x, y, button = 'left') => send('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mouseReleased' ? 0 : button === 'right' ? 2 : 1, clickCount: 1 });
const click = async (x, y, button) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await mouse('mousePressed', x, y, button); await mouse('mouseReleased', x, y, button); await sleep(300); };
const KEYS = { Escape: 27, Enter: 13, ArrowDown: 40, Tab: 9, ' ': 32 };
const key = async (k, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: KEYS[k], modifiers, ...(type === 'keyDown' && k === 'Enter' && { text: '\r' }) }); await sleep(250); };
const shot = async (name) => writeFileSync(join(out, `${PT ? 'pt-' : ''}${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const size = async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(400); };
const look = async (k, v) => { await run(`(async () => { const u = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/shared/look.ts')); (await import(u)).setLook(${JSON.stringify(k)}, ${JSON.stringify(v)}); })()`); await sleep(700); };
const box = (css) => run(`(() => { const e = document.querySelector(${JSON.stringify(css)}); if (!e) throw new Error('not there: ' + ${JSON.stringify(css)}); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.left, r.right, r.top, r.bottom]; })()`);
const press = async (css) => { const [x, y] = await box(css); await click(x, y); };
const open = async (q = '') => { await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(BOOK)}&fresh${q}` }); await sleep(300); if (!await until('document.querySelectorAll(".lines .w").length > 30 && document.querySelector("audio").readyState > 0 && !!document.querySelector(".ln.cur")', 15000)) throw new Error('the book did not open'); await sleep(500); };
const wordOf = (w) => run(`[...document.querySelectorAll('.lines .w[data-i]')].find((e) => e.textContent.trim().replace(/[^\\p{L}]+$/u, '') === ${JSON.stringify(w)})?.dataset.i`);
/** Where a word is, once it is well inside the page: the audio goes to its line when it isn't. */
const at = async (i) => {
  const css = `.lines .w[data-i="${i}"]`;
  if (!(await run(`(() => { const r = document.querySelector('${css}').getBoundingClientRect(), p = document.querySelector('.page-r').getBoundingClientRect(); return r.top > p.top + 60 && r.bottom < p.bottom - 60; })()`))) { await run(`document.querySelector('audio').currentTime = +document.querySelector('${css}').closest('.ln').dataset.t + 0.1; document.querySelector('.back-now')?.click()`); await sleep(1200); await run('document.querySelector("audio").pause()'); }
  return box(css);
};
/** Selects words with the mouse; n = how many from the first. */
const select = async (w, n = 1) => { const i = +await wordOf(w), a = await at(i), b = await at(i + n - 1); await mouse('mousePressed', a[2] + 1, a[1]); for (let k = 1; k <= 6; k++) await mouse('mouseMoved', a[2] + ((b[3] - 1 - a[2]) * k) / 6, a[1] + ((b[1] - a[1]) * k) / 6); await mouse('mouseReleased', b[3] - 1, b[1]); await sleep(350); return i; };
const pop = () => run('(() => { const e = document.querySelector(".mean-pop"); return e && getComputedStyle(e).visibility === "visible" ? e.innerText : ""; })()');
const ROW = '.mk-links > .btn:has(use[href$="i-book-open-text"])';
const menuRow = '.menu-item:has(use[href$="i-book-open-text"])';
const paused = () => run('document.querySelector("audio").paused');
const inside = () => run('(() => { const r = document.querySelector(".mean-pop").getBoundingClientRect(), p = document.querySelector(".player").getBoundingClientRect(), a = document.querySelector(".asked")?.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= p.top && (!a || r.bottom <= a.top || r.top >= a.bottom || r.right <= a.left || r.left >= a.right); })()');

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1920, 1080);
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 });
  await open();

  // no dictionary yet: it says what it would download; the download shows, then the meaning
  await select('composure'); await shot('1-bar');
  await press(ROW); ok('without a dictionary it offers one', (await pop()).includes('39 MB'), await pop());
  ok('the bar went', !(await run('!!document.querySelector(".mk-bar")')));
  ok('the word stays marked', (await run('document.querySelector(".asked")?.textContent.trim()')) === 'composure');
  await shot('2-get');
  await press('.mean-get .btn'); ok('the button shows it is on its way', await run('document.querySelector(".mean-get .btn").disabled')); await shot('3-getting');
  ok('then the meaning is there', await until('!!document.querySelector(".mean ol li")'), await pop());
  await shot('4-found'); ok('it stands beside the word', await inside());

  // closing: Esc, a click on the text, a scroll; the audio waits and goes on
  await key('Escape'); ok('Esc closes it', !(await pop()) && !(await run('!!document.querySelector(".asked")')));
  await run('document.querySelector("audio").play()'); await sleep(400);
  const dainty = await wordOf('dainty'); let p = await at(dainty);
  await click(p[0], p[1], 'right'); await shot('5-menu');
  await press(menuRow); ok('the right-click menu opens it', /dainty/i.test(await pop()), await pop()); ok('the audio waits', await paused());
  const was = await run('document.querySelector("audio").currentTime');
  p = await box('.ch-title'); await click(p[2] + 4, p[1]);
  ok('a click outside closes it', !(await pop())); ok('and the audio goes on from there', !(await paused()) && Math.abs((await run('document.querySelector("audio").currentTime')) - was) < 2);
  await run('document.querySelector("audio").pause()'); await sleep(300);

  // forms lead to their word, phrases to themselves, and what isn't there says so
  await select('gloved'); await press(ROW); const g = await pop();
  ok('a form brings its word', /glove\b/i.test(g.replace(/gloved/gi, '')), g); await shot('6-form'); await key('Escape');
  await select('well', 3); ok('a few words can be asked about', await run(`!!document.querySelector('${ROW}')`)); await key('Escape');
  await select('She', 7); ok('a sentence can’t', !(await run(`!!document.querySelector('${ROW}')`))); await key('Escape');
  await select('Morston'); await press(ROW); ok('a word it doesn’t have', /Morston/.test(await pop()) && !(await run('!!document.querySelector(".mean")'))); await shot('7-none'); await key('Escape');

  // examples under their meaning, the origin, and the sayings with their own meaning
  await select('small'); await press(ROW);
  const parts = await run('(() => { const e = document.querySelector(".mean-pop"), n = (s) => e.querySelectorAll(s).length; return { q: n(".mean li q"), o: n(".mean-o"), say: n(".mean dt"), means: [...e.querySelectorAll(".mean dd")].every((d) => d.innerText.trim().length > 3), wide: e.querySelector(".fn-body").scrollWidth <= e.querySelector(".fn-body").clientWidth }; })()');
  ok('examples, origin and expressions are there', parts.q > 0 && parts.o > 0 && parts.say > 0 && parts.means && parts.wide, parts); await shot('16-parts');
  await run('document.querySelector(".mean dt").scrollIntoView({ block: "center" })'); await sleep(200); await shot('17-expressions'); await key('Escape');

  // the source
  await select('sombre'); await press(ROW); await press('.mean-foot .btn');
  await sleep(200);
  ok('Wiktionary opens on the word', (await run('window.mockLink')) === 'https://en.wiktionary.org/wiki/sombre', await run('window.mockLink')); await key('Escape');

  // only keys: the menu of the line has the word being heard; the focus goes in and comes back
  await run('document.querySelector("audio").currentTime = 12'); await sleep(500); await run('document.querySelector(".page-r").focus()');
  // a key's own context menu doesn't come through DevTools: this is the event it sends
  await run('document.querySelector(".page-r").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))'); await sleep(300);
  for (let i = 0; i < 12 && !(await run(`document.activeElement.matches(${JSON.stringify(menuRow)})`)); i++) await key('ArrowDown');
  await key('Enter'); await sleep(300); ok('the keys open it', !!(await pop())); ok('and the arrows scroll it', await run('document.activeElement.matches(".mean-pop .fn-body")'), await run('document.activeElement.outerHTML.slice(0, 200)')); await shot('8-keys');
  await key('Escape'); ok('Esc gives the page the keys back', await run('document.activeElement.matches(".page-r")'), await run('document.activeElement.outerHTML.slice(0, 200)'));

  // every layout, size and look
  for (const [w, h] of [[1440, 900], [1280, 800], [960, 1032]]) { await size(w, h); await select('dainty'); await press(ROW); ok(`it fits ${w}×${h}`, !!(await pop()) && await inside()); await shot(`9-${w}`); await key('Escape'); }
  await size(1920, 1080);
  for (const theme of ['sepia', 'paper']) { await look('page', theme); await select('dainty'); await press(ROW); await shot(`10-${theme}`); await key('Escape'); }
  await look('page', 'black');
  await look('layout', 'book'); await select('dainty'); await press(ROW); ok('in the Book layout too', !!(await pop()) && await inside()); await shot('11-book'); await key('Escape');
  await look('layout', 'word'); await run('document.querySelector("audio").currentTime = 14'); await sleep(500);
  p = await box('.rsvp-word'); await click(p[0], p[1], 'right');
  await press(menuRow); ok('in One word too', !!(await pop()) && await inside(), await pop()); await shot('12-one-word'); await key('Escape'); await look('layout', 'lines');
  await look('bed', true); await sleep(300); await select('dainty'); await press(ROW); ok('reading from bed', !!(await pop()) && await inside()); await shot('13-bed'); await key('Escape'); await look('bed', false);

  // Settings
  await press('.bar-tools > .btn:has(use[href$="i-settings"])'); await sleep(500);
  await run('[...document.querySelectorAll(".sec-h")].find((e) => /Dictionaries|Dicionários/.test(e.textContent)).scrollIntoView()'); await sleep(400); await shot('14-settings');

  // a download that fails says why, and can be tried again
  await open('&dict=fail'); await select('dainty'); await press(ROW); await press('.mean-get .btn');
  ok('a failed download says so', await until('!!document.querySelector(".mean-err")')); ok('and can be tried again', !(await run('document.querySelector(".mean-get .btn").disabled'))); await shot('15-failed');
  ok('no errors on the page', !errors.length, errors);
} catch (e) { failed++; console.error(e, errors); await shot('failed').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all ok', out);
process.exit(failed ? 1 : 0);
