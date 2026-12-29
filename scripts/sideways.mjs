// The phone turned on its side in mock mode (docs/mock.md): while you listen the layout is the one picked for it, upright the
// usual one is back, with the glow on the same word. node scripts/sideways.mjs <book id> [folder]   (needs `npm run mock` running)
import { writeFileSync } from 'node:fs';
import { AWAKE, openEdge } from './edge.mjs';

const [book, shots] = process.argv.slice(2);
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const { edge, port } = openEdge('sideways', AWAKE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); target = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((t) => t.type === 'page'); }
if (!target) { edge.kill(); throw new Error('Edge did not start'); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0, failed = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const until = async (js) => { for (const end = Date.now() + 20000; Date.now() < end; await sleep(80)) if (await run(js)) return; throw new Error(`never: ${js}`); };
const ok = (what, good, more = '') => { if (!good) failed++; console.log(`${good ? 'ok  ' : 'FAIL'} ${what}${more === '' ? '' : ` · ${more}`}`); };
const picture = async (name) => { if (shots) writeFileSync(`${shots}/${name}.png`, Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64')); };
const turn = async (side, w = 390, h = 844) => {
  const [width, height] = side ? [h, w] : [w, h];
  await send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 2, mobile: true, screenOrientation: side ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } });
  await sleep(500);
};
const layout = () => run('document.documentElement.dataset.layout');
const saved = async () => { await sleep(600); return run('JSON.parse(localStorage.getItem("fonema-mock-look") ?? "{}")'); };
const click = async (css, text) => { await run(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(css)})].find((x) => x.textContent.includes(${JSON.stringify(text ?? '')})); if (!e) throw new Error('not there: ' + ${JSON.stringify(css + ' ' + (text ?? ''))}); e.click(); return 1; })()`); await sleep(350); };
/** the glowing word is on screen, in the middle part of the text's room */
const inSight = () => run(`(() => { const w = document.querySelector('.page-r .w.cw'), p = document.querySelector('.page-r').getBoundingClientRect(); if (!w) return false; const r = w.getBoundingClientRect(), y = (r.top + r.bottom) / 2; return y > p.top + p.height * 0.2 && y < p.top + p.height * 0.8; })()`);
const fits = () => run('document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight');

await send('Page.enable');
await send('Emulation.setTouchEmulationEnabled', { enabled: true });
await turn(false);
await send('Page.navigate', { url: BASE + '?phone&screen=help' });
await until('!!document.querySelector(".app")');
await run(`localStorage.setItem('fonema-mock-look', JSON.stringify({ layout: 'lines', lang: 'en' })); 1`);
await send('Page.navigate', { url: `${BASE}?phone&open=${encodeURIComponent(book)}` });
await until('document.querySelectorAll(".lines .w").length > 50');
await sleep(800);
ok('upright it shows its layout', (await layout()) === 'lines');

await turn(true);
ok('on its side, one word', (await layout()) === 'word' && await run('getComputedStyle(document.querySelector(".rsvp")).display === "grid"'));
ok('nothing is cut', await fits());
ok('nothing is saved by turning', (await saved()).layout === 'lines');
await picture('1-side');
await click('.s-key.go');
await sleep(1500);
const said = () => run('document.querySelector(".rsvp-word").textContent.trim()');
const a = await said(); await sleep(1500);
ok('the words go on', a !== '' && a !== await said());
await click('.s-key.go');
await click('.ph-where');
await run('[...document.querySelectorAll(".chap")].at(-2).click(); 1');
await sleep(900);
await turn(true, 360, 740);
ok('the way back after a jump leaves the word free', await run(`(() => { const t = document.querySelector('.lib-toast').getBoundingClientRect(), w = document.querySelector('.rsvp-word').getBoundingClientRect(); return t.top >= document.querySelector('.ph-top').getBoundingClientRect().bottom && t.bottom <= w.top; })()`));
await picture('1b-side-way-back');
await click('.lib-toast .btn', 'Go back');
await turn(false);
ok('upright again, the usual layout', (await layout()) === 'lines');
ok('with the glow in sight', await inSight());

// the layouts on the side are for the side
await turn(true);
await click('[aria-label="Reading look"]');
ok('the look says what upright shows', await run('/phone on its side. Upright it shows Lines/.test(document.querySelector(".look-panel").innerText)'));
await picture('2-side-look');
await click('.look-layout', 'Paragraphs');
let s = await saved();
ok('a layout picked on the side is for the side', (await layout()) === 'book' && s.layout === 'lines' && s.sideways === 'book', `${s.layout}, ${s.sideways}`);
await click('[aria-label="Close Reading look"]');
ok('with the glow in sight', await inSight());
await picture('3-side-paragraphs');
await turn(false);
ok('and upright stays', (await layout()) === 'lines');
await click('[aria-label="Reading look"]');
ok('upright, the look says nothing of it', await run('!/on its side/.test(document.querySelector(".look-panel").innerText)'));
await click('.look-layout', 'One word');
s = await saved();
ok('a layout picked upright is for upright', s.layout === 'word' && s.sideways === 'book', `${s.layout}, ${s.sideways}`);
await click('.look-layout', 'Lines');
await click('[aria-label="Close Reading look"]');

// Read mode has no voice to follow
await click('.ph-top .s-nav button', 'Read');
await turn(true);
ok('Read mode turns with its own layout', (await layout()) === 'lines');
await turn(false);

// a keyboard or a tablet is no phone on its side
await click('.ph-top .s-nav button', 'Listen');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 360, screenWidth: 390, screenHeight: 844, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'portraitPrimary', angle: 0 } });
await sleep(400);
ok('a low page is not a turned phone', (await layout()) === 'lines');
await turn(true, 800, 1280);
ok('a tablet keeps its layout', (await layout()) === 'lines');

// Settings
await turn(false);
await send('Page.navigate', { url: `${BASE}?phone&screen=settings` });
await until('!!document.querySelector("[aria-label=\'Phone on its side\']")');
ok('Settings has it, with the choice made', (await run('document.querySelector("[aria-label=\'Phone on its side\']").value')) === 'book');
await picture('4-settings');
await run(`(() => { const e = document.querySelector("[aria-label='Phone on its side']"); e.value = 'same'; e.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await saved();
await send('Page.navigate', { url: `${BASE}?phone&open=${encodeURIComponent(book)}` });
await until('document.querySelectorAll(".lines .w").length > 50');
await turn(true);
ok('"Same as upright" changes nothing', (await layout()) === 'lines');
await picture('5-side-same');
ws.close();
edge.kill();
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
