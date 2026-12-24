// Footnotes in mock mode (docs/mock.md): real mouse and keys over DevTools in a headless Edge (muted), on a book whose EPUB
// has notes. Opens them in every layout and in Read mode, and checks the audio, the focus and what closes them.
// node scripts/notes.mjs [folder for screenshots] [book id] [lines|big|page|word|read]   (needs `npm run mock` running; the parts can
// run side by side)
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-notes-'));
mkdirSync(out, { recursive: true });
const [, , , id0 = '', part = ''] = process.argv;
const BASE = 'http://localhost:1430/';
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9300 + Math.floor(Math.random() * 600);
const edge = spawn(EDGE, ['--headless=new', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'fonema-notes-p-'))}`, 'about:blank'], { stdio: 'ignore' });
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
const VK = { ' ': 32, Escape: 27, Enter: 13, Tab: 9, ArrowDown: 40 };
const key = async (k) => { const p = { key: k, code: /^[a-z]$/.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k, windowsVirtualKeyCode: VK[k] }; await send('Input.dispatchKeyEvent', { type: k.length === 1 || k === 'Enter' ? 'keyDown' : 'rawKeyDown', ...p, text: k === 'Enter' ? '\r' : k.length === 1 ? k : undefined }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p }); await sleep(120); };
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
// Counts what the page draws. A page that stopped drawing fails every check about movement, whatever Fonema does.
const cast = async () => { await send('Page.stopScreencast'); await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 }); };
const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
const rect = (css) => run(`(() => { const e = ${css}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);

const audio = () => run('(() => { const a = document.querySelector("audio"); return { t: a.currentTime, on: !a.paused }; })()');
const pop = () => run(`(() => { const p = document.querySelector('.fn-pop'); if (!p || p.style.visibility === 'hidden') return null; const r = p.getBoundingClientRect(), b = p.querySelector('.fn-body'); return { head: p.querySelector('.fn-head').textContent.trim(), text: b.textContent, x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, foot: document.querySelector('.player').getBoundingClientRect().top, top: document.querySelector('.reader-cell').getBoundingClientRect().top, wide: b.scrollWidth > b.clientWidth + 1 }; })()`);
// the first note waits for the book's pages to be read
const OPEN = `!!document.querySelector('.fn-pop') && document.querySelector('.fn-pop').style.visibility !== 'hidden'`;
const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1440, 900);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__frames = 0; (function f() { window.__frames++; requestAnimationFrame(f); })();' });
  await cast();
  const books = await (await fetch(BASE + 'mock-books/_list')).json();
  let book, known;
  for (const b of books) {
    if (id0 && b.id !== id0) continue;
    known = await (await fetch(`${BASE}mock-books/${encodeURIComponent(b.id)}/words.guessed.json`)).json().catch(() => null);
    if (known?.notes?.length > 3) { book = b; break; }
  }
  if (!book) throw new Error('no book with notes: point FONEMA_BOOKS at one (docs/mock.md)');
  const raw = await (await fetch(`${BASE}mock-books/${encodeURIComponent(book.id)}/words.json`)).json(), words = raw.words ?? raw;
  // a stretch with numbers close together
  const N = known.notes.filter((n) => n[0] > 300), near = N.findIndex((n, i) => N[i + 2] && N[i + 2][0] - n[0] < 120);
  const [n1, n2] = N.slice(Math.max(0, near));
  const load = async (look, mode = 'listen') => {
    await send('Page.navigate', { url: BASE + '?screen=help' }); await until('!!document.querySelector(".app")');
    await run(`localStorage.setItem('fonema-mock-look', ${JSON.stringify(JSON.stringify(look))}); 1`);
    await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(book.id)}` });
    if (!(await until('document.querySelectorAll(".lines .w").length > 50 && document.querySelector("audio").readyState > 0', 20000))) throw new Error('the book did not open');
    await run(`document.querySelector('audio').currentTime = ${words[n1[0]][1] + 0.05}; 1`);
    if (!(await until(`!!document.querySelector('.w[data-i="${n1[0]}"]')`))) throw new Error('the page did not follow the audio');
    if (mode === 'read') await run(`[...document.querySelectorAll('.s-nav button, .nav button, button')].find((b) => b.textContent.trim() === 'Read').click(); 1`);
    await sleep(900);
  };
  const num = (n) => rect(`document.querySelector('.lines [data-n="${n[1]}"]')`);
  const play = (on) => run(`(() => { const a = document.querySelector('audio'); ${on ? 'return a.play().then(() => 1)' : 'a.pause(); return 1'}; })()`).then(() => sleep(250));
  const seekTo = (n) => run(`document.querySelector('audio').currentTime = ${words[n[0]][1] + 0.05}; 1`).then(() => sleep(500));

  /** The same run for every layout that has running text. */
  const text = async (name, look, mode = 'listen') => {
    const listen = mode === 'listen';
    await load(look, mode);
    ok(`${name}: the number has the note's name`, (await run(`document.querySelector('.lines [data-n="${n1[1]}"]').getAttribute('aria-label')`)) === `Note ${n1[2]}`);
    ok(`${name}: the number is no word`, await run("![...document.querySelectorAll('.lines [data-n]')].some((e) => e.closest('.w') || e.querySelector('.w'))"));
    ok(`${name}: a number never starts a line without its word`, (await run(`[...document.querySelectorAll('.lines .fn')].filter((e) => { const a = e.getBoundingClientRect(), p = e.previousElementSibling.getClientRects(), b = p[p.length - 1]; return b && a.height && (a.left < b.right - 4 || a.top > b.bottom); }).length`)) === 0);
    if (listen) await play(true);
    const before = await audio();
    await click(...mid(await num(n1)));
    await until(OPEN); await sleep(250);
    let p = await pop(), r = await num(n1);
    ok(`${name}: a click opens the note`, p?.head === `Note ${n1[2]}` && p.text.length > 0, p);
    ok(`${name}: the note is by its number, over nothing else`, p && (p.y >= r.y + r.h || p.b <= r.y) && p.b <= p.foot && p.y >= p.top && !p.wide, [p, r]);
    if (listen) { const now = await audio(); await sleep(400); ok(`${name}: the audio waits, where it was`, !now.on && Math.abs(now.t - before.t) < 1.2 && (await audio()).t === now.t, [before, now]); }
    ok(`${name}: the number shows it is open`, (await run(`document.querySelector('.lines [data-n="${n1[1]}"]').getAttribute('aria-expanded')`)) === 'true');
    await shot(`${name.replace(/ /g, '-')}-open`);
    await key('Escape');
    ok(`${name}: Esc closes it${listen ? ' and the audio goes on' : ''}`, !(await pop()) && (await audio()).on === listen, await audio());
    ok(`${name}: the page has the keys again`, await run("document.activeElement.matches('.page-r')"));
    if (listen) {
      await click(...mid(await num(n1)));
      await key(' '); ok(`${name}: Space closes it and plays`, !(await pop()) && (await audio()).on);
    }
    // another number, then the text: the text only closes it
    await click(...mid(await num(n1))); await sleep(150);
    const t0 = (await audio()).t, w = await run(`(() => { const p = document.querySelector('.fn-pop').getBoundingClientRect(); const e = [...document.querySelectorAll('.lines .w')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 160 && r.bottom < innerHeight - 160 && (r.bottom < p.top - 60 || r.top > p.bottom + 8); }).getBoundingClientRect(); return { x: e.left, y: e.top, w: e.width, h: e.height }; })()`);
    await click(...mid(w));
    ok(`${name}: a click on the text only closes it`, !(await pop()) && Math.abs((await audio()).t - t0) < 1.2, [t0, await audio()]);
    if (listen) await play(false);
    // the keyboard alone
    await run(`document.querySelector('.lines [data-n="${n1[1]}"]').focus({ preventScroll: true }); 1`);
    await key('Enter'); await sleep(250);
    ok(`${name}: Enter opens it, and the note takes the arrows`, !!(await pop()) && (await run("document.activeElement.matches('.fn-body')")));
    ok(`${name}: paused stays paused`, !(await audio()).on);
    await key('Escape');
    ok(`${name}: Esc gives the focus back to the number`, !(await pop()) && (await run('document.activeElement.dataset.n')) === String(n1[1]) && !(await audio()).on);
    await click(...mid(await num(n1))); await click(...mid(await num(n1)));
    ok(`${name}: the same number closes it`, !(await pop()));
    if (await run(`!!document.querySelector('.lines [data-n="${n2[1]}"]')`)) {
      await click(...mid(await num(n1)));
      const r2 = await num(n2), q = await pop();
      if (r2 && q && (r2.y > q.b || r2.y + r2.h < q.y || r2.x > q.x + q.w || r2.x + r2.w < q.x)) {
        await click(...mid(r2)); await sleep(100);
        ok(`${name}: another number changes the note`, (await pop())?.head === `Note ${n2[2]}` && (await run("document.querySelectorAll('[data-n][aria-expanded=\"true\"]').length")) === 1);
      }
      await mouse('mouseWheel', 700, 300, { deltaX: 0, deltaY: 300, button: 'none' }); await sleep(500);
      ok(`${name}: scrolling away closes it`, !(await pop()));
    }
    for (const [ww, hh] of [[960, 1032], [1280, 800], [1440, 900], [1920, 1080]]) {
      await size(ww, hh); await sleep(300); await seekTo(n1);
      if (!listen) await run(`document.querySelector('.lines [data-n="${n1[1]}"]').scrollIntoView({ block: 'center' }); 1`).then(() => sleep(300));
      await click(...mid(await num(n1))); await sleep(200);
      p = await pop();
      ok(`${name}: ${ww}×${hh} holds the note`, p && p.x >= 0 && p.x + p.w <= ww && p.b <= p.foot && p.y >= p.top && !p.wide, p);
      await shot(`${name.replace(/ /g, '-')}-${ww}`);
      await key('Escape');
    }
    await size(1440, 900);
  };

  if (!part || part === 'lines') { await text('lines', { layout: 'lines' }); await load({ layout: 'book', page: 'paper' }); await click(...mid(await num(n1))); await until(OPEN); ok('paragraphs: a click opens the note', !!(await pop())); await shot('paragraphs-paper'); }
  if (!part || part === 'big') for (const [look, w, h] of [[{ layout: 'lines', size: 48 }, 960, 1032], [{ layout: 'page', size: 48 }, 1280, 800]]) {
    await size(w, h); await load(look);
    for (const n of N.slice(near, near + 6)) {
      await seekTo(n); await sleep(400); await click(...mid(await num(n))); await until(OPEN, 3000);
      const p = await pop(), r = await num(n);
      ok(`big text, ${look.layout}, note ${n[2]}: it fits, and leaves its number free`, p && p.b <= p.foot && p.y >= p.top && !p.wide && (p.y >= r.y + r.h || p.b <= r.y), [p, r]);
      await shot(`big-${look.layout}-${n[1]}`); await key('Escape');
    }
  }
  if (!part || part === 'page') await text('book page', { layout: 'page' });
  if (!part || part === 'read') { await text('read', { layout: 'lines' }, 'read'); await load({ layout: 'page', page: 'sepia' }, 'read'); await click(...mid(await num(n1))); await until(OPEN); ok('read, book page: a click opens the note', !!(await pop())); await shot('read-page-sepia'); }
  if (!part || part === 'word') {
    await load({ layout: 'word' });
    const said = () => run("(() => { const e = document.querySelector('.fn-word'); return e.hidden ? '' : e.textContent.trim(); })()");
    ok('one word: the note waits beside the voice', (await said()) === `Note ${n1[2]}`, await said());
    await run(`document.querySelector('audio').currentTime = ${words[n1[0] - 1][1] + 0.02}; 1`); await sleep(300);
    const prev = known.notes.findLast((n) => n[0] <= n1[0] - 1 && n[0] > n1[0] - 41);
    ok('one word: not before its word', (await said()) === (prev ? `Note ${prev[2]}` : ''), await said());
    await seekTo(n1); await play(true); await sleep(300);
    // the mouse on its way pauses the audio by itself, and would start it again
    const r = await rect("document.querySelector('.fn-word')");
    await mouse('mouseMoved', r.x - 60, r.y - 40, { button: 'none', buttons: 0 }); await sleep(150);
    ok('one word: the mouse pauses it', !(await audio()).on);
    await click(...mid(r)); await until(OPEN);
    ok('one word: a click opens the note', (await pop())?.head === `Note ${n1[2]}`, await pop());
    ok('one word: the lines just said make room', await run("document.querySelector('.recap').hidden"));
    await shot('word-open');
    await sleep(3600);
    ok('one word: it stays paused while the note is open', !(await audio()).on && !!(await pop()));
    await key('Escape');
    ok('one word: Esc closes it and the audio goes on', !(await pop()) && (await audio()).on);
    await play(false);
  }
  ok('no errors on the page', !errors.length, errors);
} catch (e) { failed++; console.error('FAIL', e.message); await shot('error').catch(() => {}); }
ws.close(); edge.kill();
console.log(failed ? `${failed} failed` : 'all ok', out);
process.exit(failed ? 1 : 0);
