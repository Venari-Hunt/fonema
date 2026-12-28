// The next part of an audiobook that comes in several, in mock mode (docs/mock.md): real clicks over DevTools in a headless
// Edge (muted). The window that takes one part after another, what the library says while one comes and when it fails, and the
// button that leads on at the end of a chapter.
// node scripts/next-part.mjs [folder for screenshots]   (needs `npm run mock` running, about 20 s; FONEMA_URL for another port)
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-next-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const PT = process.env.FONEMA_LANG === 'pt-BR';
const { port } = openEdge('next', AWAKE);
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
const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const until = async (js, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await run(js)) return true; return false; };
const shot = async (name) => writeFileSync(join(out, `${PT ? 'pt-' : ''}${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const size = async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(300); };
const press = async (css, n = 0) => { await run(`(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${n}]; if (!e) throw new Error('not there: ' + ${JSON.stringify(css)}); e.click(); })()`); await sleep(350); };
const type = async (css, text) => { await run(`(() => { const e = document.querySelector(${JSON.stringify(css)}); e.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`); };
const go = async (query) => { await send('Page.navigate', { url: BASE + query }); ok(`${query} opens`, await until('!!document.querySelector(".s-bk, .lines .w")', 15000)); await sleep(400); };
const text = (css) => run(`[...document.querySelectorAll(${JSON.stringify(css)})].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
const menuOf = async (title) => { await run(`(() => { const e = [...document.querySelectorAll('.s-bk')].find((x) => x.querySelector('b').textContent === ${JSON.stringify(title)}), r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + 20 })); })()`); await sleep(300); };
const item = async (icon) => press(`[role="menuitem"]:has(use[href$="i-${icon}"])`);
/** Words that reach out of their box, or over the next button. */
const spills = (css) => run(`[...document.querySelectorAll(${JSON.stringify(css)})].filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.className + ': ' + e.textContent.slice(0, 40))`);
try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1440, 900);
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 });
  const books = await (await fetch(BASE + 'mock-books/_list')).json();
  // the one the mock gives a part to
  const A = books.find((b) => b.status === 'ready' && !b.textOnly);
  if (!A) throw new Error('no finished book with audio in FONEMA_BOOKS');

  // one part after another
  await go('?fresh&link=ok&adds=99');
  await menuOf(A.title); await shot('1-menu'); await item('volume-2');
  ok('the window names the book', (await text('.dlg h2'))[0]?.includes(A.title), await text('.dlg h2'));
  ok('it asks for nothing the book knows', await run('!document.querySelector(".dlg #lang, .dlg [role=radiogroup], .dlg .two")'));
  await shot('2-window');
  for (const n of [1, 2]) {
    await type('#lnk', `https://a.example/part-${n + 1}.mp3`);
    ok(`part ${n} is found`, await until('!document.querySelector(".dlg .btn-primary").disabled'));
    if (n === 2) await shot('3-second');
    await press('.dlg .btn-primary');
    ok(`part ${n}: the window stays for the one after`, await until(`document.querySelector('.add-parts') && document.querySelector('#lnk')?.value === '' && window.mockAll?.length === ${n}`), [await text('.add-parts'), await run('window.mockAll')]);
  }
  ok('both go to that book, in order', (await run('window.mockAll')).every((b, i) => b.joins === A.id && b.source.endsWith(`part-${i + 2}.mp3`) && b.textFile === ''), await run('window.mockAll'));
  await shot('4-both');
  for (const [w, h] of [[1440, 900], [1024, 640]]) { await size(w, h); ok(`nothing spills at ${w}`, !(await spills('.dlg *')).length, await spills('.dlg *')); }
  await size(1440, 900);
  await press('.dlg .dialog-foot .btn');
  ok('Done closes it', await until('!document.querySelector(".dlg")'));

  // while it comes, and when it can't
  await go('?fresh&coming=next');
  ok('the part is no book of its own', (await run('document.querySelectorAll(".s-bk").length')) === books.length);
  ok('its book’s row says how far', (await text('.s-bk .m.y')).some((x) => x.includes('38%')), await text('.s-bk .m'));
  await shot('5-coming');
  await menuOf(A.title); await shot('6-menu');
  await item('x');
  ok('it can be stopped', await until('!document.querySelector(".s-bk .m.y .arc")'), await text('.s-bk .m.y'));
  await go('?fresh&coming=nextfailed');
  ok('failed: says why, with two ways on', (await run('document.querySelectorAll(".fail-note .fail-go .btn").length')) === 2, await text('.fail-note'));
  await shot('7-failed');

  // the end of a chapter leads on
  const C = books.find((b) => b.chapters.length > 2 && b.status === 'ready');
  if (C) {
    await go(`?fresh&open=${encodeURIComponent(C.id)}`);
    await run('document.querySelectorAll(".s-nav")[1].querySelectorAll("button")[1]?.click()'); await sleep(700);
    const chapter = () => run('document.querySelector(".ch-label, .s-side .s-k")?.innerText ?? ""');
    const last = async () => { for (let i = 0; i < 30 && !(await run(`[...document.querySelectorAll('.part-nav')].some((b) => /Next chapter|Próximo capítulo/.test(b.textContent))`)); i++) await run(`[...document.querySelectorAll('.part-nav')].findLast((b) => /Next part|Próxima parte/.test(b.textContent))?.click()`).then(() => sleep(400)); };
    await last();
    const was = await chapter();
    // lines get their true height as they come on screen
    for (let i = 0; i < 12; i++) { await run('document.querySelector(".page-r").scrollTo({ top: 1e9 })'); await sleep(150); }
    ok('it is at the end of the page', await run('(() => { const b = [...document.querySelectorAll(".part-nav")].at(-1).getBoundingClientRect(); return b.top > 0 && b.bottom < innerHeight; })()')); await shot('8-end');
    const label = (await text('.part-nav')).at(-1);
    ok('the last button names the next chapter', C.chapters.some((c) => c.title && label?.includes(c.title)), label);
    await run(`[...document.querySelectorAll('.part-nav')].at(-1).click()`); await sleep(900);
    ok('it opens it, from its top', (await chapter()) !== was && (await run('document.querySelector(".page-r").scrollTop')) < 5, [was, await chapter()]);
    await shot('9-next');
  }
  ok('no errors', !errors.length, errors);
} catch (e) { failed++; console.log('FAIL', e.message); await shot('error').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all good', out);
process.exit(failed ? 1 : 0);
