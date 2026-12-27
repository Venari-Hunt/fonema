// Marks in mock mode (docs/mock.md): real mouse and keys over DevTools in a headless Edge (muted), on the first ready book.
// Makes, changes and removes highlights, notes and bookmarks, and checks what the page shows and what was saved.
// node scripts/marks.mjs [folder for screenshots] [page|panel|library]   (needs `npm run mock` running; the parts can run side by side)
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-marks-'));
mkdirSync(out, { recursive: true });
const part = process.argv[3] ?? '';
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const { edge, port } = openEdge('marks', AWAKE);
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
    stalls.push(where); await send('Page.bringToFront'); await send('Page.captureScreenshot', { format: 'jpeg', quality: 10 }); await cast();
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

  if (!part || part === 'page') {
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
  await mouse('mouseMoved', 4, 500, { button: 'none', buttons: 0 }); await sleep(400);
  let pen = await rect('document.querySelector(".mk-pen")');
  ok('unseen, the pencil is not in the way', await run(`document.elementFromPoint(${pen.x + 12}, ${pen.y + 12}).closest('.mk-pen') === null`));
  // from the highlight to it, as a hand moves
  for (let x = pen.x - 16; x <= pen.x + 12; x += 2) await mouse('mouseMoved', x, pen.y + 12, { button: 'none', buttons: 0 });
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
  await run('document.querySelector("audio").play()'); await sleep(300);
  // the page has moved since: the last three words in a row that the mouse can reach, none behind the player
  const free = await run('[...document.querySelectorAll(".lines .w")].filter((e) => { const r = e.getBoundingClientRect(); return r.top > 300 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".w") === e; }).map((e) => +e.dataset.i)');
  const far = free.findLast((i) => free.includes(i - 1) && free.includes(i - 2));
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
  }

  // the Marks panel and the labels
  if (!part || part === 'panel') {
    await size(1920, 1080); await load();
    const labels = () => run('window.__TAURI_INTERNALS__.invoke("get_settings").then((s) => s.labels)');
    const inPanel = (text) => run(`[...document.querySelectorAll('.mk-panel button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)})).click()`).then(() => sleep(250));
    const type = async (css, text) => { await run(`document.querySelector(${JSON.stringify(css)}).focus()`); await send('Input.insertText', { text }); await sleep(150); };
    const rows = () => run('[...document.querySelectorAll(".mk-row")].map((r) => r.querySelector(".mk-q").textContent)');
    await press('[aria-label="Marks"]');
    ok('an empty book says how to make a mark', had > 0 || (await run('document.querySelector(".mk-empty")?.textContent ?? ""')).includes('No marks in this book yet'));
    await drawing('empty panel'); await shot('p1-empty');
    // two highlights with a note on one, and a bookmark
    await drag(seen[0], seen[2]); await key('2');
    await drag(seen[10], seen[14]); await key('3');
    await inPanel('Bookmark this line');
    ok('the panel stays open and lists every mark in book order', (await rows()).length === had + 3, await rows());
    await run('document.querySelectorAll(".mk-row:not(.fold) > .btn")[0].click()'); await sleep(250);
    const bar2 = await rect('document.querySelector(".mk-bar")');
    ok('the pencil of a row opens the bar on screen', bar2 && bar2.x >= 0 && bar2.x + bar2.w <= 1920 && bar2.y >= 0 && bar2.y + bar2.h <= 1080, bar2);
    await type('.mk-bar textarea', 'Coração: why here?'); await sleep(600);
    await key('Escape');
    ok('Esc closes the bar and leaves the panel', await run('!document.querySelector(".mk-bar") && !!document.querySelector(".mk-panel")'));
    ok('the note shows in its row', (await run('document.querySelector(".mk-n")?.textContent ?? ""')).includes('Coração'));
    await drawing('full panel'); await shot('p2-panel');
    await inPanel('Notes'); ok('Notes shows only marks with one', (await rows()).length === 1, await rows());
    await inPanel('Bookmarks'); ok('Bookmarks shows only those', (await run('document.querySelectorAll(".mk-row").length === document.querySelectorAll(".mk-row.fold").length')));
    await inPanel('All');
    await type('.mk-panel .s-find input', 'coracao');
    ok('find ignores accents and lights the words', (await rows()).length === 1 && (await run('document.querySelector(".mk-row mark")?.textContent')) === 'Coração', await rows());
    await type('.mk-panel .s-find input', ' zzz');
    ok('nothing found says so', (await run('document.querySelector(".mk-empty")?.textContent ?? ""')).includes('Nothing matches'));
    await inPanel('Show all marks'); ok('and shows all again', (await rows()).length === had + 3);
    await run('document.querySelectorAll(".mk-panel .chip")[0].click()'); await sleep(150);
    ok('a label chip keeps only its marks', (await rows()).length === 1 && (await run('document.querySelector(".mk-m").textContent')).endsWith('Green'), await rows());
    await run('document.querySelectorAll(".mk-panel .chip")[0].click()'); await sleep(150);
    await run('[...document.querySelectorAll(".mk-go")].at(-1).click()'); await sleep(400);
    const lastAt = (await marks()).reduce((x, y) => (y.t0 > x.t0 ? y : x)).t0;
    ok('a click on a row goes there, with the panel still open', Math.abs((await time()) - lastAt) < 0.3 && (await run('!!document.querySelector(".mk-panel")')), [await time(), lastAt]);
    // export: what is shown, saved as Markdown (the mock keeps the text of the last file)
    await press('.mk-out'); ok('Export opens its menu on screen', await run('(() => { const r = document.querySelector(".menu")?.getBoundingClientRect(); return !!r && r.right <= innerWidth && r.bottom <= innerHeight; })()'));
    await shot('p2-export');
    await run('[...document.querySelectorAll(".menu-item")].find((b) => b.textContent.startsWith("Save")).click()'); await sleep(300);
    const md = await run('window.__TAURI_INTERNALS__.invoke("import_settings", { path: "" })');
    ok('the file has every mark, its note and its label', md.startsWith('# ') && (md.match(/^> /gm) ?? []).length === had + 3 && md.includes('Coração: why here?') && md.includes('Green'), md);
    ok('and says where it went', (await run('document.querySelector(".toast-body")?.textContent ?? ""')).includes('marks.md'));
    await shot('p2-exported');
    // labels
    await inPanel('Labels');
    await type('[data-n="l2"]', 'Beautiful'); await sleep(500);
    ok('a name typed is saved', (await labels()).list[1].name === 'Beautiful');
    await run('(() => { const i = document.querySelectorAll(".mk-well input")[1]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "#ff00aa"); i.dispatchEvent(new Event("input", { bubbles: true })); })()'); await sleep(500);
    ok('a picked color is saved and shows on the page', (await labels()).list[1].color === '#ff00aa' && (await run('getComputedStyle(document.querySelector(".mk-h")).getPropertyValue("--mk")')).includes('ff00aa'), await run('getComputedStyle(document.querySelector(".mk-h")).getPropertyValue("--mk")'));
    await drawing('labels'); await shot('p3-labels');
    await press('[aria-label="Remove Beautiful"]'); await sleep(500);
    ok('removing a label keeps its marks', (await labels()).list.length === 4 && (await marks()).length === had + 3);
    await button('Undo'); await sleep(500);
    ok('Undo puts it back in its place', (await labels()).list[1]?.name === 'Beautiful', await labels());
    await press('.mk-panel [aria-label="Close"]');
    // a new label from the bar
    await drag(seen[0] + 5, seen[0] + 6); await press('.mk-dot[aria-label="New label"]'); await sleep(200);
    const fresh = (await labels()).list.at(-1);
    ok('New label marks the words and asks for its name', (await marks()).some((x) => x.label === fresh.id) && (await run('document.activeElement.dataset.n')) === fresh.id, [fresh, await run('document.activeElement.outerHTML.slice(0, 120)')]);
    await press('.mk-panel [aria-label="Back to the marks"]');
    for (const [w0, h0] of [[1440, 900], [1280, 800], [960, 1032]]) {
      await size(w0, h0); await drawing(`panel ${w0}`); await sleep(400);
      const pn = await rect('document.querySelector(".mk-panel")'), cut = await run('(() => { const r = document.querySelector(".mk-panel").getBoundingClientRect(); return [...document.querySelectorAll(".lines .w")].filter((w) => { const x = w.getBoundingClientRect(); return x.left < r.right - 1 && x.right > r.left + 1; }).length; })()');
      ok(`${w0}: the panel covers no word`, cut === 0, [cut, pn]);
      const TEXT = '[...document.querySelectorAll(".mk-panel :is(h2, h3, .mk-q, .mk-m, .chip, .segmented button, .mk-foot .btn), .ch-title")]';
      ok(`${w0}: no text is cut off`, await run(`${TEXT}.every((e) => e.scrollWidth <= e.clientWidth + 1)`), await run(`${TEXT}.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className + " " + e.textContent.slice(0, 20))`));
      ok(`${w0}: the chapter’s name shows whole`, await run('(() => { const h = document.querySelector(".ch-title"), r = document.createRange(), p = document.querySelector(".mk-panel").getBoundingClientRect(); r.selectNodeContents(h); const t = r.getBoundingClientRect(); return t.right <= p.left || t.left >= p.right; })()'));
      await shot(`p4-${w0}`);
    }
    await run('document.documentElement.dataset.page = "sepia"; document.documentElement.dataset.theme = "light"; 1'); await sleep(300); await shot('p5-sepia');
    await key('Escape');
    ok('Esc closes the panel', await run('!document.querySelector(".mk-panel")'));
  }
  // the library's find box finds marks too
  if (!part || part === 'library') {
    await size(1440, 900); await load();
    await drag(seen[10], seen[12]); await key('3'); await sleep(300);
    const mine = (await marks()).find((x) => x.label === 'l3');
    await run('[...document.querySelectorAll(".s-nav button")].find((x) => x.textContent === "Library").click()'); await until('!!document.querySelector(".s-books")', 3000);
    const search = async (text) => { await run('(() => { const i = document.querySelector(".s-find input"); i.focus(); i.select(); })()'); await send('Input.insertText', { text }); await sleep(250); };
    await search('blue');
    ok('the library finds marks by label', (await run('document.querySelectorAll(".s-found .mk-row").length')) === 1, await run('document.querySelector(".s-list").textContent'));
    ok('its color shows there', (await run('getComputedStyle(document.querySelector(".s-found .mk-row"), "::before").backgroundColor')) !== 'rgba(0, 0, 0, 0)');
    await drawing('library'); await shot('p6-library');
    await search('zzzz'); ok('nothing found says so', (await run('document.querySelector(".s-none").textContent')).includes('No book or mark'));
    // as if the listener was far from the mark
    await run(`window.__TAURI_INTERNALS__.invoke('update_book', { id: window.bookId, patch: { position: 300 } }).then(() => 1)`);
    await search(mine.text.split(' ')[0]);
    await run('document.querySelector(".s-found .mk-go").click()');
    ok('a click opens the book at the mark', await until(`Math.abs((document.querySelector("audio")?.currentTime ?? -9) - ${mine.t0}) < 0.3`, 6000), [mine.t0, await time()]);
    await sleep(300); await shot('p7-opened');
    await button('Go back'); ok('Go back returns to where you were', Math.abs((await time()) - 300) < 0.5, await time());
  }
  ok('no script errors', !errors.length, errors);
  if (stalls.length) console.log(`note: the browser stopped drawing and was woken: ${stalls.join(', ')}`);
} catch (e) { failed++; console.log('FAIL', e.message); await shot('error').catch(() => {}); } finally { ws.close(); edge.kill(); }
console.log(failed ? `${failed} failed` : 'all ok', '· screenshots in', out);
process.exit(failed ? 1 : 0);
