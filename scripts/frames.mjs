// What the reader does for each frame while a book plays, in mock mode (docs/mock.md): the time for scripts, styles and layout, taken
// from the browser itself, so it says the same on a PC and, slowed down, about a phone. Drawing on the screen is not in it.
// node scripts/frames.mjs <book id> [seconds] [slower=1]   (needs `npm run mock`; PHONE=1 for the phone's screens, TRACE=1 names what asks for
// it, FIRST='<js>' runs in the page before measuring, to try a change)
import { AWAKE, openEdge } from './edge.mjs';

const [book, secs = '6', slower = '1'] = process.argv.slice(2);
if (!book) { console.error('node scripts/frames.mjs <book id> [seconds] [slower]'); process.exit(1); }
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/', PHONE = !!process.env.PHONE;
const { port } = openEdge('frames', AWAKE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); target = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((t) => t.type === 'page'); }
if (!target) throw new Error('Edge did not start');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };

await send('Page.enable');
// the page's own processor time: what other programs take from it is not counted
await send('Performance.enable', { timeDomain: 'threadTicks' });
await send('Emulation.setDeviceMetricsOverride', PHONE ? { width: 412, height: 839, deviceScaleFactor: 2.625, mobile: true } : { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(book)}${PHONE ? '&phone' : ''}&fresh` });
for (const end = Date.now() + 20000; !(await run('!!document.querySelector(".page-r .w") && !document.querySelector(".s-key.go")?.disabled').catch(() => false));) { if (Date.now() > end) throw new Error('the book did not open'); await sleep(100); }
await sleep(1500);
await run('document.querySelector(".s-key.go").click()');
await sleep(2500);
await send('Emulation.setCPUThrottlingRate', { rate: +slower });
const now = async () => Object.fromEntries((await send('Performance.getMetrics')).result.metrics.map((m) => [m.name, m.value]));
if (process.env.FIRST) await run(process.env.FIRST);
await run('window.drawn = 0; { const f = () => { window.drawn++; requestAnimationFrame(f); }; requestAnimationFrame(f); } 1');
if (process.env.TRACE) { await send('Profiler.enable'); await send('Profiler.start'); }
const a = await now(), f0 = await run('window.drawn'), t0 = Date.now();
await sleep(+secs * 1000);
const b = await now(), frames = (await run('window.drawn')) - f0, took = (Date.now() - t0) / 1000;
const ms = (k) => +(((b[k] - a[k]) / frames) * 1000).toFixed(2), n = (k) => +((b[k] - a[k]) / frames).toFixed(2);
const each = { script: ms('ScriptDuration'), style: ms('RecalcStyleDuration'), layout: ms('LayoutDuration') };
console.log(JSON.stringify({ framesASecond: Math.round(frames / took), msEach: { ...each, all: +(each.script + each.style + each.layout).toFixed(2) }, timesEach: { style: n('RecalcStyleCount'), layout: n('LayoutCount') }, elements: b.Nodes }));
if (process.env.TRACE) {
  const p = (await send('Profiler.stop')).result.profile, self = new Map(), at = new Map(p.nodes.map((x) => [x.id, x]));
  p.samples.forEach((s, i) => { const c = at.get(s).callFrame, k = `${c.functionName || '(none)'} ${c.url.split('/').at(-1).split('?')[0]}:${c.lineNumber + 1}`; self.set(k, (self.get(k) ?? 0) + p.timeDeltas[i] / 1000); });
  for (const [k, v] of [...self].sort((x, y) => y[1] - x[1]).slice(0, 12)) console.log(`${(v / frames).toFixed(2).padStart(7)} ms a frame  ${k}`);
}
await Promise.race([send('Browser.close'), sleep(1000)]);
await sleep(300);
process.exit(0);
