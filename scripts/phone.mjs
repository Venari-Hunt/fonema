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
import { reaches } from './phone-net.mjs';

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

/** How many ms after its time a word lights up, by the page's own clock. The emulator's player wobbles by some 90 ms around its
 * own time, so a short look says little: over 14 s, 6 looks on 2026-12-28 stood within 65 ms of each other. */
const late = () => run(`(async () => {
  const lit = [], asked = [], from = Date.now(), end = from + 14000;
  const seen = new MutationObserver((all) => { for (const { target: e } of all) if (e.classList.contains('cw') && lit.at(-1)?.[0] !== +e.dataset.i) lit.push([+e.dataset.i, Date.now()]); });
  seen.observe(document.querySelector('.page-r'), { subtree: true, attributeFilter: ['class'] });
  while (Date.now() < end) { const a = Date.now(), s = await window.__TAURI_INTERNALS__.invoke('plugin:phone|state'), b = Date.now(); asked.push([b - a, s.position * 1000 - (a + b) / 2]); await new Promise((r) => setTimeout(r, 90)); }
  seen.disconnect();
  const mean = (x) => Math.round(x.reduce((p, q) => p + q, 0) / x.length), zero = asked.reduce((p, q) => p + q[1], 0) / asked.length;
  return { late: mean(lit.map(([k, at]) => at + zero - k * ${EACH * 1000})), words: lit.length, answers: mean(asked.map((x) => x[0])) };
})()`, 40_000);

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
// 153 to 259 ms at every look before the way from the player was counted, -23 to 42 since; a slow emulator can be this late for
// a while on its own (117 and 162 on 2026-12-28, 34 for the same code on a faster one), so it gets three looks
const looks = [];
while (looks.length < 3 && !looks.some((x) => Math.abs(x.late) < 110)) looks.push(await late());
ok('words light in time', Math.abs(looks.at(-1).late) < 110, looks);
await picture('4-playing');
// the page's own work while the glow moves (its processor time, as in frames.mjs), at this PC's speed: a loop of known length tells
// how much slower the emulator is. For a second of playing, not for a frame: with few frames each one carries more (about 55 ms on
// this PC). What it paints with has no graphics card, so its frames say nothing about a phone's.
await send('Performance.enable', { timeDomain: 'threadTicks' });
const work = async () => Object.fromEntries((await send('Performance.getMetrics')).result.metrics.map((m) => [m.name, m.value]));
const LOOP = '(() => { let x = 1; for (let i = 0; i < 1e8; i++) x = (x * 31 + i) | 0; return x; })()', LOOP_PC = 0.453;
await run('window.drawn = 0; { const f = () => { window.drawn++; requestAnimationFrame(f); }; requestAnimationFrame(f); } 1');
const w0 = await work(), f0 = await run('window.drawn');
await sleep(5000);
const w1 = await work(), drawn = (await run('window.drawn')) - f0;
const w2 = await work();
await run(LOOP);
const slower = ((await work()).TaskDuration - w2.TaskDuration) / LOOP_PC;
const each = Object.fromEntries(['Script', 'Layout', 'RecalcStyle'].map((k) => [k, +(((w1[`${k}Duration`] - w0[`${k}Duration`]) / 5 / slower) * 1000).toFixed(1)]));
// GitHub's machines differ by half: the same book took 2.4 to 6.4 s on them, 1.8 to 4 s for each time slower than this PC (2026-12-27)
ok('100,000 words open', opened >= 0 && opened < 5000 * slower, `${opened} ms, at most ${Math.round(5000 * slower)} on this machine`);
ok('the page has little to do while it plays', Object.values(each).reduce((a, b) => a + b) < 200, { msASecond: each, frames: drawn, timesSlowerThanThePC: +slower.toFixed(1) });
const draws = () => run(`new Promise((done) => { const all = []; let was = performance.now(); const f = (t) => { all.push(t - was); was = t; if (all.length < 60) requestAnimationFrame(f); else { all.sort((a, b) => a - b); done({ median: Math.round(all[30]), worst: Math.round(all[59]) }); } }; requestAnimationFrame(f); })`);
// GitHub's machine stops for a second now and then: a page that stalls by itself does it twice
let frames = await draws();
if (frames.worst >= 1000) frames = await draws();
ok('it keeps drawing', frames.worst < 1000, { ms: frames });

// ---- the progress line only shows the place; a chapter moves it, 60% into the book, and the way back is one tap
const place0 = (await player()).position;
await run(`(() => { const r = document.querySelector('.s-scrub').getBoundingClientRect(); window.lineAt = [r.x + r.width * 0.6, r.y + 2]; return 1; })()`);
const [lx, ly] = await run('window.lineAt');
for (const dy of [0, 8]) {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: lx, y: ly + dy }] });
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: lx + 60, y: ly + dy }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(600);
}
s = await player();
ok('a finger on the progress line moves nothing', s.position - place0 < 30 && s.position >= place0, `${place0.toFixed(0)} s, then ${s.position.toFixed(0)} s`);
const toChapter = async (n) => {
  const row = `[...document.querySelectorAll('.chap')].find((b) => b.textContent.includes('Chapter ${n}'))`;
  // the controls fade after 4 s, which a slow emulator can take between two steps (or between looking and touching),
  // and a touch then only brings them back
  for (let i = 0; i < 3 && !await run(`!!(${row})`); i++) { await tap('.ph-where'); await sleep(900); }
  if (await until('the chapters open', row, 5000) < 0) { await picture('fault-chapters'); return; }
  await run(`${row}.click(); 1`);
  await sleep(2000);
};
await toChapter(13);
// long enough for the controls to fade: the notice stays, and its button must work at the first tap
await until('the controls fade', '!document.querySelector(".app").classList.contains("awake")', 8000);
s = await player();
ok('a chapter jumps', Math.abs(s.position / (WORDS * EACH) - 0.6) < 0.02, `${s.position.toFixed(0)} s`);
await picture('4b-way-back');
await tap('.lib-toast .toast-side .btn');
await sleep(1500);
s = await player();
ok('Go back returns to the place before it', Math.abs(s.position - place0) < 30, `${s.position.toFixed(0)} s`);
await toChapter(13);
off = await glow();
ok('and the glow is there with it', Math.abs(off) < 0.35, `${off.toFixed(2)} s from it`);

// ---- turned on its side while it plays: one word at a time, and upright again the lines are back
const layout = 'document.documentElement.dataset.layout';
// Android's auto-rotate is off: only the phone's sensor says it was turned
const lie = (side) => adb('emu', 'sensor', 'set', 'acceleration', side ? '9.77:0:0.81' : '0:9.77:0.81');
sh('wm user-rotation lock 0');
lie(true);
await until('on its side it shows one word', `${layout} === "word" && innerWidth > innerHeight`, 8000);
await sleep(1200);
await picture('4c-side');
ok('the page was not started again by turning', (await player()).playing && await run('!!document.querySelector(".s-reader .rsvp-word").textContent.trim()'));
// the bar at the top (clock, notifications) goes with the controls, and the text keeps its place
const barHidden = () => /type=statusBars[^\n]*visible=false/i.test(sh('dumpsys window'));
await tap('.rsvp');
ok('the bar at the top is there with the controls', !barHidden());
await until('the controls fade on its side', '!document.querySelector(".app").classList.contains("awake")', 8000);
await sleep(1000);
ok('and goes with them', barHidden());
const low = await run('innerHeight');
await picture('4d-side-hushed');
writeFileSync(join(out, 'windows.txt'), sh('dumpsys window'));
await tap('.rsvp');
await sleep(700);
ok('a tap brings it back', !barHidden());
ok('the text does not jump when the bar comes and goes', (await run('innerHeight')) === low, `${low}, then ${await run('innerHeight')}`);
await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|turn", { on: false })');
await until('with the switch off it does what Android says: upright', 'innerWidth < innerHeight', 8000);
await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|turn", { on: true })');
await until('with it on, on its side again', 'innerWidth > innerHeight', 8000);
lie(false);
await until('upright again, the lines', `${layout} === "lines" && innerWidth < innerHeight`, 8000);
await sleep(1200);

// ---- screen off: the voice and the place go on
const before = (await player()).position;
sh('input keyevent 223');
await sleep(9000);
const session = sh('dumpsys media_session');
ok('it plays with the screen off', new RegExp(`${APP}[\\s\\S]*?state=(PLAYING|3|PlaybackState \\{state=(PLAYING|3))`).test(session));
// 256 is Android's ACTION_SEEK_TO, 16 "previous": with either the lock screen can throw the place away
const may = +(session.slice(session.indexOf(APP)).match(/actions=(\d+)/)?.[1] ?? -1);
ok('the lock screen can\'t drag the place', may > 0 && !(may & (256 | 16)), `actions ${may}`);
let at = (await player()).position;
// as earphones send it: `input keyevent` waits for a window, and there is none with the screen off
sh('cmd media_session dispatch previous');
await sleep(1500);
s = await player();
ok('"previous" on earphones goes back 15 s', at - s.position > 8 && at - s.position < 16, `${(at - s.position).toFixed(1)} s back`);
sh('cmd media_session dispatch next');
await sleep(500);
ok('the lock screen knows the book', /A long test book/.test(session));
sh('input keyevent 224');
sh('wm dismiss-keyguard');
await sleep(2500);
s = await player();
ok('the voice went on', s.position - before > 9, `${(s.position - before).toFixed(1)} s in about 11`);
off = await glow();
ok('the glow caught up', Math.abs(off) < 0.35, `${off.toFixed(2)} s from it`);

// ---- pause writes the place; the PC's newer one is taken
await run('document.querySelector(".app").classList.contains("awake") ? 1 : 0');
await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|pause")');
await sleep(800);
s = await player();
const place = placeOf();
ok('a pause writes the place', !!place && Math.abs(place.position - s.position) < 1, place ?? 'no file');
const pc = join(out, 'place.pc-abc123.json');
writeFileSync(pc, JSON.stringify({ position: 1000, at: Date.now() + 5000, openedAt: 1 }));
sh('input keyevent 3');
adb('push', pc, `${DIR}/place.pc-abc123.json`);
await sleep(1000);
start();
// a slow emulator needs up to 4 s to bring the window back, and the place is taken once it is there
for (let i = 0; i < 40; i++) { await sleep(250); s = await player(); if (Math.abs(s.position - 1000) < 2) break; }
ok('the place from the PC is taken', Math.abs(s.position - 1000) < 2, s.position);
await picture('5-from-pc');

// ---- marks: the phone keeps its own in a file beside the book, and the PC's book.json is never written here
const readFile = (name) => sh(`cat ${DIR}/${name}`);
const change = (patch) => run(`window.__TAURI_INTERNALS__.invoke('update_book', ${JSON.stringify({ id: BOOK, patch })}).then((b) => b.marks.map((m) => m.id + ':' + m.note).join(' '), (e) => 'no: ' + e)`);
const shown = () => run(`window.__TAURI_INTERNALS__.invoke('get_book', { id: '${BOOK}' }).then((b) => b.marks.map((m) => m.id + ':' + m.note).join(' '))`);
const aMark = (id, t0, note) => ({ id, kind: 'highlight', t0, t1: t0 + 1, label: 'l1', note, text: 'the river kept', made: 5 });
const pcSum = () => sh(`md5sum ${DIR}/book.json`).split(' ')[0], untouched = pcSum();
const pcSaves = (marks, gone) => { const b = JSON.parse(readFileSync(join(dir, 'book.json'), 'utf8')), f = join(out, 'pc-book.json'); writeFileSync(f, JSON.stringify({ ...b, marks, gone })); adb('push', f, `${DIR}/book.json`); };
const says = (what, got, want) => ok(what, got === want, got === want ? '' : got || 'nothing');
says('a mark is made on the phone', await change({ mark: aMark('a', 20, 'phone') }), 'a:phone');
says('and another, in the book\'s order', await change({ mark: aMark('b', 10, '') }), 'b: a:phone');
ok('book.json stays as the PC wrote it', pcSum() === untouched);
ok('they are in the phone\'s own file', JSON.parse(readFile('marks.phone-*.json')).marks.length === 2);
const later = Date.now() + 5000;
pcSaves([{ ...aMark('a', 20, 'pc'), edited: later }], { b: later });
says('the PC\'s later change and removal win', await shown(), 'a:pc');
says('removed on the phone, it is gone', await change({ unmark: 'a' }), '');
ok('the phone keeps only what the PC has not seen', /^\{"marks":\[\],"gone":\{"a":\d+\}\}$/.test(readFile('marks.phone-*.json')), readFile('marks.phone-*.json'));
pcSaves([], { a: later + 60_000 });
says('and the PC took that in', await shown(), '');

// ---- sleep timer in the service
await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|play")');
await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|sleep", { after: 3, fade: false })');
await sleep(4500);
ok('the sleep timer stops it', !(await player()).playing);

// ---- a real long press: the word's menu, without Android's own selection over it
const [w, h] = sh('wm size').match(/(\d+)x(\d+)/).slice(1).map(Number);
await run(`(() => { window.at = null; addEventListener('pointerdown', (e) => { window.at = [e.clientX, e.clientY]; }, { once: true, capture: true }); for (const t of ['click', 'touchstart']) addEventListener(t, (e) => { e.stopPropagation(); }, { once: true, capture: true }); return 1; })()`);
sh(`input tap ${w >> 1} ${h >> 1}`);
await sleep(600);
const seen = await run('window.at'), dpr = await run('devicePixelRatio');
ok('a touch reaches the page', !!seen);
if (seen) {
  const dx = (w >> 1) - seen[0] * dpr, dy = (h >> 1) - seen[1] * dpr;
  ok('the page starts under the status bar', dy > 10, `${Math.round(dy)} px`);
  const word = await run(`(() => { const r = [...document.querySelectorAll('.page-r .w')].map((e) => e.getBoundingClientRect()).find((r) => r.top > innerHeight * 0.3 && r.bottom < innerHeight * 0.7 && r.width > 20); return r && [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const [x, y] = [Math.round(word[0] * dpr + dx), Math.round(word[1] * dpr + dy)];
  sh(`input swipe ${x} ${y} ${x} ${y} 900`);
  await sleep(700);
  ok('a long press opens the menu', await run('!!document.querySelector(".menu.floating")'));
  ok('without Android\'s own selection', await run('getSelection().isCollapsed'));
  await picture('6-long-press');
  await back();
  ok('Back closes it', await run('!document.querySelector(".menu.floating") && !!document.querySelector(".s-reader")'));
  // the same press, and its sentence is highlighted; the note's keyboard leaves the sheet in sight
  sh(`input swipe ${x} ${y} ${x} ${y} 900`);
  await sleep(700);
  await run('[...document.querySelectorAll(".menu-item")].find((e) => /Highlight this sentence/.test(e.textContent)).click()');
  await until('the sentence is highlighted', 'document.querySelector(".mk-h")');
  await tap('.lib-toast .toast-side .btn');
  await until('the sheet opens on its note', 'document.activeElement?.closest(".mk-bar")');
  const keyboard = () => { try { return /mInputShown=true/.test(sh('dumpsys input_method')); } catch { return false; } }; // a busy machine doesn't always answer
  for (let i = 0; i < 20 && !keyboard(); i++) await sleep(250);
  sh('input text fromthebus');
  await sleep(1200);
  await picture('6b-note');
  ok('typed under the keyboard, the note is seen', await run('(() => { const e = document.querySelector(".mk-bar textarea"), r = e.getBoundingClientRect(); return e.value === "fromthebus" && r.top > 0 && r.bottom <= innerHeight; })()'), await run('[document.querySelector(".mk-bar textarea")?.value, innerHeight]'));
  await back(); // the keyboard
  await back(); // the sheet
  ok('Back closes the sheet, not the book', await run('!document.querySelector(".mk-bar") && !!document.querySelector(".s-reader")'));
  ok('the note is in the phone\'s own file', JSON.parse(readFile('marks.phone-*.json')).marks.some((m) => m.note === 'fromthebus' && m.kind === 'highlight'));
}

// ---- Back: a sheet, the reader, the app
await run('document.querySelector("[aria-label=\'Reading look\']").click()');
await sleep(500);
ok('the look opens', await run('!!document.querySelector(".look-panel")'));
await picture('7-look');
await back();
ok('Back closes the look', await run('!document.querySelector(".look-panel") && !!document.querySelector(".s-reader")'));
await back();
ok('Back leaves the book', await run('!!document.querySelector(".s-lib-app")'));
await back();
ok('Back leaves the app', !/topResumedActivity[^\n]*com\.venari\.fonema/.test(sh('dumpsys activity activities')));
start();
await sleep(2000);
await connect();
ok('it comes back whole', await run('document.querySelector(".s-lib-app")?.innerText.length > 40'));
await picture('8-back');

// ---- swiped away from the recent apps while it plays: the place is kept, and it starts whole again
const openBook = async (title) => {
  await run(`[...document.querySelectorAll('.s-bk')].find((e) => e.querySelector('b').textContent === ${JSON.stringify(title)}).click()`);
  return until(`${title} opens`, 'document.querySelector(".page-r .w") && !document.querySelector(".s-key.go").disabled');
};
await openBook('A long test book');
await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|seek", { to: 7000 })');
await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|play")');
await sleep(3000);
const old = sh(`pidof ${APP}`);
sh('input keyevent 3');
await sleep(500);
const task = sh('am stack list').match(/taskId=(\d+): com\.venari\.fonema/)?.[1];
ok('its card is among the recent apps', !!task);
sh(`am stack remove ${task}`);
await sleep(2500);
let still = '';
try { still = sh(`pidof ${APP}`); } catch { /* none: pidof says so with an error */ }
ok('swiped away, it ends', still !== old, still || 'gone');
const kept = placeOf();
ok('with its place', !!kept && kept.position > 7001 && kept.position < 7015, kept ?? 'no file');
// a second book whose audio the shared folder has not brought yet
const LATE = '/sdcard/Fonema/late-book';
sh(`mkdir -p ${LATE}`);
{ const b = JSON.parse(readFileSync(join(dir, 'book.json'), 'utf8')), f = join(out, 'late.json'); writeFileSync(f, JSON.stringify({ ...b, id: 'late-book', title: 'A late book', createdAt: 0 })); adb('push', f, `${LATE}/book.json`); }
sh(`cp ${DIR}/words.json ${LATE}/words.json`);
start();
await connect();
await until('the library after that', 'document.querySelector(".s-bk")');
await openBook('A long test book');
await sleep(800);
s = await player();
ok('and opens there again', !!kept && Math.abs(s.position - kept.position) < 1, s.position);
await back();

// ---- a book before its audio
await openBook('A late book');
await until('it says that the audio is not here', 'document.querySelector(".lib-toast")?.textContent.includes("on the phone yet")');
await picture('9-no-audio');
sh(`cp ${DIR}/audio.opus ${LATE}/audio.opus`);
await tap('.s-key.go');
await sleep(2500);
s = await player();
ok('and plays once it is', s.playing && s.position > 0.5 && !(await run('!!document.querySelector(".lib-toast")')), s);
ok('each book has its own place', Math.abs((placeOf()?.position ?? 0) - kept.position) < 1, placeOf() ?? 'no file');

// ---- swiped away while it plays and opened again at once: Android may start the player by itself in between
for (const wait of [1200, 2200]) {
  await run('window.__TAURI_INTERNALS__.invoke("plugin:phone|play")');
  await sleep(500);
  sh('input keyevent 3');
  await sleep(500);
  sh(`am stack remove ${sh('am stack list').match(/taskId=(\d+): com\.venari\.fonema/)?.[1]}`);
  await sleep(wait);
  start();
  await sleep(5000);
  try { await connect(); } catch { /* it closed: said below */ }
  const whole = await run('document.querySelector(".s-lib-app")?.innerText.length > 40').catch(() => false);
  ok(`opened again ${wait} ms after, it stays`, whole);
  if (!whole) { start(); await connect(); }
  await until('the library again', 'document.querySelector(".s-bk")');
  await openBook('A long test book');
}

// ---- a new version (Updates.kt): this same package, offered as 9.9.9 from here, so what changes is when it was installed
const pkg = readFileSync(apk), sha256 = createHash('sha256').update(pkg).digest('hex');
const server = createServer((q, r) => {
  const file = (sum) => JSON.stringify({ version: '9.9.9', files: { x86_64: { url: 'http://10.0.2.2:8123/new.apk', sha256: sum } } });
  r.end(q.url === '/new.apk' ? pkg : file(q.url === '/bad.json' ? '0'.repeat(64) : sha256));
});
await new Promise((r) => server.listen(8123, r));
if (!await reaches('10.0.2.2', 8123)) process.exit(1);
const installed = () => { const s = sh(`dumpsys package ${APP}`); return { at: s.match(/lastUpdateTime=(.+)/)?.[1].trim(), by: s.match(/installerPackageName=(\S+)/)?.[1] }; };
const changed = async (was, ms = 60_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) if (installed().at !== was) return true; return false; };
// a debug package is many times a release's size, and the emulator can take half a minute to get it
const GET = 90_000;
const ask = (cmd, args = {}) => run(`window.__TAURI_INTERNALS__.invoke('plugin:phone|${cmd}', ${JSON.stringify(args)}).then((x) => x ?? 'done', (e) => 'no: ' + (e?.message ?? e))`, GET);
const button = (text) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${text}')`;
await back();
ok('it looks for new versions by itself', /JOB #u0a\d+\/1\b/.test(sh(`dumpsys jobscheduler ${APP}`)));
await ask('update_look', { byHand: true, from: 'http://10.0.2.2:8123/bad.json' });
{ const said = await ask('update_get'); ok('a broken download is refused', /damaged/.test(said), said); }
const look = await ask('update_look', { byHand: true, from: 'http://10.0.2.2:8123/phone.json' });
ok('a newer version is found', look.version === '9.9.9' && !look.alone, look);
await run(`${button('Settings')}.click()`);
await until('Settings', button('Check now'));
await run(`${button('Check now')}.click()`);
await until('the new version is offered', `document.querySelector('.lib-toast')?.textContent.includes('9.9.9')`, GET);
await run(`${button('Update now')}.scrollIntoView({ block: 'center' })`);
await picture('10-new-version');
let was = installed();
await run(`document.querySelector('.lib-toast .btn-primary').click()`);
await sleep(2500);
ok('Android’s own switch opens', /topResumedActivity[^\n]*settings/i.test(sh('dumpsys activity activities')));
await picture('11-switch');
sh(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow`);
sh('input keyevent 4');
const byHand = await changed(was.at);
ok('back from it, the new version installs without a question', byHand, installed());
if (!byHand) await picture('missing-update');
await sleep(2000);
start();
await connect();
await until('it says so after', `document.querySelector('.lib-toast')?.textContent.includes('Updated to')`);
ok('and is where it was', await run('!!document.querySelector(".s-set-app")'));
await picture('12-updated');
// the night: nobody uses it, and Android runs the job. Two installs within 30 s would bring Android's question
await ask('update_look', { byHand: true, from: 'http://10.0.2.2:8123/phone.json' });
sh('input keyevent 3');
await sleep(35_000);
was = installed();
sh(`cmd jobscheduler run -f ${APP} 1`);
ok('while the phone rests it updates by itself', await changed(was.at), installed());
server.close();

// Java's crashes, and those of the parts below it (a thread of the drawing or the sound)
const crash = adb('logcat', '-d', '-s', 'AndroidRuntime:E', 'libc:F').split('\n').filter((l) => /FATAL EXCEPTION|Fatal signal.*venari\.fonema/.test(l));
ok('no crash in the log', !crash.length, crash.join(' | ').slice(0, 1500));
ws.close();
console.log(failed ? `${failed} failed · pictures in ${out}` : `all ok · pictures in ${out}`);
process.exit(failed ? 1 : 0);
