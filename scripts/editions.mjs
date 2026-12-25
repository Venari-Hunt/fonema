// The other edition beside the text in mock mode (docs/mock.md, docs/editions.md): a real mouse and keyboard over DevTools in a
// headless Edge (muted). Adds an edition, follows the voice and Read mode's place, points at and clicks passages, changes and
// removes it; every layout, size and page color. Screenshots of each.
// node scripts/editions.mjs [folder for screenshots] [book id]   (needs `npm run mock` running; FONEMA_URL for another port)
// The book needs an edition.json in its folder: {title, author, words, paras}, as src-tauri/src/editions.rs writes it.
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-editions-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/', BOOK = process.argv[3] ?? 'os-trabalhadores-do-mar';
const PT = process.env.FONEMA_LANG === 'pt-BR';
const { port } = openEdge('editions', AWAKE);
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
  if (d.method === 'Page.screencastFrame') send('Page.screencastFrameAck', { sessionId: d.params.sessionId });
  if (d.method === 'Runtime.exceptionThrown') { const e = d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text; if (!e.includes('transformCallback')) errors.push(e); }
});
const send = (method, params = {}) => new Promise((r, no) => { const n = ++id, late = setTimeout(() => no(new Error(`${method} gave no answer in 10 s`)), 10000); pending.set(n, (d) => { clearTimeout(late); r(d); }); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const until = async (js, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await run(js)) return true; return false; };
const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
const click = async (x, y) => { await move(x, y); for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(300); };
const KEYS = { Escape: 27, Enter: 13, ArrowDown: 40, Tab: 9 };
const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: KEYS[k], ...(type === 'keyDown' && k === 'Enter' && { text: '\r' }) }); await sleep(250); };
const shot = async (name) => writeFileSync(join(out, `${PT ? 'pt-' : ''}${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const size = async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(500); };
const look = async (k, v) => { await run(`(async () => { const u = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/shared/look.ts')); (await import(u)).setLook(${JSON.stringify(k)}, ${JSON.stringify(v)}); })()`); await sleep(700); };
const box = (css) => run(`(() => { const e = document.querySelector(${JSON.stringify(css)}); if (!e) throw new Error('not there: ' + ${JSON.stringify(css)}); const r = e.getClientRects()[0]; return [r.left + Math.min(r.width / 2, 40), r.top + r.height / 2]; })()`);
const press = async (css) => { const [x, y] = await box(css); await click(x, y); };
const open = async (q = '') => { await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(BOOK)}&fresh${q}` }); await sleep(300); if (!await until('document.querySelectorAll(".lines .w").length > 30 && document.querySelector("audio").readyState > 0 && !!document.querySelector(".ln.cur")', 15000)) throw new Error('the book did not open'); await sleep(500); };
const BTN = '.bar-tools > .btn:has(use[href$="i-columns"])', LIT = '.ed-s.on';
const lit = () => run(`[...document.querySelectorAll('${LIT}')].map((e) => e.textContent.trim()).join(' ')`);
const seek = async (s) => { await run(`document.querySelector('audio').currentTime = ${s}`); await sleep(900); };
const time = () => run('document.querySelector("audio").currentTime');
/** How far the middle of the lit passage is from that of the page's own place. */
const off = (place) => run(`(() => { const e = [...document.querySelectorAll('${LIT}')], p = document.querySelector('.page-r').getBoundingClientRect(); return Math.round((e[0].getBoundingClientRect().top + e.at(-1).getBoundingClientRect().bottom) / 2 - p.top - p.height * ${place}) + 0; })()`);
const fits = () => run('(() => { const over = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; const r = [...document.querySelectorAll(".s-top > *, .s-top .bar-tools > *")].filter((e) => !e.querySelector(".bar-tools") && !e.matches(".bar-tools")).map((e) => e.getBoundingClientRect()).filter((x) => x.width); const p = document.querySelector(".ed-panel").getBoundingClientRect(); return p.right <= innerWidth && p.width >= 320 && document.documentElement.scrollWidth <= innerWidth && !r.some((a, i) => r.some((b, j) => j > i && over(a, b))); })()');

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1920, 1080);
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 });
  await open();

  // none yet: it says what it is and takes a file
  await press(BTN); ok('without an edition it offers to add one', await run('!!document.querySelector(".ed-panel .btn-primary")')); await shot('1-none');
  await press('.ed-panel .btn-primary'); ok('it says it reads the file', await until('!!document.querySelector(".ed-panel .mk-empty .arc")', 1000)); await shot('2-reading');
  ok('then the text is there', await until(`!!document.querySelector('${LIT}')`, 30000));

  // beside the voice
  await seek(119.7); let was = await lit();
  ok('the passage beside the voice is lit', !!was); ok('and stands beside it', Math.abs(await off(0.5)) < 40, await off(0.5)); console.log('     ', was.slice(0, 160)); await shot('3-beside');
  await seek(150); ok('it goes on with the voice', (await lit()) !== was); await seek(119.7);

  // the pointer shows the pair in both texts; a click goes there
  const other = await run(`[...document.querySelectorAll('.ed-s')].find((e) => e.compareDocumentPosition([...document.querySelectorAll('${LIT}')].at(-1)) & 2 && e.getBoundingClientRect().top > 0).dataset.b`);
  let p = await box(`[data-b="${other}"]`); await move(p[0], p[1]); await sleep(300);
  ok('pointing at a passage shows it in the book', await run('document.querySelectorAll(".lines .w.peer").length > 0 && document.querySelectorAll(".ed-s.peer").length > 0')); await shot('4-pointing');
  await move(5, 500); await sleep(200); ok('and only while pointing', !(await run('document.querySelector(".peer")')));
  p = await box('.ln.cur .w'); await move(p[0], p[1]); await sleep(300); ok('pointing in the book shows it in the other', await run('document.querySelectorAll(".ed-s.peer").length > 0'));
  await press(`[data-b="${other}"]`); await sleep(700); ok('a click on a passage goes there', (await time()) > 119.8 && await run(`document.querySelector('[data-b="${other}"]').matches('.on')`), await time());

  // the pointer in it: it stays put; away: it follows again
  await seek(119.7); p = await box('.ed-body'); await move(p[0] + 60, p[1]); const top = await run('document.querySelector(".ed-body").scrollTop');
  await seek(170); ok('it never moves under the pointer', Math.abs((await run('document.querySelector(".ed-body").scrollTop')) - top) < 2);
  await move(5, 500); await sleep(900); ok('and catches up when it leaves', Math.abs(await off(0.5)) < 40, await off(0.5));

  // the keys scroll it, and don't move the audio
  await run('document.querySelector(".ed-body").focus()'); const at = await time(), y = await run('document.querySelector(".ed-body").scrollTop');
  await key('ArrowDown'); await key('ArrowDown'); await sleep(400); ok('the arrows scroll it', (await run('document.querySelector(".ed-body").scrollTop')) > y); ok('and leave the audio where it is', Math.abs((await time()) - at) < 0.1);

  // Marks takes its place, and gives it back
  await press('.bar-tools .btn:has(use[href$="i-bookmark"])'); ok('Marks takes its place', await run('!!document.querySelector(".mk-panel") && !document.querySelector(".ed-panel")'));
  await press('.bar-tools .btn:has(use[href$="i-bookmark"])'); ok('and it comes back after', await until('!!document.querySelector(".ed-panel .on")'));

  // every layout, size and look
  await seek(119.7);
  for (const [w, h] of [[1440, 900], [1280, 800], [960, 1032]]) { await size(w, h); await sleep(600); ok(`it fits ${w}×${h}`, await fits()); ok('  still beside the voice', Math.abs(await off(0.5)) < 60, await off(0.5)); await shot(`5-${w}`); }
  await size(1920, 1080); await sleep(400); ok('and a new window size keeps the line in the middle', Math.abs(await run('(() => { const c = document.querySelector(".ln.cur").getBoundingClientRect(), p = document.querySelector(".page-r").getBoundingClientRect(); return (c.top + c.bottom) / 2 - p.top - p.height / 2 + 0; })()')) < 24);
  for (const theme of ['sepia', 'paper']) { await look('page', theme); await shot(`6-${theme}`); }
  await look('page', 'black');
  for (const l of ['book', 'word']) { await look('layout', l); await seek(125); await seek(119.7); ok(`in the ${l} layout`, !!(await lit())); await shot(`7-${l}`); }
  await look('layout', 'lines');
  for (const k of ['sidepanel', 'rail']) { await look(k, false); ok(`with ${k} off`, await fits()); await shot(`8-no-${k}`); await look(k, true); }
  await run('document.querySelector("audio").muted = true; document.querySelector("audio").play()'); await sleep(3000); await shot('9-playing');
  ok('hidden edges leave both texts in place', await run('(() => { const a = document.querySelector(".page-r").getBoundingClientRect(), b = document.querySelector(".ed-panel").getBoundingClientRect(); return a.left >= 0 && a.right <= b.left + 1; })()'));
  await run('document.querySelector("audio").pause()'); await move(600, 600); await sleep(400);

  // Read mode: the place on the page
  await press('.s-top [role="tab"]:nth-of-type(2), .s-modes button:nth-of-type(2)').catch(() => run('[...document.querySelectorAll(".s-top button")].find((b) => /^(Read|Ler)$/.test(b.textContent.trim())).click()')); await sleep(900);
  ok('Read mode', (await run('document.querySelector("[data-screen]").dataset.screen')) === 'read'); was = await lit();
  await run('document.querySelector(".page-r").scrollBy(0, 1500)'); await sleep(1000); ok('it follows the page as it is scrolled', !!was && (await lit()) !== was); await shot('10-read');
  await run('[...document.querySelectorAll(".s-top button")].find((b) => /^(Listen|Ouvir)$/.test(b.textContent.trim())).click()'); await sleep(700);

  // reading from bed has no room for it
  await look('bed', true); ok('reading from bed hides it', await run(`!document.querySelector('.ed-panel') && document.querySelector('${BTN}').disabled`)); await look('bed', false); ok('and it comes back', await until(`!!document.querySelector('${LIT}')`));

  // its menu: another file, or none
  await press('.ed-panel .mk-head .btn'); await shot('11-menu'); await press('.menu-item:has(use[href$="i-trash-2"])'); await sleep(300);
  ok('it can be taken out', await run('!!document.querySelector(".ed-panel .btn-primary")'));
  await press('.ed-panel .mk-head .btn:last-child'); ok('and closed', !(await run('document.querySelector(".ed-panel")')));

  // only keys
  await run(`document.querySelector('${BTN}').focus()`); await key('Tab'); await run(`document.querySelector('${BTN}').focus()`); await key('Enter');
  ok('the keys open it and go in', await run('!!document.activeElement.closest(".ed-panel")'), await run('document.activeElement.outerHTML.slice(0, 160)'));
  await key('Enter'); ok('and add an edition', await until(`!!document.querySelector('${LIT}')`, 30000));

  // a book with one opens beside it at once the next time; one with no text says so
  await send('Page.navigate', { url: `${BASE}?open=${encodeURIComponent(BOOK)}&edition` }); await sleep(500); ok('the next time it is there at once', await until(`!!document.querySelector('${LIT}')`, 30000));
  await send('Page.navigate', { url: `${BASE}?open=the-sign-of-the-four-chapter-2-dramatic-reading&fresh` }); await sleep(500); await until(`!!document.querySelector('${BTN}')`, 15000); await sleep(800);
  await press(BTN); await press('.ed-panel .btn-primary'); ok('a file with no text says so', await until('!!document.querySelector(".ed-say.bad")')); await shot('12-no-text');
  ok('no errors on the page', !errors.length, errors);
} catch (e) { failed++; console.error(e, errors); await shot('failed').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all ok', out);
process.exit(failed ? 1 : 0);
