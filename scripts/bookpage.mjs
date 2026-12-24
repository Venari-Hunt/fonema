// Is the Book page exactly the EPUB's page? Opens each page of an unpacked EPUB raw in a headless Edge, at the same width,
// font and size, and compares where every word stands with the reader's Book page (mock mode must be running, docs/mock.md).
// node scripts/bookpage.mjs <book id> <folder of the unpacked EPUB> [parts to check, 4] [screenshot.png]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const [id, dir, parts = '4', png] = process.argv.slice(2);
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TYPES = { '.xhtml': 'application/xhtml+xml', '.html': 'application/xhtml+xml', '.htm': 'application/xhtml+xml', '.css': 'text/css', '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff': 'font/woff', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const raw = createServer((q, r) => {
  const f = join(dir, decodeURIComponent(q.url.split('?')[0]));
  if (!existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
  r.end(readFileSync(f));
}).listen(0);
const RAW = `http://localhost:${raw.address().port}/`;
const port = 9300 + Math.floor(Math.random() * 600);
const edge = spawn(EDGE, ['--headless=new', '--mute-audio', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'fonema-page-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t;
for (let i = 0; i < 80 && !t; i++) { await sleep(100); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); } catch { /* starting */ } }
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let n = 0;
const wait = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); wait.delete(d.id); });
const send = (method, params = {}) => new Promise((r) => { wait.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = (await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
const until = async (js) => { for (let i = 0; i < 150; i++) { if (await run(js).catch(() => false)) return; await sleep(60); } throw new Error(`never: ${js}`); };
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

// every run of letters with its place, from the box's own corner; a drop cap is refitted on purpose, so it is left out
const PLACES = `((box, skip) => { const o = box.getBoundingClientRect(), out = []; const w = document.createTreeWalker(box, 4); const r = document.createRange();
  for (let t; (t = w.nextNode());) { if (t.parentElement.closest('.bk-said, .mk-at, script, style, title')) continue; const cap = !!(t.parentElement.closest('[data-cap]') || (skip && getComputedStyle(t.parentElement).float === 'left'));
    for (const m of t.data.matchAll(/[^\\s]+/g)) { r.setStart(t, m.index); r.setEnd(t, m.index + 1); const b = r.getBoundingClientRect(); if (b.height) out.push([m[0], b.left - o.left, b.top - o.top, cap]); } } return out; })`;

const doc = await (await fetch(`http://localhost:1430/mock-books/${encodeURIComponent(id)}/page/doc.json`)).json();
let words = 0, moved = 0, sections = 0, worst = 0;
const lines = new Set();
const bad = [];
await send('Page.navigate', { url: 'http://localhost:1430/?empty' });
await sleep(600);
for (let k = 0; k < +parts; k++) {
  await run(`localStorage.setItem('fonema-mock-look', JSON.stringify({ layout: 'page', size: 16, focus: false }))`);
  await send('Page.navigate', { url: `http://localhost:1430/?open=${encodeURIComponent(id)}` });
  await until(`!!document.querySelector('.bk .w')`);
  if (k) await run(`(() => { const a = [...document.querySelectorAll('.rail .chap')]; a[Math.floor(${k} * a.length / ${parts})].click(); })()`);
  await sleep(500);
  await run('document.fonts.ready.then(() => 1)');
  if (png && k === 1) writeFileSync(png, Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'));
  const ours = await run(`[...document.querySelectorAll('.bk-body')].map((b) => { const f = +(Object.entries(b.closest('.bk-page')).find(([k]) => k.startsWith('__reactFiber'))?.[1].key); return { f, w: b.parentElement.clientWidth, at: ${PLACES}(b) }; })`);
  for (const s of ours) {
    if (!doc.sections[s.f]) continue;
    await send('Page.navigate', { url: RAW + doc.sections[s.f].file.split('/').map(encodeURIComponent).join('/') });
    await until(`document.readyState === 'complete' && !!document.body && location.href.startsWith('${RAW}')`);
    // the same page box: width (a book's margins can be a share of it), font and size as the reader's; the browser's own 8 px margin goes
    const theirs = await run(`(async () => { const c = new CSSStyleSheet(); c.replaceSync('html { font-family: Georgia, "Times New Roman", serif; } body { margin: 0; }'); document.adoptedStyleSheets = [c]; const b = document.body; document.documentElement.style.setProperty('width', '${s.w}px', 'important'); await document.fonts.ready; return ${PLACES}(b, true); })()`);
    const key = (a, i) => a.slice(i, i + 6).map((x) => x[0]).join(' ');
    const from = theirs.findIndex((_, i) => key(theirs, i) === key(s.at, 0));
    if (from < 0) { bad.push(`${doc.sections[s.f].file}: its start isn't in the raw page: ${key(s.at, 0)}`); continue; }
    sections++;
    // compared line by line: the same words must stand at the same x; y counts from the paragraph before
    let j = from, lost = 0;
    for (let i = 0; i < s.at.length; i++) {
      const [w, x, y, cap] = s.at[i];
      // a paragraph the audio skips is not in ours
      if (theirs[j]?.[0] !== w) { const next = theirs.findIndex((_, q) => q > j && key(theirs, q) === key(s.at, i)); if (next < 0) { lost++; continue; } j = next; }
      const [, rx, ry, rcap] = theirs[j++];
      if (cap || rcap) continue;
      words++;
      const p = s.at[i - 1], q = theirs[j - 2];
      const dx = Math.abs(x - rx), dy = p && q && q[0] === p[0] && !p[3] ? Math.abs((y - p[2]) - (ry - q[2])) : 0;
      worst = Math.max(worst, dx, dy);
      if (dx > 1 || dy > 1) { moved++; const line = `${s.f}:${Math.round(y)}`; if (lines.has(line)) continue; lines.add(line); if (bad.length < 12) bad.push(`${doc.sections[s.f].file}: "${key(s.at, Math.max(0, i - 2))}" is ${dx.toFixed(1)} px across, ${dy.toFixed(1)} px down from the raw page`); }
    }
    if (lost) bad.push(`${doc.sections[s.f].file}: ${lost} words not found in the raw page`);
  }
}
console.log(`${id}: ${sections} pages, ${words} words, ${moved} moved on ${lines.size} lines (${(100 * moved / (words || 1)).toFixed(2)}%), worst ${worst.toFixed(1)} px`);
bad.forEach((b) => console.log('  ' + b));
ws.close(); edge.kill(); raw.close();
process.exit(moved || !words ? 1 : 0);
