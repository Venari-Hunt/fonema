// Collections in mock mode (docs/mock.md): real keys and clicks over DevTools in a headless Edge (muted). Puts books in
// collections, folds, renames and ungroups them, looks for one, and goes from book to book in the reader; screenshots of each.
// node scripts/collections.mjs [folder for screenshots]   (needs `npm run mock` running and three books or more; FONEMA_URL for another port)
import { openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-collections-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const PT = process.env.FONEMA_LANG === 'pt-BR';
const { port } = openEdge('collections');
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
  if (d.method === 'Runtime.exceptionThrown') { const e = d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text; if (!e.includes('transformCallback')) errors.push(e); }
});
const send = (method, params = {}) => new Promise((r, no) => { const n = ++id, late = setTimeout(() => no(new Error(`${method} gave no answer in 10 s`)), 10000); pending.set(n, (d) => { clearTimeout(late); r(d); }); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const until = async (js, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await run(js)) return true; return false; };
const key = async (k, vk) => { for (const type of [k === 'Enter' ? 'keyDown' : 'rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: vk, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); await sleep(250); };
const type = async (text) => { await send('Input.insertText', { text }); await sleep(150); };
const shot = async (name) => writeFileSync(join(out, `${PT ? 'pt-' : ''}${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const size = async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(300); };
const press = async (css, n = 0) => { await run(`document.querySelectorAll(${JSON.stringify(css)})[${n}].click()`); await sleep(300); };
/** The n-th item of the open menu. */
const pick = (n) => press('[role="menuitem"]', n);
const loose = '.s-list > .s-bk', group = '.s-col';
const menuOf = async (css, n = 0) => { await run(`(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${n}], r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + 20 })); })()`); await sleep(300); };
const PLACE = 'folder';
/** The menu item with an icon: its place in the menu differs from book to book. */
const item = async (icon) => { await run(`(() => { const e = [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.querySelector('use')?.getAttribute('href')?.endsWith('${icon}')); if (!e) throw new Error('no menu item ${icon}'); e.click(); })()`); await sleep(300); };
const groups = () => run(`[...document.querySelectorAll('.s-col')].map((e) => [e.querySelector('b').textContent, e.querySelectorAll('.s-bk').length])`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Words of the top row that reach into the next thing. */
const clash = () => run(`(() => { const r = [...document.querySelectorAll('.s-top .s-nav > *, .s-top .s-find, .s-top .btn')].filter((e) => e.offsetWidth).map((e) => [e.textContent.trim() || e.className, e.getBoundingClientRect().left, e.getBoundingClientRect().right]).sort((a, b) => a[1] - b[1]); return r.filter((x, i) => i && r[i - 1][2] > x[1] + 0.5); })()`);

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1440, 900);
  await send('Page.navigate', { url: `${BASE}?fresh` });
  await until(`document.querySelectorAll('${loose}').length > 2`, 15000);
  const all = await run(`document.querySelectorAll('${loose}').length`);

  await menuOf(loose); await item(PLACE);
  ok('the first collection asks only for a name', await run(`!!document.querySelector('.col-dlg input.input') && !document.querySelector('.col-names')`));
  ok('the name has the focus', await run(`document.activeElement === document.querySelector('.col-dlg input.input')`));
  ok('Save waits for a name', await run(`document.querySelector('.col-dlg .btn-primary').disabled`));
  await type('  My   series '); await shot('1-new'); await key('Enter', 13);
  ok('Enter saves it, spaces tidied', same(await groups(), [['My series', 1]]), await groups());

  await menuOf(loose); await item(PLACE);
  ok('the next book is offered that collection', await run(`document.querySelector('.col-names input').checked`));
  await shot('2-pick'); await press('.col-dlg .btn-primary');
  ok('and joins it', same(await groups(), [['My series', 2]]), await groups());

  await menuOf(loose); await item(PLACE); await press('.col-names input', 1); await type('MY SERIES'); await press('.col-dlg .btn-primary');
  ok('the same name in capitals is the same collection', same(await groups(), [['My series', 3]]), await groups());
  await shot('3-library');

  await press('.s-col-t');
  ok('a collection folds', same(await groups(), [['My series', 0]]) && (await run(`document.querySelector('.s-col-t').getAttribute('aria-expanded')`)) === 'false');
  await run(`document.querySelector('.s-find input').focus()`); await type('my ser');
  ok('finding its name shows its books, folded or not', (await run(`document.querySelectorAll('.s-list > .s-bk').length`)) === 3);
  await key('Escape', 27); await run(`(() => { const e = document.querySelector('.s-find input'); if (e.value) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); } })()`); await sleep(200);
  await press('.s-col-t');

  await press('.s-col-h .btn-icon'); await shot('4-menu'); await pick(0);
  ok('Rename has the old name selected', await run(`(() => { const e = document.querySelector('.col-dlg input.input'); return e.value === 'My series' && e.selectionEnd - e.selectionStart === e.value.length; })()`));
  await type('Another name'); await key('Enter', 13);
  ok('every book takes the new name', same(await groups(), [['Another name', 3]]), await groups());

  const inIt = await run(`[...document.querySelectorAll('.s-col .s-bk b')].map((e) => e.textContent)`);
  for (const [w, h] of [[960, 1032], [1280, 800], [1920, 1080]]) { await size(w, h); await shot(`5-library-${w}`); }
  await size(960, 1032);
  await press('.s-col .s-bk');
  await until(`!!document.querySelector('.s-mates')`);
  for (const w of [960, 1000, 1100, 1280, 1920]) { await size(w, 1032); const c = await clash(); ok(`the top row has room at ${w}`, !c.length, c); }
  await size(960, 1032);
  await press('.s-mates'); await shot('6-reader');
  ok('the title lists the other books', (await run(`document.querySelectorAll('[role="menuitem"]').length`)) === inIt.length - 1);
  const other = await run(`document.querySelector('[role="menuitem"]').textContent.trim()`);
  await pick(0); await sleep(500);
  ok('and opens one', (await run(`document.querySelector('.s-top .s-nav .on').textContent`)) === other, other);

  await press('.s-top .s-nav button'); await until(`!!document.querySelector('.s-col')`);
  await menuOf(`${group} .s-bk`); await item('x');
  ok('a book comes out of it', same(await groups(), [['Another name', 2]]), await groups());
  await press('.s-col-h .btn-icon'); await pick(1);
  ok('Ungroup leaves every book in the library', !(await groups()).length && (await run(`document.querySelectorAll('${loose}').length`)) === all);
  ok('no errors on the page', !errors.length, errors);
} catch (e) { failed++; console.error(e); await shot('failed').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all ok', out);
process.exit(failed ? 1 : 0);
