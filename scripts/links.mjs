// Linked passages in mock mode (docs/mock.md): a real mouse over DevTools in a headless Edge (muted), on two books with text.
// Links words of one book to words of the other and goes there and back, links inside one book, unlinks, undoes; and looks at the
// margin, the Marks panel and every layout. Screenshots of each.
// node scripts/links.mjs [folder for screenshots] [book id] [book id]   (needs `npm run mock` running; FONEMA_URL for another port)
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-links-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const PT = process.env.FONEMA_LANG === 'pt-BR';
const { port } = openEdge('links', AWAKE);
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
const drawnIn = () => until('document.querySelectorAll(".lines .w").length > 30 && document.querySelector("audio").readyState > 0 && !!document.querySelector(".ln.cur")', 15000);
const marksOf = (book) => run(`window.__TAURI_INTERNALS__.invoke("get_book", { id: ${JSON.stringify(book)} }).then((b) => b.marks)`);
const time = () => run('document.querySelector("audio").currentTime');
/** Selects words of the n-th full row on screen, away from marks and bars, with the mouse; returns their text. */
const select = async (n) => {
  const row = await run(`(() => { const by = {}; for (const e of document.querySelectorAll('.lines .w[data-i]')) { const r = e.getBoundingClientRect(); if (r.top > 180 && r.bottom < innerHeight - 260 && !e.closest('.mk-h')) (by[Math.round(r.top / 8)] ??= []).push({ x: r.left, r: r.right, y: r.top + r.height / 2, w: e.textContent }); } return Object.values(by).filter((l) => l.length >= 4)[${n}]; })()`);
  const [a, b] = [row[0], row[3]];
  await mouse('mousePressed', a.x + 1, a.y); for (let k = 1; k <= 6; k++) await mouse('mouseMoved', a.x + ((b.r - 1 - a.x) * k) / 6, a.y); await mouse('mouseReleased', b.r - 1, a.y);
  await sleep(300);
  return row.slice(0, 4).map((w) => w.w.trim()).join(' ');
};
const bar = () => run('!!document.querySelector(".link-bar")');
const LINK = '.mk-links > .btn:last-child';

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1920, 1080);
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 });
  const books = (await (await fetch(BASE + 'mock-books/_list')).json()).filter((b) => b.status === 'ready');
  const A = books.find((b) => b.id === process.argv[3]) ?? books[0], B = books.find((b) => b.id === process.argv[4]) ?? books.find((b) => books.filter((x) => x.title === b.title).length === 1 && b.id !== A.id);
  await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(A.id)}&fresh` });
  await drawnIn(); await sleep(600);
  const had = (await marksOf(A.id)).length, wasA = await time();

  const a = await select(1);
  await shot('1-bar');
  await press(LINK);
  ok('the passage is in hand', await bar());
  ok('and highlighted', (await marksOf(A.id)).length === had + 1);
  await shot('2-in-hand');

  // through the library to the other book
  await press('.s-top .s-nav button'); await until('!!document.querySelector(".s-list")');
  ok('it is still in hand in the library', await bar());
  await shot('3-library');
  await run(`[...document.querySelectorAll('.s-bk')].find((e) => e.querySelector('b').textContent === ${JSON.stringify(B.title)}).click()`);
  await drawnIn(); await sleep(600);
  const wasB = await time();
  const b = await select(1);
  ok('the bar offers to link here', await run(`document.querySelector('${LINK}').matches('.btn-primary')`));
  await shot('4-here');
  await press(LINK); await sleep(300);
  ok('linking ends it', !(await bar()));
  const [ma, mb] = [(await marksOf(A.id)).find((m) => m.text === a), (await marksOf(B.id)).find((m) => m.text === b)];
  ok('the link is saved once, on the second mark', ma && mb && JSON.stringify(mb.links) === JSON.stringify([`${A.id}/${ma.id}`]) && !ma.links, { ma, mb });
  ok('the other book is named beside it', (await run(`document.querySelector('.mk-note[data-m="${mb.id}"] .mk-to').textContent`)) === A.title);
  await shot('5-linked');

  // there and back
  await sleep(200); await press(`.mk-note[data-m="${mb.id}"]`);
  ok('the bar lists the passage', (await run('document.querySelector(".mk-to-go b").textContent')).includes(a));
  await shot('6-list');
  await press('.mk-to-go'); await drawnIn(); await sleep(600);
  ok('a click opens the other book there', (await run('document.querySelector(".s-top .s-nav .on").textContent')) === A.title && Math.abs((await time()) - ma.t0) < 1, { t: await time(), at: ma.t0, wasA });
  ok('where the link shows too', (await run(`document.querySelector('.mk-note[data-m="${ma.id}"] .mk-to').textContent`)) === B.title);
  await press('[aria-haspopup] ~ x, .s-top .bar-tools [aria-expanded]:has(use[href$="bookmark"])');
  ok('the Marks panel lists it', (await run('document.querySelector(".mk-l span").textContent')).includes(b));
  await shot('7-panel');
  await size(1280, 800); await shot('8-panel-1280'); await size(960, 1032); await shot('9-panel-960'); await size(1920, 1080);
  await press('.mk-panel [aria-label] use[href$="i-x"]').catch(() => {}); await run('[...document.querySelectorAll(".mk-head .btn-icon")].at(-1).click()'); await sleep(300);

  for (const layout of ['book', 'page']) {
    await run(`(async () => { const u = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/shared/look.ts')); (await import(u)).setLook('layout', '${layout}'); })()`);
    await sleep(1200);
    ok(`the link shows in ${layout}`, await until(`!!document.querySelector('.mk-note[data-m="${ma.id}"] .mk-to')`, 4000));
    await shot(`10-${layout}`);
  }
  await run(`(async () => { const u = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/shared/look.ts')); (await import(u)).setLook('layout', 'lines'); })()`); await sleep(800);

  // inside one book: from the mark that is there to other words
  await press(`.mk-note[data-m="${ma.id}"]`); await press(LINK);
  await press(`.mk-note[data-m="${ma.id}"]`);
  ok('the mark in hand offers to stop', await run(`!document.querySelector('${LINK}').matches('.btn-primary') && !!document.querySelector('${LINK} use[href$="i-x"]')`));
  await press(LINK); ok('and stops', !(await bar()));
  await press(`.mk-note[data-m="${ma.id}"]`); await press(LINK);
  const c = await select(3); await press(LINK); await sleep(300);
  const mc = (await marksOf(A.id)).find((m) => m.text === c);
  ok('two passages of one book are linked', mc?.links?.[0] === `${A.id}/${ma.id}`, mc);
  await press(`.mk-note[data-m="${ma.id}"]`);
  ok('one mark can have several', (await run('document.querySelectorAll(".mk-to-go").length')) === 2);
  await shot('11-several');

  // taking one away, from the mark that doesn't hold it, and Undo
  const n = await run(`[...document.querySelectorAll('.mk-to-go b')].findIndex((e) => e.textContent.includes(${JSON.stringify(b)}))`);
  await press('.mk-links li > .btn', n); await sleep(300);
  ok('a link is removed from either side', !(await marksOf(B.id)).find((m) => m.id === mb.id).links?.length);
  await run('[...document.querySelectorAll(".toast-side .btn")].at(-1).click()'); await sleep(400);
  ok('Undo brings it back', (await marksOf(A.id)).find((m) => m.id === ma.id).links?.[0] === `${B.id}/${mb.id}`);
  ok('no errors on the page', !errors.length, errors);
  void wasB;
} catch (e) { failed++; console.error(e); await shot('failed').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all ok', out);
process.exit(failed ? 1 : 0);
