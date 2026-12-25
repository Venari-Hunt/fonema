// Jumps in mock mode (docs/mock.md): after each jump the line in the middle of the page is the one being read, and Read mode
// opens on it. node scripts/jumps.mjs <book id> [how many]   (a long book with voices; needs `npm run mock` running)
import { AWAKE, openEdge } from './edge.mjs';

const [id0, count = '12'] = process.argv.slice(2);
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const { edge, port } = openEdge('jumps', AWAKE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); target = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((t) => t.type === 'page'); }
if (!target) { edge.kill(); throw new Error('Edge did not start'); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const until = async (js) => { for (const end = Date.now() + 20000; Date.now() < end; await sleep(80)) if (await run(js)) return; throw new Error(`never: ${js}`); };

// what is drawn at a height of the page, asked of the screen itself: a rectangle of a line not drawn is a guess
const AT = (part) => `(() => { const p = document.querySelector('.page-r').getBoundingClientRect(), b = document.querySelector('.lines').getBoundingClientRect(); for (let d = 0; d < 90; d += 6) for (const s of [d, -d]) { const l = document.elementFromPoint(b.left + b.width / 2, p.top + p.height * ${part} + s)?.closest('.ln'); if (l) return +l.dataset.t; } return null; })()`;
// or the line being read itself, seen there: in Paragraphs the one in the middle can be some way into the same sentence
const CUR = `(() => { const p = document.querySelector('.page-r').getBoundingClientRect(), c = document.querySelector('.ln.cur'), r = c.getBoundingClientRect(), t = c.querySelector('.w').getBoundingClientRect(); return Math.abs((r.top + r.bottom - p.top - p.bottom) / 2) < 60 && document.elementFromPoint(t.left + 4, t.top + t.height / 2)?.closest('.ln') === c; })()`;
const LOOKS = { lines: { layout: 'lines' }, paragraphs: { layout: 'book' }, bed: { layout: 'lines', bed: true } };
let failed = 0;
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
for (const [name, look] of Object.entries(LOOKS)) {
  await send('Page.navigate', { url: BASE + '?screen=help' });
  await until('!!document.querySelector(".app")');
  await run(`localStorage.setItem('fonema-mock-look', ${JSON.stringify(JSON.stringify({ ...look, lang: 'en' }))}); 1`);
  await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(id0)}` });
  await until('document.querySelectorAll(".lines .w").length > 50 && document.querySelector("audio").readyState > 0');
  await sleep(800);
  const long = await run('document.querySelector("audio").duration');
  const off = [];
  for (let i = 0; i < +count; i++) {
    // two jumps in each place: into it, then far within what is on the page
    const at = (i % 2 ? 420 : 0) + 60 + ((i >> 1) + 0.37) / Math.ceil(+count / 2) * (long - 600);
    await run(`document.querySelector('audio').currentTime = ${at}; 1`);
    await until(`(() => { const c = document.querySelector('.ln.cur'); return c && Math.abs(+c.dataset.t - ${at}) < 25; })()`);
    await sleep(350);
    const [cur, mid] = [await run('+document.querySelector(".ln.cur").dataset.t'), await run(AT(0.5))];
    if ((mid === null || Math.abs(mid - cur) > 8) && !(await run(CUR))) off.push(`${Math.round(at)} s: read ${cur}, on screen ${mid}`);
  }
  // Read mode opens where the voice is
  const mode = (m) => run(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${m}').click(); 1`);
  for (const f of [0.13, 0.219, 0.44, 0.729]) {
    await run(`document.querySelector('audio').currentTime = ${f * long}; 1`);
    await sleep(500);
    await mode('Read');
    await sleep(500);
    const cur = await run('document.querySelector("audio").currentTime'), top = await run(AT(0.3));
    if (top === null || Math.abs(top - cur) > 15) off.push(`Read mode: the voice is at ${Math.round(cur)}, on screen ${top}`);
    await mode('Listen');
    await sleep(200);
  }
  // another layout, paused: the line stays on screen, while listening and in Read mode
  for (const reading of [false, true]) {
    await run(`document.querySelector('audio').currentTime = ${0.37 * long}; 1`);
    await sleep(500);
    if (reading) { await mode('Read'); await sleep(500); }
    for (const l of look.layout === 'book' ? ['lines', 'book'] : ['book', 'lines']) {
      await run(`(async () => { const u = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/shared/look.ts')); (await import(u)).setLook('layout', '${l}'); })()`);
      await sleep(700);
      const cur = await run('document.querySelector("audio").currentTime'), at = await run(AT(reading ? 0.3 : 0.5));
      if ((at === null || Math.abs(at - cur) > 15) && !(!reading && (await run(CUR)))) off.push(`${reading ? 'Read mode, ' : ''}layout ${l}: the voice is at ${Math.round(cur)}, on screen ${at}`);
    }
    if (reading) await mode('Listen');
  }
  if (off.length) failed++;
  console.log(off.length ? `FAIL ${name}: ${off.length} of ${+count + 4}\n  ${off.join('\n  ')}` : `ok   ${name}: ${+count + 4} jumps`);
}
ws.close();
edge.kill();
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
