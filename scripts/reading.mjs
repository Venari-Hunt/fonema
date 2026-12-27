// A book without audio in mock mode (docs/mock.md): a real mouse over DevTools in a headless Edge (muted). Reads, finds, marks and
// writes a note, leaves and comes back to the same line, goes to the end, and looks at every layout, size and the phone; then the
// library, and adding one with and without a graphics card. A time of day or of audio anywhere on these screens is a failure.
// node scripts/reading.mjs [folder for screenshots] [book id]   (needs `npm run mock` running with a book made by the `real_text`
// test of src-tauri/src/reading.rs; FONEMA_URL for another port; about 40 s)
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-reading-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const PT = process.env.FONEMA_LANG === 'pt-BR';
const { port } = openEdge('reading', AWAKE);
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
const until = async (js, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await run(js)) return true; return false; };
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
const shot = async (name) => writeFileSync(join(out, `${PT ? 'pt-' : ''}${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const size = async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(400); };
const press = async (css, n = 0) => { await run(`(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${n}]; if (!e) throw new Error('not there: ' + ${JSON.stringify(css)}); e.click(); })()`); await sleep(350); };
const type = async (css, text) => { await run(`(() => { const e = document.querySelector(${JSON.stringify(css)}); e.focus(); const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set; set.call(e, ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(500); };
const there = () => until('document.querySelectorAll(".lines .w").length > 30', 15000);
const saved = (b) => run(`window.__TAURI_INTERNALS__.invoke("get_book", { id: ${JSON.stringify(b)} }).then((b) => ({ position: b.position, marks: b.marks }))`);
/** The line 30% down the page, where Read mode has the place. */
const line = () => run(`(() => { const p = document.querySelector('.page-r'), y = p.getBoundingClientRect().top + p.clientHeight * 0.3; const l = [...document.querySelectorAll('.ln, .lines .w')].find((e) => { const r = e.getBoundingClientRect(); return r.height && r.top <= y && r.bottom > y; }); return l?.textContent.trim().slice(0, 40) ?? ''; })()`);
const setLook = (k, v) => run(`(async () => { const u = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/shared/look.ts')); (await import(u)).setLook(${JSON.stringify(k)}, ${JSON.stringify(v)}); })()`);
/** Every clock on screen or in a tooltip, outside the book's own words. */
const clocks = () => run(`[...document.querySelectorAll('body *')].filter((e) => !e.closest('.lines, .hit span + span, .mk-q, script, style')).flatMap((e) => [...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data), e.title, e.getAttribute('aria-label')]).filter((s) => s && /\\d:\\d\\d/.test(s))`);

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1440, 900);
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 });
  const books = (await (await fetch(BASE + 'mock-books/_list')).json()).filter((b) => b.textOnly);
  const A = books.find((b) => b.id === process.argv[3]) ?? books[0];
  if (!A) throw new Error('no book without audio in FONEMA_BOOKS');
  const url = `${BASE}?open=${encodeURIComponent(A.id)}`;
  await send('Page.navigate', { url: `${url}&fresh` });
  ok('the text opens', await there()); await sleep(800);
  ok('in Read mode, with nothing to play', await run('document.querySelector(".s-reader").dataset.screen === "read" && !document.querySelector(".s-player, .s-key.go, .bar .s-nav + .s-nav")'));
  ok('no times on the page', !(await clocks()).length, await clocks());
  await shot('1-open');

  // a page further on: the place goes along
  await run('document.querySelector(".page-r").scrollBy(0, 4000)'); await sleep(1300);
  const s1 = await saved(A.id), l1 = await line();
  ok('scrolling saves the place', s1.position > 0, s1.position);

  // find, and go there
  await type('.s-find-book input', 'said'); await shot('2-find');
  ok('the search finds, and says where', (await run('document.querySelectorAll(".hit").length')) > 0 && !(await clocks()).length, await clocks());
  await press('.hit', 3); await sleep(1300);
  ok('a hit moves the place', Math.abs((await saved(A.id)).position - s1.position) > 1);

  // marks
  const row = await run(`(() => { const by = {}; for (const e of document.querySelectorAll('.lines .w[data-i]')) { const r = e.getBoundingClientRect(); if (r.top > 220 && r.bottom < innerHeight - 260) (by[Math.round(r.top / 8)] ??= []).push({ x: r.left, r: r.right, y: r.top + r.height / 2 }); } return Object.values(by).filter((l) => l.length >= 4)[1]; })()`);
  await mouse('mousePressed', row[0].x + 1, row[0].y); for (let k = 1; k <= 6; k++) await mouse('mouseMoved', row[0].x + ((row[3].r - 1 - row[0].x) * k) / 6, row[0].y); await mouse('mouseReleased', row[3].r - 1, row[0].y);
  await sleep(300); await shot('3-bar');
  await press('.mk-acts .btn'); await type('.mk-bar textarea', 'A note to myself'); await sleep(700);
  const m = (await saved(A.id)).marks.find((x) => x.note === 'A note to myself');
  ok('a highlight with a note is saved', m?.kind === 'highlight', m);
  ok('its bar has no Play', !(await run('!!document.querySelector(".mk-acts use[href$=\\"i-play\\"]")')));
  await shot('4-note');
  await run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))'); await press('.ch-title, .ch-label, .page-r');
  await press('.bar-tools [aria-expanded]:has(use[href$="bookmark"])'); await sleep(300);
  ok('the Marks panel says a page', /p\. \w+|%/.test(await run('document.querySelector(".mk-m").textContent')) && !(await clocks()).length, await clocks());
  await shot('5-marks');
  await run('[...document.querySelectorAll(".mk-panel .mk-head .btn-icon")].at(-1).click()'); await sleep(900);

  // the menu
  const w = await run(`(() => { const e = [...document.querySelectorAll('.lines .w')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 300 && r.height; }); const r = e.getBoundingClientRect(); return [r.x + 3, r.y + 5]; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: w[0], y: w[1], button: 'right', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: w[0], y: w[1], button: 'right', clickCount: 1 }); await sleep(300);
  ok('the menu offers nothing of audio', !(await run('!!document.querySelector(".menu use[href$=\\"i-play\\"], .menu use[href$=\\"i-clock\\"], .menu use[href$=\\"i-upload\\"]")')));
  await shot('6-menu');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }); await sleep(300);

  // away and back (the note pushed the lines down without moving the place, so a small scroll takes it anew)
  await run('document.querySelector(".page-r").scrollBy(0, 200)'); await sleep(1300);
  const s2 = await saved(A.id), l2 = await line();
  await press('.s-top .s-nav button'); await until('!!document.querySelector(".s-list")'); await sleep(400);
  await run(`[...document.querySelectorAll('.s-bk')].find((e) => e.querySelector('b').textContent === ${JSON.stringify(A.title)}).click()`); await there(); await sleep(1300);
  ok('it opens again at the same line', (await line()) === l2 && Math.abs((await saved(A.id)).position - s2.position) < 0.05, { was: l2, is: await line(), at: s2.position, now: (await saved(A.id)).position });
  // read last, it stands first in the library now
  await press('.s-top .s-nav button'); await until('!!document.querySelector(".s-hero")'); await sleep(400);
  ok('no times in the library for it', !/\d:\d\d/.test(await run('document.querySelector(".s-hero").textContent + document.querySelector(".s-lib-app .player .who").textContent')));
  await shot('7-library');
  await press('.s-resume'); await there(); await sleep(1300);
  ok('Resume goes there too', (await line()) === l2, { was: l2, is: await line() });

  // every layout and size
  for (const [w, h] of [[960, 1032], [1280, 800], [1920, 1080]]) { await size(w, h); await sleep(400); await shot(`8-${w}`); }
  await size(1440, 900); await sleep(500);
  for (const l of ['book', 'page', 'word']) { await setLook('layout', l); await sleep(1500); ok(`${l} shows the text`, await run('document.querySelectorAll(".lines .w").length > 30')); await press('.bar-tools .look-wrap > .btn[aria-expanded]'); await shot(`9-${l}`); await press('.look-head .btn'); }
  await setLook('layout', 'lines'); await sleep(600);
  await press('.read-foot .pl-mid .btn'); await sleep(900); await shot('10-bed'); await press('.read-foot .pl-mid .btn'); await sleep(600);

  // the end
  const last = '.chapters > li:last-child > .chap';
  await press(last); await sleep(600);
  while (await run('!!document.querySelector(".part-nav:has(use[href$=\\"i-chevron-down\\"])")')) { await press('.part-nav:has(use[href$="i-chevron-down"])'); await sleep(500); }
  for (let i = 0; i < 12; i++) { await run('document.querySelector(".page-r").scrollTo(0, 1e9)'); await sleep(150); }
  await sleep(900);
  ok('the bottom of the book is 100%', Math.abs((await saved(A.id)).position - A.duration) < 0.01, { at: (await saved(A.id)).position, of: A.duration });
  await shot('11-end');

  // the phone
  await size(390, 844); await send('Page.navigate', { url: `${url}&phone&fresh` }); await there(); await sleep(1000);
  ok('the phone shows it, without a word about audio', !(await run('!!document.querySelector(".toast, .s-player")')) && !(await clocks()).length, await clocks());
  await shot('12-phone');

  // adding one
  await size(1440, 900);
  await send('Page.navigate', { url: `${BASE}?fresh` }); await until('!!document.querySelector(".s-add")'); await sleep(600);
  await shot('13-library');
  await press('.s-add'); await press('.dlg .segmented button, .dlg [role="radiogroup"] button', 1).catch(() => {}); await shot('14-add');
  await press('.dlg button.drop', 0); await sleep(500);
  ok('a book file alone can be added', await run('!!document.querySelector(".dlg .found.alone") && !document.querySelector(".dlg .dialog-foot .btn-primary").disabled'));
  ok('and nothing is asked about transcribing', !(await run('!!document.querySelector("#lang")')));
  await shot('15-add-book');
  for (const [w, h] of [[960, 1032], [1280, 800]]) { await size(w, h); await shot(`15-add-book-${w}`); }
  await press('.dlg .dialog-foot .btn-primary'); await sleep(400);
  ok('it is sent to be added', (await run('window.mockAdded')) === 'C:\\mock\\Dom Casmurro.epub' && !(await run('!!document.querySelector(".dlg")')), await run('window.mockAdded'));
  await size(1440, 900);
  await send('Page.navigate', { url: `${BASE}?fresh&text=${encodeURIComponent('This PDF has no text to read (it may be scanned pages).')}` }); await until('!!document.querySelector(".s-add")'); await sleep(600);
  await press('.s-add'); await press('.dlg button.drop', 0); await sleep(500);
  ok('a file without text says so', await run('!!document.querySelector(".dlg .alert") && document.querySelector(".dlg .dialog-foot .btn-primary").disabled'));
  await shot('16-add-bad');
  await send('Page.navigate', { url: `${BASE}?fresh&empty&intro&setup=nogpu` }); await until('!!document.querySelector(".in-go")'); await sleep(600);
  await press('.in-go .btn'); await sleep(400); await shot('17-no-card');
  await press('.in-form button.drop'); await sleep(500); await shot('18-no-card-book');
  await press('.in-go .btn-primary'); await sleep(500);
  ok('a PC without a card can add one in the intro', (await run('window.mockAdded')) === 'C:\\mock\\Dom Casmurro.epub');
  ok('no errors on the page', !errors.length, errors);
} catch (e) { failed++; console.error(e); await shot('failed').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all ok', out);
process.exit(failed ? 1 : 0);
