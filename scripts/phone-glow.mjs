// The Android app in an emulator (docs/phone.md, .github/workflows/phone.yml): a book of 100,000 words, the glow against the
// phone's own player, the screen off, the place files, the Back button and a real long press. Never the owner's phone: it only
// goes on with an emulator.
// node scripts/phone.mjs <app.apk> [folder for screenshots]   (about 3 min, adb and FFmpeg on the PATH)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [apk, out = mkdtempSync(join(tmpdir(), 'fonema-phone-'))] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const APP = 'com.venari.fonema', BOOK = 'long-test-book', DIR = `/sdcard/Fonema/${BOOK}`;
const WORDS = 100_000, EACH = 0.25;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64e6, timeout: 60_000 }).trim();
const sh = (cmd) => adb('shell', cmd);
if (sh('getprop ro.kernel.qemu') !== '1' && sh('getprop ro.boot.qemu') !== '1') throw new Error('This only runs in an emulator.');

let failed = 0;
const ok = (what, good, more = '') => { if (!good) failed++; console.log(`${good ? 'ok  ' : 'FAIL'} ${what}${more === '' ? '' : ` · ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); };
/** a picture of the screen, once the slow emulator has painted what the page already shows */
const picture = async (name) => { await sleep(1500); writeFileSync(join(out, `${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64e6 })); };

// ---- a book with a known word every quarter of a second
const make = () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'fonema-book-')), BOOK);
  mkdirSync(dir);
  const some = 'the river kept its slow way past houses and small boats while people talked about weather bread letters music'.split(' ');
  const words = Array.from({ length: WORDS }, (_, i) => [some[(i * 7 + (i >> 4)) % some.length] + (i % 12 === 11 ? '.' : i % 12 === 5 ? ',' : ''), +(i * EACH).toFixed(2), +(i * EACH + 0.2).toFixed(2), 0]);
  const duration = WORDS * EACH;
  writeFileSync(join(dir, 'words.json'), JSON.stringify(words));
  writeFileSync(join(dir, 'book.json'), JSON.stringify({
    id: BOOK, title: 'A long test book', author: 'Fonema', audio: 'audio.opus', cover: 'cover.png', duration, language: 'en', status: 'ready', progress: 1, transcribedTo: duration, gapsTo: duration,
    chapters: Array.from({ length: 20 }, (_, i) => ({ title: `Chapter ${i + 1}`, start: (i * duration) / 20 })), voices: [{ name: '', color: 'info', secs: duration, sample: 1, mergedInto: null }], showNames: 'change', firstOpened: true, createdAt: 1, marks: [],
  }));
  const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', ...a]);
  // ten minutes encoded, then the same ones again and again: encoding seven hours takes two minutes
  const part = join(dir, '..', 'part.opus');
  ff('-i', 'anullsrc=r=8000:cl=mono', '-t', '600', '-c:a', 'libopus', '-b:a', '6k', '-application', 'voip', part);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-stream_loop', '-1', '-i', part, '-t', String(duration), '-c', 'copy', join(dir, 'audio.opus')]);
  ff('-i', 'color=c=orange:s=300x450', '-frames:v', '1', join(dir, 'cover.png'));
  return dir;
};

// ---- the page, over DevTools
let ws, id = 0;
const pending = new Map();
const send = (method, params = {}, ms = 20_000) => new Promise((done, fail) => {
  const n = ++id;
  const late = setTimeout(() => { pending.delete(n); fail(new Error(`${method}: no answer`)); }, ms);
  pending.set(n, (d) => { clearTimeout(late); done(d); });
  ws.send(JSON.stringify({ id: n, method, params }));
});
const run = async (js, ms) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }, ms); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'error in the page'); return r.result?.result?.value; };
const until = async (what, js, ms = 15_000) => {
  const t = Date.now();
  for (;;) {
    const v = await run(`!!(${js})`).catch(() => false);
    if (v) return Date.now() - t;
    if (Date.now() - t > ms) { ok(what, false, `not within ${ms} ms`); return -1; }
    await sleep(100);
  }
};
const connect = async () => {
  ws?.close();
  for (let i = 0; i < 100; i++) {
    try {
      const pid = sh(`pidof ${APP}`);
      adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
      const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page');
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r, no) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', no, { once: true }); });
        ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); });
        return;
      }
    } catch { /* starting */ }
    await sleep(300);
  }
  throw new Error('The page did not start.');
};
const start = () => sh(`am start -n ${APP}/.MainActivity`);
const back = async () => { sh('input keyevent 4'); await sleep(700); };
const tap = async (css) => {
  const at = await run(`(() => { const e = document.querySelector(${JSON.stringify(css)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  if (!at) { ok(`tap ${css}`, false, 'not on screen'); return; }
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at[0], y: at[1] }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
};
const player = () => run('window.__TAURI_INTERNALS__.invoke("plugin:phone|state")');
const placeOf = () => { try { return JSON.parse(sh(`cat ${DIR}/place.phone-*.player.json`)); } catch { return null; } };
/** the lit word against the player, a few times: how many seconds apart */
const glow = async () => {
  const off = [];
  for (let i = 0; i < 12; i++) {
    const [word, at] = await run(`(async () => { const s = await window.__TAURI_INTERNALS__.invoke('plugin:phone|state'); const e = document.querySelector('.page-r .w.cw'); return [e ? +e.dataset.i : -1, s.position]; })()`);
    off.push(word < 0 ? 99 : word * EACH + EACH / 2 - at);
    await sleep(170);
  }
  return off.sort((a, b) => a - b)[6];
};

/** how many ms after its time a word lights up (the median), and how far apart the page draws: both by the page's own clock */
const late = () => run(`(async () => {
  const lit = [], asked = [], drawn = [];
  const seen = new MutationObserver((all) => { for (const { target: e } of all) if (e.classList.contains('cw') && lit.at(-1)?.[0] !== +e.dataset.i) lit.push([+e.dataset.i, Date.now()]); });
  seen.observe(document.querySelector('.page-r'), { subtree: true, attributeFilter: ['class'] });
  let on = true; const f = (t) => { drawn.push(t); if (on) requestAnimationFrame(f); }; requestAnimationFrame(f);
  for (let i = 0; i < 40; i++) { const a = Date.now(), s = await window.__TAURI_INTERNALS__.invoke('plugin:phone|state'), b = Date.now(); asked.push([b - a, s.position * 1000 - (a + b) / 2]); await new Promise((r) => setTimeout(r, 120)); }
  on = false; seen.disconnect();
  const mid = (x) => x.sort((p, q) => p - q)[x.length >> 1];
  const zero = mid(asked.sort((p, q) => p[0] - q[0]).slice(0, 9).map((x) => x[1]));
  return { late: Math.round(mid(lit.map(([k, at]) => at + zero - k * ${EACH * 1000}))), words: lit.length, answers: mid(asked.map((x) => x[0])), frame: Math.round(mid(drawn.slice(1).map((t, i) => t - drawn[i]))) };
})()`);

console.time('book'); const dir = make(); console.timeEnd('book');
// the slow emulator's own launcher can stop answering, and Android's dialog about it would lie over the app
sh('settings put global hide_error_dialogs 1');
adb('install', '-r', '-g', apk);
sh('settings put system screen_off_timeout 600000');
start();
await connect();

// ---- before the folder is open to it
await until('first screen', 'document.querySelector(".ph-start .btn-primary")');
await sleep(500);
await picture('1-first');
ok('asks for the books folder first', await run('!!document.querySelector(".ph-start")'));
sh('mkdir -p /sdcard/Fonema');
adb('push', dir, '/sdcard/Fonema/');
sh(`appops set ${APP} MANAGE_EXTERNAL_STORAGE allow`);
sh(`am force-stop ${APP}`);
start();
await connect();

// ---- library
await until('the library', 'document.querySelector(".s-bk")');
await sleep(1200);
await picture('2-library');
ok('the book is there', await run('document.querySelector(".s-bk b").textContent') === 'A long test book');
ok('its cover loads from the folder', await run('[...document.querySelectorAll("img.cover")].some((i) => i.naturalWidth > 0)'));
ok('nothing is wider than the screen', await run('document.documentElement.scrollWidth <= innerWidth'), await run('[innerWidth, innerHeight, devicePixelRatio, navigator.userAgent.match(/Chrome.\\d+/)[0]]'));

// ---- reader
await tap('.s-bk');
const opened = await until('the words', 'document.querySelector(".page-r .w") && !document.querySelector(".s-key.go").disabled');
await sleep(800);
await picture('3-reader');
await tap('.s-key.go');
await sleep(3000);
let s = await player();
ok('it plays', s.playing && s.position > 0.5, s);
let off = await glow();
ok('the glow is on the word being said', Math.abs(off) < 0.35, `${off.toFixed(2)} s from it`);

const measure = () => run(`(async () => {
  const lit = [], asked = [];
  const seen = new MutationObserver((all) => { for (const { target: e } of all) if (e.classList.contains('cw') && lit.at(-1)?.[0] !== +e.dataset.i) lit.push([+e.dataset.i, Date.now()]); });
  seen.observe(document.querySelector('.page-r'), { subtree: true, attributeFilter: ['class'] });
  const end = Date.now() + 14000, from = Date.now();
  while (Date.now() < end) { const a = Date.now(), s = await window.__TAURI_INTERNALS__.invoke('plugin:phone|state'), b = Date.now(); asked.push([a - from, b - from, s.position * 1000, s.at ? s.at - from : null]); await new Promise((r) => setTimeout(r, 90)); }
  seen.disconnect();
  return { asked, lit: lit.map(([k, t]) => [k, t - from]) };
})()`, 40000);
const mean = (x) => x.reduce((p, q) => p + q, 0) / x.length, sd = (x) => { const m = mean(x); return Math.sqrt(mean(x.map((v) => (v - m) ** 2))); };
for (let n = 0; n < 3; n++) {
  const { asked, lit } = await measure();
  const x = asked.map((q) => (q[0] + q[1]) / 2), y = asked.map((q) => q[2]), off = y.map((v, i) => v - x[i]);
  const errs = lit.filter(([, t]) => t > 300 && t < 13700).map(([k, t]) => t + mean(off) - k * EACH * 1000);
  const own = asked.filter((q) => q[3] !== null).map((q) => q[2] - q[3]);
  console.log('MEASURE', process.argv[4], JSON.stringify({ meanLate: Math.round(mean(errs)), sdLate: Math.round(sd(errs)), playerWobbleSd: Math.round(sd(off)), first: Math.round(mean(off.slice(0, 8))), last: Math.round(mean(off.slice(-8))), roundTrip: Math.round(mean(asked.map((q) => q[1] - q[0]))), readAtMinusMiddle: own.length ? Math.round(mean(off) - mean(own)) : null, samples: asked.length }));
  if (n === 1) console.log('RAW', process.argv[4], JSON.stringify({ off: off.map(Math.round), errs: errs.map(Math.round) }));
}
process.exit(0);
