// Drawing on the page in mock mode (docs/mock.md): a real mouse over DevTools in a headless Edge (muted), on one book.
// Draws an underline, rings, margin ink and a few letters, then checks they stay with their words in every layout and size,
// and the eraser, Undo, the bar and what was saved.
// node scripts/ink.mjs [folder for screenshots] [book id]   (needs `npm run mock` running; FONEMA_URL for another port)
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-ink-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const { port } = openEdge('ink', AWAKE);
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
const key = async (k, code, vk, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers }); await sleep(200); };
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const size = async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(400); };
const word = (i) => run(`(() => { const r = document.querySelector('.w[data-i="${i}"]').getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; })()`);
const marks = () => run('window.__TAURI_INTERNALS__.invoke("get_book", { id: window.bookId }).then((b) => b.marks)');
const inks = async () => (await marks()).filter((m) => m.kind === 'ink');
const press = async (css) => { await run(`document.querySelector(${JSON.stringify(css)}).click()`); await sleep(250); };
/** Moves the pressed mouse through the points. */
const stroke = async (pts, wait = 0) => {
  await mouse('mousePressed', ...pts[0]);
  for (const p of pts.slice(1)) await mouse('mouseMoved', ...p);
  await mouse('mouseReleased', ...pts[pts.length - 1]);
  await sleep(80 + wait);
};
const line = (x0, y0, x1, y1, n = 16) => Array.from({ length: n + 1 }, (_, k) => [x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n + Math.sin(k) * 0.6]);
const ring = (x, y, w, h) => Array.from({ length: 37 }, (_, k) => [x + (w / 2) * Math.cos((k / 17) * Math.PI - 2), y + (h / 2) * Math.sin((k / 17) * Math.PI - 2)]);
/** Whether a drawing has ink under the middle of a word. */
const under = (m, i) => run(`(() => { const s = document.querySelector('.ink[data-m="${m}"]'), w = document.querySelector('.w[data-i="${i}"]'); if (!s || !w) return false; const o = s.getBoundingClientRect(), r = w.getBoundingClientRect(), p = s.querySelector('.hit'); for (let y = r.bottom - r.height * 0.2; y < r.bottom + r.height * 0.4; y += 1) if (p.isPointInStroke(new DOMPoint(r.left + r.width / 2 - o.left, y - o.top))) return true; return false; })()`);
/** Whether a drawing goes around the middle of a word: ink left, right, over and under it, and none on it. */
const around = (m, i) => run(`(() => { const s = document.querySelector('.ink[data-m="${m}"]'), w = document.querySelector('.w[data-i="${i}"]'); if (!s || !w) return false; const b = s.querySelector('path').getBoundingClientRect(), r = w.getBoundingClientRect(); return b.left < r.left + r.width / 2 && b.right > r.right - r.width / 2 && b.top < r.top + r.height / 2 && b.bottom > r.bottom - r.height / 2; })()`);
const box = (m) => run(`(() => { const s = document.querySelector('.ink[data-m="${m}"] path'); if (!s) return null; const r = s.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; })()`);

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1920, 1080);
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 });
  const books = await (await fetch(BASE + 'mock-books/_list')).json();
  const book = books.find((b) => b.id === process.argv[3]) ?? books.filter((b) => b.status === 'ready').sort((a, b) => a.duration - b.duration)[0];
  const load = async (query = '') => {
    await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(book.id)}&fresh${query}` });
    await until('document.querySelectorAll(".lines .w").length > 50 && document.querySelector("audio").readyState > 0 && !!document.querySelector(".ln.cur")', 15000);
    await run(`window.bookId = ${JSON.stringify(book.id)}; 1`);
    await sleep(600);
  };
  await load();
  const time = () => run('document.querySelector("audio").currentTime');
  const had = (await inks()).length;
  // rows of words on screen: the words from `at` that stand side by side
  const seen = await run('[...document.querySelectorAll(".lines .w")].map((e) => { const r = e.getBoundingClientRect(); return { i: +e.dataset.i, x: r.left, y: r.top, r: r.right, b: r.bottom }; }).filter((r) => r.y > 200 && r.b < 850)');
  const rows = []; for (const w of seen) { const l = rows[rows.length - 1]; if (l && Math.abs(l[0].y - w.y) < 8) l.push(w); else rows.push([w]); }
  const long = rows.filter((r) => r.length >= 7);

  await key('d', 'KeyD', 68);
  ok('D opens the drawing bar', await run('!!document.querySelector(".ink-bar") && document.querySelector(".page-r").dataset.ink === "pen"'));
  const before = await time();

  // an underline of a row, a ring around three words, a ring around one, a bar in the margin, letters right of the text
  const [U, R, O] = [long[0], long[1], long[2]];
  await stroke(line(U[0].x, U[0].b + 1, U.at(-1).r, U[0].b + 2, 30), 0);
  let ms = await inks();
  ok('a line is saved as a drawing on its words', ms.length === had + 1 && ms.at(-1).text.split(' ').length === U.length, ms.at(-1));
  const under1 = ms.find((m) => m.ink?.[0].startsWith('w'))?.id;
  ok('an underline lies under every one of them', (await Promise.all(U.map((w) => under(under1, w.i)))).every(Boolean));
  ok('drawing plays nothing and moves nothing', (await time()) === before);
  // far from each other or with another label: drawings of their own
  await stroke(ring((R[1].x + R[3].r) / 2, (R[1].y + R[1].b) / 2, R[3].r - R[1].x + 24, R[1].b - R[1].y + 14));
  await key('2', 'Digit2', 50);
  await stroke(ring((O[4].x + O[4].r) / 2, (O[4].y + O[4].b) / 2, O[4].r - O[4].x + 20, O[4].b - O[4].y + 14));
  const col = await run('(() => { const r = document.querySelector(".lines .txt").getBoundingClientRect(); return { l: r.left, r: r.right }; })()');
  await key('4', 'Digit4', 52);
  await stroke(line(col.l - 90, long[1][0].y, col.l - 92, long[1][0].y + 120));
  // "why?" by hand
  const wx = col.r + 24, wy = long[2][0].y - 6;
  const hand = [[[0, 4], [5, 20], [10, 8], [15, 20], [20, 4]], [[28, -8], [28, 20], [29, 10], [34, 6], [38, 10], [38, 20]], [[46, 6], [50, 18], [56, 6], [50, 26], [44, 30]], [[66, 0], [70, -6], [76, -4], [76, 2], [71, 8], [70, 13]], [[70, 19]]];
  for (const s of hand) await stroke(s.flatMap(([x, y], k) => (k ? line(wx + s[k - 1][0], wy + s[k - 1][1], wx + x, wy + y, 6).slice(1) : [[wx + x, wy + y]])));
  ms = await inks();
  ok('five drawings: the letters of a note are one', ms.length === had + 5, ms.map((m) => [m.text, m.ink.length]));
  const by = (f) => ms.find(f)?.id;
  const ring3 = by((m) => m.text.split(' ').length === 3), ring1 = by((m) => m.text.split(' ').length === 1 && m.ink[0][0] === 'b'), bar = by((m) => m.ink[0][0] === 'l'), why = by((m) => m.ink.length === 5);
  ok('each is found by what it is', !!(ring3 && ring1 && bar && why), ms);
  ok('the pen has the label picked with a key', ms.find((m) => m.id === why)?.label === 'l4' && ms.find((m) => m.id === under1)?.label !== 'l4');
  await shot('1-drawn');
  await key('z', 'KeyZ', 90, 2);
  ok('Ctrl Z takes the last line back', (await inks()).find((m) => m.id === why).ink.length === 4);
  await key('y', 'KeyY', 89, 2);
  ok('Ctrl Y brings it again', (await inks()).find((m) => m.id === why).ink.length === 5);

  // the eraser: through the ring around one word
  await key('e', 'KeyE', 69);
  const r1 = await box(ring1);
  await stroke(line(r1.x - 20, r1.y - 14, r1.x + r1.w / 2, r1.y + r1.h / 2));
  ok('the eraser takes the line it crosses, and only it', !(await inks()).some((m) => m.id === ring1) && (await inks()).length === had + 4);
  await shot('2-eraser');
  await key('z', 'KeyZ', 90, 2);
  ok('Undo brings it back', (await inks()).some((m) => m.id === ring1));
  await key('Escape', 'Escape', 27);
  ok('Esc closes only the bar', await run('!document.querySelector(".ink-bar") && !document.querySelector(".page-r").dataset.ink'));

  // a click on a line opens it; a word inside a ring still plays
  const rb = await box(ring3);
  await stroke([[rb.x + rb.w / 2, rb.y + 1]], 200);
  const spot = await run(`(() => { const s = document.querySelector('.ink[data-m="${ring3}"]'), o = s.getBoundingClientRect(), p = s.querySelector('.hit'), q = p.getPointAtLength(p.getTotalLength() * 0.2); return [q.x + o.left, q.y + o.top]; })()`);
  await key('Escape', 'Escape', 27);
  await stroke([spot], 300);
  ok('a click on a line opens it to change', await run(`document.querySelector(".mk-bar")?.getAttribute("aria-label") === "Change this mark" && document.querySelector('.ink[data-m="${ring3}"]').classList.contains("is-open")`));
  await shot('3-open');
  await key('Escape', 'Escape', 27);
  const w2 = await word(R[2].i);
  await stroke([[w2.x + w2.w / 2, w2.y + w2.h / 2]], 400);
  ok('a click on a word inside a ring plays from it', !(await run('!!document.querySelector(".mk-bar")')) && (await time()) !== before);

  // the ink goes with its words
  const check = async (where, pic) => {
    await run(`document.querySelector('.w[data-i="${U[0].i}"]').scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await sleep(700);
    const u = []; for (const w of U) u.push(await under(under1, w.i));
    ok(`${where}: the underline lies under its words`, u.every(Boolean), u);
    const a = []; for (const w of R.slice(1, 4)) a.push(await around(ring3, w.i));
    ok(`${where}: the ring holds its words`, a.every(Boolean) && (await around(ring1, O[4].i)), a);
    const pg = await run('(() => { const p = document.querySelector(".page-r"), r = p.getBoundingClientRect(); return { l: r.left, r: r.left + p.clientWidth, over: p.scrollWidth - p.clientWidth }; })()');
    const bs = [await box(bar), await box(why)];
    ok(`${where}: margin ink is on the page, by its rows`, bs.every((b) => b && b.x >= pg.l && b.r <= pg.r) && Math.abs(bs[1].y - (await word(O[0].i)).y) < 3 * (await word(O[0].i)).h, [pg, bs]);
    ok(`${where}: the page is no wider for it`, pg.over <= 0, pg);
    if (pic) await shot(pic);
  };
  await check('Lines');
  // the page's own copy of the module: Vite gives an edited file another address
  const set = async (patch) => { await run(`(async () => { const { patchLook } = await import(performance.getEntriesByType('resource').map((r) => r.name).findLast((n) => n.includes('/src/shared/look.ts'))); patchLook(${JSON.stringify(patch)}); })()`); await sleep(900); };
  await set({ size: 32 }); await check('bigger text', '4-size-32');
  await set({ size: 20, font: 'mono' }); await check('another font');
  await set({ font: 'sans', layout: 'book' }); await check('Paragraphs', '5-paragraphs');
  await size(1280, 800); await check('Paragraphs, smaller window');
  await size(960, 1032); await check('Paragraphs, narrow window', '6-paragraphs-960');
  await set({ layout: 'lines' }); await check('Lines, narrow window', '7-lines-960');
  await size(1920, 1080);
  await set({ bed: true, bedSize: 72 }); await check('Read from bed', '8-bed');
  await set({ bed: false, layout: 'page' }); await sleep(1500);
  if (await run('!!document.querySelector(".lines.bk")')) await check('Book page', '9-book-page');
  await set({ layout: 'lines', page: 'sepia' }); await check('back to Lines', '10-sepia');

  // the panel lists drawings, and hiding them keeps them
  await press('[aria-label="Marks"]');
  await run('[...document.querySelectorAll(".mk-panel .segmented button")].find((b) => b.textContent === "Drawings").click()'); await sleep(200);
  ok('the Marks panel shows the drawings', (await run('document.querySelectorAll(".mk-row").length')) === had + 5);
  await shot('11-panel');
  await set({ mkInk: false });
  ok('the switch hides them', await run('getComputedStyle(document.querySelector(".ink")).display === "none"'));
  await set({ mkInk: true });
  ok('and shows them again in their place', await under(under1, U[2].i));
  await set({ layout: 'word' });
  ok('One word has nothing to draw on', await run('document.querySelector(\'[aria-label="Draw on the page"]\').disabled'));
  ok('no errors on the page', !errors.length, errors);
} catch (e) { failed++; console.error(e); await shot('failed').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all ok', out);
process.exit(failed ? 1 : 0);
