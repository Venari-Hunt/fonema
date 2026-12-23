// Screenshots of mock mode (docs/mock.md) after clicks, over the Chrome DevTools protocol in a headless Edge (muted).
// node scripts/shot.mjs <url> <out.png> [step ...]   step: click=<css> | wait=<ms> | key=<Key> | eval=<js> | size=<w>x<h>
// Example: node scripts/shot.mjs "http://localhost:1430/?open=<id>" sleep.png "click=[aria-label='Sleep timer']" wait=400
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, out, ...steps] = process.argv.slice(2);
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9300 + Math.floor(Math.random() * 600);
const profile = mkdtempSync(join(tmpdir(), 'fonema-shot-'));
const edge = spawn(EDGE, ['--headless=new', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ }
}
if (!target) { edge.kill(); throw new Error('Edge did not start'); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) console.error(r.result.exceptionDetails.text); return r.result?.result?.value; };

let [w, h] = [1440, 900];
const size = () => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
await size();
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(2500);
for (const s of steps) {
  const [k, ...rest] = s.split('=');
  const v = rest.join('=');
  if (k === 'wait') await sleep(+v);
  else if (k === 'size') { [w, h] = v.split('x').map(Number); await size(); }
  else if (k === 'click') { const ok = await run(`(() => { const e = document.querySelector(${JSON.stringify(v)}); if (!e) return false; e.click(); return true; })()`); if (!ok) console.error('not found:', v); await sleep(300); }
  else if (k === 'key') { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: v, code: v }); await sleep(200); }
  else if (k === 'eval') console.log(await run(v));
}
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
ws.close();
edge.kill();
console.log('saved', out);
