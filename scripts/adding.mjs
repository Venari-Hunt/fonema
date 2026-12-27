// Audio added to a book that has none, in mock mode (docs/mock.md): real clicks over DevTools in a headless Edge (muted). The
// window that asks for it, what the library says while it comes, when it fails and when it is another book's, and the reader
// staying on its line when the audio comes in under it.
// node scripts/adding.mjs [folder for screenshots]   (needs `npm run mock` running, about 30 s; FONEMA_URL for another port;
// FONEMA_BOOKS there holds a book without audio and `<its id>-joined`, the same one with its audio: scripts/adding-books.mjs, docs/mock.md)
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-adding-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const PT = process.env.FONEMA_LANG === 'pt-BR';
const { port } = openEdge('adding', AWAKE);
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
/** The words of the line 30% down the page, where Read mode has the place. */
const line = () => run(`(() => { const p = document.querySelector('.page-r'), y = p.getBoundingClientRect().top + p.clientHeight * 0.3; const l = [...document.querySelectorAll('.ln')].find((e) => { const r = e.getBoundingClientRect(); return r.height && r.top <= y && r.bottom > y; }); return [...(l?.querySelectorAll('.w') ?? [])].map((w) => w.textContent.trim()); })()`);

try {
  await send('Runtime.enable'); await send('Page.enable'); await size(1440, 900);
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 240, everyNthFrame: 1 });
  const books = await (await fetch(BASE + 'mock-books/_list')).json();
  const A = books.find((b) => b.textOnly && books.some((x) => x.id === `${b.id}-joined`));
  if (!A) throw new Error('no book without audio with a -joined one beside it in FONEMA_BOOKS');
  const J = `${A.id}-joined`;

  // asking for it
  await go('?fresh&link=ok&adds');
  await menuOf(A.title); await shot('1-menu'); await item('volume-2');
  const head = (await text('.dlg h2'))[0];
  ok('the window names the book', head.includes(A.title), head);
  ok('it asks for no text and no start', (await run('!document.querySelector(".dlg .drop, .dlg [role=radiogroup]")')));
  await type('#lnk', 'https://a.example/book.mp3');
  ok('a link is found', await until('!document.querySelector(".dlg .btn-primary").disabled'));
  await shot('2-window');
  ok('nothing spills in the window', !(await spills('.dlg *')).length, await spills('.dlg *'));
  await press('.dlg .btn-primary');
  const added = await run('window.mockAdded');
  ok('it goes to that book, whole', added?.joins === A.id && added.waitAll === true && added.textFile === '', added);

  // while it comes
  await go('?fresh&coming');
  const rows = await run('document.querySelectorAll(".s-bk").length');
  ok('the audio is no book of its own', rows === books.length, rows);
  ok('the row and the big book say how far', (await text('.s-bk .m.y')).some((x) => x.includes('38%')) && (await text('.s-meta'))[0].includes('38%'), [await text('.s-bk .m.y'), await text('.s-meta')]);
  ok('so does the engine', (await text('.s-player .run'))[0]?.includes('38%'), await text('.s-player .s-r'));
  await shot('3-coming');
  await menuOf(A.title); await item('x');
  ok('it can be stopped', await until('!document.querySelector(".s-bk .m.y .arc") && !document.querySelector(".fail-note")') && !(await text('.s-meta'))[0].includes('38%'), await text('.s-meta'));

  // when it can't be done
  for (const [how, first] of [['failed', 'retry'], ['unfit', 'apart']]) {
    await go(`?fresh&coming=${how}`);
    ok(`${how}: says why, with two ways on`, (await run('document.querySelectorAll(".fail-note .fail-go .btn").length')) === 2, await text('.fail-note'));
    for (const [w, h] of [[1440, 900], [1024, 640]]) { await size(w, h); ok(`${how}: fits at ${w}`, !(await spills('.fail-note, .fail-note *')).length, await spills('.fail-note, .fail-note *')); await shot(`4-${how}-${w}`); }
    await size(1440, 900);
    if (first === 'apart') {
      await press('.fail-go .btn', 0);
      ok('kept apart it is a book', await until(`document.querySelectorAll('.s-bk').length === ${books.length + 1} && !document.querySelector('.fail-go')`));
    } else {
      await press('.fail-go .btn', 1);
      ok('removed, the text stays', await until(`document.querySelectorAll('.s-bk').length === ${books.length} && !document.querySelector('.fail-note')`));
    }
  }

  // the audio comes in under the open page
  await go(`?fresh&coming&open=${encodeURIComponent(A.id)}`);
  const to = A.marks[Math.floor(A.marks.length / 2)];
  await type('.s-find-book input', to.text.split(' ').slice(0, 5).join(' ')); await until('!!document.querySelector(".hit")');
  await press('.hit'); await sleep(1500);
  const was = await line();
  ok('reading on meanwhile', was.length > 0 && (await run('document.querySelector(".s-reader").dataset.screen')) === 'read');
  await shot('5-before');
  // where the same words are in the audio
  const at = await run(`(async () => { const n = (x) => x.toLowerCase().replace(/[^\\p{L}\\p{N}]/gu, ''), w = await (await fetch('/mock-books/${encodeURIComponent(J)}/words.json')).json(), own = ${JSON.stringify(was)}.map(n).filter(Boolean); const k = w.findIndex((_, i) => own.every((x, j) => n(w[i + j]?.[0] ?? '') === x)); return k < 0 ? -1 : w[k][1]; })()`);
  ok('the line is read in the audio too', at > 0, was);
  await run(`window.mockJoined(${JSON.stringify(J)}, ${at})`);
  ok('it has a player now', await until('document.querySelectorAll(".pl-mid .btn").length === 2 && document.querySelectorAll(".lines .w").length > 30', 15000));
  await sleep(1500);
  const now = await line();
  ok('still reading, on the same line', (await run('document.querySelector(".s-reader").dataset.screen')) === 'read' && now.join(' ') === was.join(' '), [was, now]);
  ok('it says so', (await text('.ready-toast')).length === 1, await text('.toast'));
  ok('nothing plays by itself', await run('document.querySelector("audio")?.paused !== false'));
  await shot('6-after');
  ok('the marks are on the page', await run('document.querySelectorAll(".lines .hl, .lines mark, .lines [data-mark]").length > 0'), 'no mark drawn');
  const place = await run(`window.__TAURI_INTERNALS__.invoke("get_book", { id: ${JSON.stringify(A.id)} }).then((b) => b.position)`);
  ok('the place is the audio’s', Math.abs(place - at) < 0.1, [place, at]);
  await run('document.querySelectorAll(".s-nav")[1].querySelector("button").click()'); await sleep(900);
  ok('it can be listened to', (await run('document.querySelector(".s-reader").dataset.screen')) === 'listen' && (await run('document.querySelector("audio")?.paused !== false')), await run('document.querySelector(".s-reader").dataset.screen'));
  await shot('7-listen');
  ok('no errors', !errors.length, errors);
} catch (e) { failed++; console.log('FAIL', e.message); await shot('error').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all good', out);
process.exit(failed ? 1 : 0);
