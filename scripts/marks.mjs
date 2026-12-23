// Marks in mock mode (docs/mock.md): real mouse and keys over DevTools in a headless Edge (muted), on the first ready book.
// Makes, changes and removes highlights, notes and bookmarks, and checks what the page shows and what was saved.
// node scripts/marks.mjs [folder for screenshots]   (needs `npm run mock` running)
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-marks-'));
mkdirSync(out, { recursive: true });
const BASE = 'http://localhost:1430/';
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9300 + Math.floor(Math.random() * 600);
const edge = spawn(EDGE, ['--headless=new', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'fonema-marks-p-'))}`, 'about:blank'], { stdio: 'ignore' });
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
  // headless Edge stops giving animation frames at random; a screencast keeps them coming (as in scripts/keys.mjs)
  if (d.method === 'Page.screencastFrame') send('Page.screencastFrameAck', { sessionId: d.params.sessionId });
  if (d.method === 'Runtime.exceptionThrown') {
    const e = d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text;
    // shared/setup.tsx listens before mock.ts stands in for Tauri: only in mock mode
    if (!e.includes('transformCallback')) errors.push(e);
  }
});
const send = (method, params = {}) => new Promise((r, no) => { const n = ++id, late = setTimeout(() => no(new Error(`${method} gave no answer in 10 s`)), 10000); pending.set(n, (d) => { clearTimeout(late); r(d); }); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const until = async (js, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await run(js)) return true; return false; };
const mouse = (type, x, y, more = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more });
const click = async (x, y) => { await mouse('mouseMoved', x, y, { button: 'none', buttons: 0 }); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(150); };
const VK = { h: 72, Escape: 27, Enter: 13, Tab: 9, 2: 50, 3: 51 };
const key = async (k) => { const p = { key: k, code: /^[a-z]$/.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k, windowsVirtualKeyCode: VK[k] }; await send('Input.dispatchKeyEvent', { type: k.length === 1 || k === 'Enter' ? 'keyDown' : 'rawKeyDown', ...p, text: k === 'Enter' ? '\r' : k.length === 1 ? k : undefined }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p }); await sleep(120); };
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
// Counts what the page draws. A page that stopped drawing fails every check about movement, whatever Fonema does.
const cast = async () => { await send('Page.stopScreencast'); await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 }); };
const stalls = [];
const drawing = async (where) => {
  for (let i = 0; i < 20; i++) {
    const n = await run('window.__frames'); await sleep(150);
    if ((await run('window.__frames')) > n) return;
    stalls.push(where); await cast();
  }
  throw new Error(`headless Edge stopped drawing (${where}); run it again`);
};
const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
const rect = (css) => run(`(() => { const e = ${css}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
const word = (i) => rect(`document.querySelector('.w[data-i="${i}"]')`);
const drag = async (a, b, more = {}) => {
  const p = await word(a), r = await word(b);
  await mouse('mousePressed', p.x + 2, p.y + p.h / 2, more);
  await mouse('mouseMoved', (p.x + r.x) / 2, (p.y + r.y) / 2, more);
  await mouse('mouseMoved', r.x + r.w - 2, r.y + r.h / 2, more);
  await mouse('mouseReleased', r.x + r.w - 2, r.y + r.h / 2, more);
  await sleep(200);
};
const marks = () => run('window.__TAURI_INTERNALS__.invoke("get_book", { id: window.bookId }).then((b) => b.marks)');
const time = () => run('document.querySelector("audio").currentTime');
const press = (css) => run(`document.querySelector(${JSON.stringify(css)}).click()`).then(() => sleep(200));
const button = (text) => run(`[...document.querySelectorAll('.mk-bar button, .toast button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`).then(() => sleep(250));

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1920, 1080);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__frames = 0; (function f() { window.__frames++; requestAnimationFrame(f); })();' });
  await cast();
  const books = await (await fetch(BASE + 'mock-books/_list')).json();
  const book = books.filter((b) => b.status === 'ready').sort((a, b) => a.duration - b.duration)[0];
  const load = async (query = '') => {
    await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(book.id)}&fresh${query}` });
    await until('document.querySelectorAll(".lines .w").length > 50 && document.querySelector("audio").readyState > 0 && !!document.querySelector(".ln.cur")', 15000);
    await run(`window.bookId = ${JSON.stringify(book.id)}; 1`);
    await sleep(400);
  };
  await load();
  // the words on screen, away from the edges
  const seen = await run('[...document.querySelectorAll(".lines .w")].filter((e) => { const r = e.getBoundingClientRect(); return r.top > 300 && r.bottom < 800; }).map((e) => +e.dataset.i)');
  const lineOf = (i) => run(`+document.querySelector('.w[data-i="${i}"]').closest('.ln').dataset.l`);
  const a = seen[3], b = seen[Math.min(seen.length - 1, 16)];
  const had = (await marks()).length;

  const before = await time();
  await drag(a, b);
  ok('selecting words opens the bar, without moving the audio', (await run('document.querySelector(".mk-bar")?.getAttribute("aria-label")')) === 'Mark these words' && (await time()) === before);
  const bar = await rect('document.querySelector(".mk-bar")'), top = await word(a), bottom = await word(b);
  ok('the bar covers no selected line', bar.y + bar.h <= top.y || bar.y >= bottom.y + bottom.h, [bar, top, bottom]);
  await shot('1-selection');
  await key('2');
  let ms = await marks();
  const m = ms.find((x) => x.kind === 'highlight');
  ok('key 2 highlights them with the second label', ms.length === had + 1 && m?.label === 'l2', ms);
  ok('the page shows it over exactly those words', JSON.stringify(await run('[...document.querySelectorAll(".mk-h .w")].map((e) => +e.dataset.i)')) === JSON.stringify(Array.from({ length: b - a + 1 }, (_, k) => a + k)));
  ok('one pencil, at its end', (await run('document.querySelectorAll(".mk-pen").length')) === 1);
  ok('the bar and the selection are gone', await run('!document.querySelector(".mk-bar") && getSelection().isCollapsed'));

  const w = await word(a + 1);
  await mouse('mouseMoved', w.x + 4, w.y + 8, { button: 'none', buttons: 0 }); await sleep(300);
  ok('the pencil shows from any line of the highlight', (await run('getComputedStyle(document.querySelector(".mk-pen")).opacity')) === '1');
  await click(w.x + 4, w.y + 8);
  ok('a click on a highlighted word plays from it', Math.abs((await time()) - (await run(`(await_ => await_)(window.__TAURI_INTERNALS__.invoke("get_words", { id: window.bookId, from: ${a + 1} }).then((x) => x[0][1]))`))) < 0.3);
  await sleep(300);
  let pen = await rect('document.querySelector(".mk-pen")');
  await click(pen.x + 12, pen.y + 12);
  ok('the pencil opens it to change, with its outline', await run('document.querySelector(".mk-bar")?.getAttribute("aria-label") === "Change this mark" && !!document.querySelector(".mk-h.is-open")'));
  await run('document.querySelector(".mk-bar textarea").focus()');
  await send('Input.insertText', { text: 'Who says this, and when?' });
  await key('Escape');
  await sleep(200);
  ok('Esc closes the bar and keeps the note just typed', (await run('!document.querySelector(".mk-bar")')) && (await marks()).find((x) => x.id === m.id).note === 'Who says this, and when?');
  const note = await rect('document.querySelector(".mk-note")'), col = await rect('document.querySelector(".lines")');
  ok('at 1920 the note stands in the margin, whole and unclipped', note.x >= col.x + col.w && note.x + note.w < 1920 && (await run(`document.elementFromPoint(${note.x + note.w / 2}, ${note.y + 6})?.className`)) === 'mk-note', [note, col]);
  await shot('2-note-margin');

  await click(note.x + 20, note.y + 6);
  ok('a click on the note opens it, ready to type', await run('document.activeElement?.tagName === "TEXTAREA"'));
  await press('.mk-bar .mk-dot:nth-child(4)');
  ok('another label recolors it and keeps the note', await run('window.__TAURI_INTERNALS__.invoke("get_book", { id: window.bookId }).then((b) => b.marks.some((x) => x.label === "l4" && x.note.startsWith("Who")))'));
  await button('Remove');
  ok('Remove takes it off, with Undo', (await marks()).length === had && (await run('document.querySelector(".toast-title")?.textContent')) === 'Highlight removed');
  await button('Undo');
  ok('Undo brings it back as it was', (await marks()).some((x) => x.id === m.id && x.label === 'l4' && x.note));

  await key('h');
  const sentence = (await marks()).find((x) => x.kind === 'highlight' && x.id !== m.id);
  ok('H highlights the sentence being heard with the last label', sentence?.label === 'l4', await marks());
  ok('a highlight it covers gives way and leaves its note', !(await marks()).some((x) => x.id === m.id) ? sentence?.note.startsWith('Who') : true);
  await button('Undo');
  ok('Undo of that brings the covered one back', (await marks()).some((x) => x.id === m.id) && !(await marks()).some((x) => x.id === sentence?.id));

  const mk = await rect('document.querySelector(".mk-key")');
  await click(mk.x + 24, mk.y + 24);
  ms = await marks();
  const fold = ms.find((x) => x.kind === 'bookmark');
  ok('a tap on MARK bookmarks the line and folds its corner', !!fold && (await run('document.querySelectorAll(".mk-fold").length')) === 1);
  const corner = await rect('document.querySelector(".mk-fold")');
  ok('the corner is not clipped and can be clicked', (await run(`document.elementFromPoint(${corner.x + 10}, ${corner.y + 14})?.className`)) === 'mk-fold', corner);
  await click(mk.x + 24, mk.y + 24);
  ok('a second tap makes no second bookmark', (await marks()).filter((x) => x.kind === 'bookmark').length === 1);
  await mouse('mouseMoved', mk.x + 24, mk.y + 24, { button: 'none', buttons: 0 }); await mouse('mousePressed', mk.x + 24, mk.y + 24); await sleep(200); const holding = await run('[document.querySelector(".mk-key").className, document.elementFromPoint(' + (mk.x + 24) + ',' + (mk.y + 24) + ').outerHTML.slice(0, 80)]'); await sleep(450); await mouse('mouseReleased', mk.x + 24, mk.y + 24); await sleep(200);
  ok('holding MARK highlights the sentence, and is no tap', (await marks()).filter((x) => x.kind === 'bookmark').length === 1 && (await run('document.querySelector(".toast-title")?.textContent')).startsWith('Highlighted'), await run('[document.querySelector(".toast-title")?.textContent, document.querySelector(".mk-key").className]').then((x) => [x, holding]));
  ok('a tick for every mark', (await run('document.querySelectorAll(".mk-ticks i").length')) === (await marks()).length);
  await shot('3-all');

  // following waits while the bar is open, and goes on after
  await drawing('after 3-all');
  const far = seen[seen.length - 1];
  await run('document.querySelector("audio").play()'); await sleep(300);
  await drag(far - 2, far);
  const y0 = (await word(far)).y; await sleep(3500); await drawing('bar open');
  ok('the text stands still under the bar while the audio plays', Math.abs((await word(far)).y - y0) < 1 && (await run('!document.querySelector("audio").paused && !!document.querySelector(".mk-bar")')), [y0, await word(far), await run('[document.querySelector("audio").paused, !!document.querySelector(".mk-bar")]')]);
  await key('Escape'); await drawing('bar closed'); await sleep(2500);
  ok('and follows again once it closes', Math.abs((await word(far)).y - y0) > 1);
  await run('document.querySelector("audio").pause()');

  // looks
  for (const [name, w0, h0, js] of [['1280', 1280, 800, ''], ['1440', 1440, 900, ''], ['960', 960, 1032, '']]) {
    await size(w0, h0); await drawing(name);
    const moved = await until('!document.querySelector(".has-margin")', 3000), n = await rect('document.querySelector(".mk-note")');
    ok(`${name}: the note sits between the lines, inside the page`, moved && n && n.x + n.w <= w0, n);
    await shot(`4-${name}${js}`);
  }
  await size(1440, 900);
  for (const [attr, v] of [['page', 'sepia'], ['mk', 'line'], ['layout', 'book']]) {
    await run(`(() => { const d = document.documentElement.dataset; d.${attr} = '${v}'; if ('${attr}' === 'page') d.theme = 'light'; })()`); await sleep(300);
    await shot(`5-${attr}-${v}`);
  }
  await run('document.documentElement.dataset.layout = "lines"');
  // Read mode
  await run('[...document.querySelectorAll(".s-nav button")].find((x) => x.textContent === "Read").click()'); await sleep(600);
  ok('Read mode keeps the marks', (await run('document.querySelectorAll(".mk-h").length')) > 0);
  await shot('6-read');
  ok('no script errors', !errors.length, errors);
  if (stalls.length) console.log(`note: the browser stopped drawing and was woken: ${stalls.join(', ')}`);
} catch (e) { failed++; console.log('FAIL', e.message); await shot('error').catch(() => {}); } finally { ws.close(); edge.kill(); }
console.log(failed ? `${failed} failed` : 'all ok', '· screenshots in', out);
process.exit(failed ? 1 : 0);
