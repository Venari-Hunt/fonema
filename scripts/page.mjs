// A page of mock mode for the check scripts: a headless Edge (edge.mjs) driven over DevTools with real keys, and the checks' own score.
import { openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
export const PT = process.env.FONEMA_LANG === 'pt-BR';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const KEYS = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, ' ': 32 };

/** flags: more of Edge's own. */
export async function openPage(name, out = mkdtempSync(join(tmpdir(), `fonema-${name}-`)), flags = []) {
  mkdirSync(out, { recursive: true });
  const { port } = openEdge(name, flags);
  let t;
  for (let i = 0; i < 50 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); } catch { /* starting */ } }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0, failed = 0;
  const pending = new Map(), errors = [];
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') { const e = d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text; if (!e.includes('transformCallback')) errors.push(e); }
  });
  const send = (method, params = {}) => new Promise((r, no) => { const n = ++id, late = setTimeout(() => no(new Error(`${method} gave no answer in 10 s`)), 10000); pending.set(n, (d) => { clearTimeout(late); r(d); }); ws.send(JSON.stringify({ id: n, method, params })); });
  const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(`${r.result.exceptionDetails.exception?.description}\n${js}`); return r.result.result.value; };
  const until = async (js, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await run(js)) return true; return false; };
  const p = {
    out, send, run, until, errors,
    ok: (what, good, more = '') => { if (!good) failed++; console.log(`${good ? 'ok  ' : 'FAIL'} ${what}${good ? '' : ` ${JSON.stringify(more)}`}`); },
    /** The page answers in order: this check, then what it is now when it isn't that. */
    is: async (what, js, want) => { const got = await run(js); p.ok(what, same(got, want), got); },
    key: async (k) => { const vk = KEYS[k]; for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: type === 'keyDown' && k !== 'Enter' && k !== ' ' ? 'rawKeyDown' : type, key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && k === 'Enter' && { text: '\r' }), ...(type === 'keyDown' && k === ' ' && { text: ' ' }) }); await sleep(200); },
    type: async (text) => { await send('Input.insertText', { text }); await sleep(150); },
    shot: async (n) => writeFileSync(join(out, `${PT ? 'pt-' : ''}${n}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')),
    size: async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(250); },
    press: async (css, n = 0) => { await run(`(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${n}]; if (!e) throw new Error('nothing to press: ' + ${JSON.stringify(css)}); e.click(); })()`); await sleep(200); },
    menuOf: async (css, n = 0) => { await run(`(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${n}], r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + 20 })); })()`); await sleep(200); },
    /** The menu item with an icon: its words differ by language. */
    item: async (icon) => { await run(`(() => { const e = [...document.querySelectorAll('.menu-item')].find((x) => x.querySelector('use')?.getAttribute('href')?.endsWith('${icon}')); if (!e) throw new Error('no menu item ${icon}'); e.click(); })()`); await sleep(200); },
    go: async (q, ready) => { await send('Page.navigate', { url: `${BASE}${q}` }); if (!await until(ready, 20000)) throw new Error(`${q} never showed ${ready}`); },
    end: async (e) => { if (e) { failed++; console.error(e); await p.shot('failed').catch(() => {}); } else p.ok('no errors on the page', !errors.length, errors); console.log(failed ? `${failed} failed` : 'all ok', out); process.exit(failed ? 1 : 0); },
  };
  await send('Runtime.enable'); await send('Page.enable'); await p.size(1440, 900);
  return p;
}
