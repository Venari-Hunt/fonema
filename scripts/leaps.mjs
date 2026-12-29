// Far jumps in mock mode (docs/mock.md): the progress line answers no mouse, finger or key, and a chapter, a search result or a
// far word says where you were, with the way back. node scripts/leaps.mjs <book id>   (a long book; needs `npm run mock` running)
import { writeFileSync } from 'node:fs';
import { AWAKE, openEdge } from './edge.mjs';

const [book, shots] = process.argv.slice(2);
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const { edge, port } = openEdge('leaps', AWAKE);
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
// the phone's sound is no element on the page: the player says the place
const now = () => run(`document.querySelector("audio")?.currentTime ?? document.querySelector("[data-pos]").textContent.split(":").reduce((s, x) => s * 60 + +x, 0)`);
const near = (a, b) => Math.abs(a - b) < 4;
const toast = () => run('document.querySelector(".lib-toast")?.innerText.replace(/\\s+/g, " ") ?? ""');
const goBack = async () => { await run('[...document.querySelectorAll(".lib-toast .btn")].find((b) => b.textContent === "Go back").click(); 1'); await sleep(400); };
const chapter = async (k) => { await run(`(async () => { if (!document.querySelector('.chap')) { document.querySelector('.ph-where').click(); await new Promise((r) => setTimeout(r, 400)); } const c = [...document.querySelectorAll('.chap')]; c.at(${k}).click(); })(); 1`); await sleep(900); };

await send('Page.enable');
for (const phone of [false, true]) {
  const name = phone ? 'phone' : 'pc';
  console.log(name);
  await send('Emulation.setDeviceMetricsOverride', phone ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setTouchEmulationEnabled', { enabled: phone });
  await send('Page.navigate', { url: BASE + '?screen=help' });
  await until('!!document.querySelector(".app")');
  await run(`localStorage.setItem('fonema-mock-look', JSON.stringify({ layout: 'lines', lang: 'en' })); 1`);
  await send('Page.navigate', { url: `${BASE}?${phone ? 'phone&' : ''}open=${encodeURIComponent(book)}` });
  await until('document.querySelectorAll(".lines .w").length > 50 && (document.querySelector("audio")?.readyState ?? 1) > 0');
  await sleep(800);
  const long = await run('+document.querySelector(".s-scrub").getAttribute("aria-valuemax")');
  if (!phone) await run(`document.querySelector('audio').currentTime = ${Math.round(long * 0.31)}; 1`);
  await sleep(700);
  const home = await now();

  const line = JSON.parse(await run(`(() => { const r = document.querySelector('.s-scrub').getBoundingClientRect(); return JSON.stringify([r.x + r.width * 0.8, r.y + r.height / 2]); })()`));
  for (const dy of [-6, 0, 4]) {
    if (phone) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: line[0], y: line[1] + dy }] });
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: line[0] - 60, y: line[1] + dy }] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else for (const [type, x] of [['mousePressed', 0], ['mouseMoved', -60], ['mouseReleased', -60]]) await send('Input.dispatchMouseEvent', { type, x: line[0] + x, y: line[1] + dy, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await sleep(200);
  }
  ok('the progress line answers no touch', near(await now(), home), await now());
  ok('and takes no focus', await run(`(() => { const e = document.querySelector('.s-scrub'); e.focus(); return document.activeElement !== e; })()`));
  ok('it still shows the place', Math.abs(await run(`parseFloat(document.querySelector('[data-done]').style.width)`) - (home / long) * 100) < 0.5);
  await picture(`${name}-line`);

  await chapter(-2);
  ok('a chapter jumps and says where you were', !near(await now(), home) && /^Now at .*You were at .*Go back/.test(await toast()), await toast());
  await picture(`${name}-way-back`);
  await chapter(1);
  await goBack();
  ok('after two jumps, Go back returns to the first place', near(await now(), home), await now());
  ok('and the message is gone', (await toast()) === '');
  if (phone) {
    // while it plays the controls fade, and the tap that brings them back does nothing else: not so on the message
    await run('document.querySelector(".s-key.go").click(); 1');
    await chapter(-2);
    await until('document.querySelector(".app").matches(".playing:not(.awake)")');
    const [x, y] = JSON.parse(await run('(() => { const r = [...document.querySelectorAll(".lib-toast .btn")].find((b) => b.textContent === "Go back").getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()'));
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(500);
    ok('with the controls faded, one tap goes back', Math.abs(await now() - home) < 12, await now());
    await run('document.querySelector(".s-key.go").click(); 1');
  }

  const after = await now();
  await run('[...document.querySelectorAll(".s-key")].find((b) => b.textContent.includes("+15S")).click(); 1');
  await sleep(400);
  ok('15 seconds on says nothing', Math.abs(await now() - after - 15) < 4 && (await toast()) === '', await now());
}
ws.close();
edge.kill();
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
