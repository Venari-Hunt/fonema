// Keyboard-only run of every screen in mock mode (docs/mock.md): real Tab, Enter, Esc and arrow keys over DevTools in a
// headless Edge (muted). Checks that every stop is visible and shows its focus, that Esc closes the top layer and that the
// focus comes back. node scripts/keys.mjs [folder for screenshots]   (needs `npm run mock` running)
import { AWAKE, openEdge } from './edge.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'fonema-keys-'));
mkdirSync(out, { recursive: true });
const BASE = process.env.FONEMA_URL ?? 'http://localhost:1430/';
const { edge, port } = openEdge('keys', AWAKE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CODES = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ContextMenu: 93, F10: 121, F11: 122 };
let failed = 0;

// all eight parts at once starve Edge: a tab stops answering, a different one each time (2026-12-24)
const AT_ONCE = 2;
const ANSWER_MS = 30_000;

async function page(tabs, name, query, size = [1440, 900]) {
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  tabs.push(t.id);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); } });
  const send = (method, params = {}) => new Promise((r, no) => {
    const n = ++id;
    const late = setTimeout(() => { pending.delete(n); no(new Error(`${name}: Edge did not answer ${method} in ${ANSWER_MS / 1000} s`)); }, ANSWER_MS);
    pending.set(n, (d) => { clearTimeout(late); r(d); });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const run = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(`${name}: ${r.result.exceptionDetails.exception?.description}`); return r.result.result.value; };
  const key = async (k, shift = false) => {
    const p = { key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: CODES[k], modifiers: shift ? 8 : 0 };
    const text = k === 'Enter' ? '\r' : k === ' ' ? ' ' : undefined;
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...p, text });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    await sleep(40);
  };
  const p = {
    run, key,
    until: async (js, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await run(js)) return true; return false; },
    type: (text) => send('Input.insertText', { text }),
    ok: (what, good, more = '') => { if (!good) failed++; console.log(`${good ? 'ok  ' : 'FAIL'} ${name}: ${what}${good || !more ? '' : ` (${more})`}`); },
    shot: async (n) => { const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(out, `${n}.png`), Buffer.from(s.result.data, 'base64')); },
    here: () => run(`(() => { const e = document.activeElement; return e === document.body ? 'body' : (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 40) || e.className); })()`),
    /** Tabs through the page once; returns the stops and complains about hidden or unmarked ones. */
    walk: async (max = 120) => {
      const stops = [];
      // to the end first, so the pass starts at the top wherever the focus was
      for (let i = 0; i < max; i++) { await key('Tab'); if (await run('document.activeElement === document.body')) break; }
      for (let i = 0; i < max; i++) {
        await key('Tab');
        const look = () => run(`(() => {
          const e = document.activeElement;
          if (e === document.body) return null;
          const again = e.dataset.kseen === '1'; e.dataset.kseen = '1';
          const ring = (x) => { const c = getComputedStyle(x); return c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2; };
          const box = [e, e.nextElementSibling, e.closest('label')].filter(Boolean);
          let op = 1; for (let x = e.closest('label') && e.type !== 'text' ? e.closest('label') : e; x; x = x.parentElement) op *= +getComputedStyle(x).opacity;
          const r = (e.closest('label') || e).getBoundingClientRect();
          return { again, name: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 40) || (e.labels?.[0]?.textContent ?? '').trim() || '', cls: e.tagName + '.' + e.className, ring: box.some(ring),
            seen: op > 0.3 && r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth, modal: !!e.closest('[aria-modal="true"]') };
        })()`);
        let s = await look();
        // a busy PC draws the scroll to the new stop late: only a stop still off screen after a second counts
        for (const end = Date.now() + 1000; s && !s.seen && Date.now() < end;) { await sleep(100); const again = s.again; s = { ...(await look()), again }; }
        if (!s) { if (stops.length) break; continue; }
        if (s.again) break;
        stops.push(s);
      }
      await run(`document.querySelectorAll('[data-kseen]').forEach((e) => delete e.dataset.kseen)`);
      const list = (f) => stops.filter(f).map((s) => s.name || s.cls).join(' | ');
      p.ok(`${stops.length} stops, each with a visible focus`, stops.length > 0 && stops.every((s) => s.ring), list((s) => !s.ring));
      p.ok('every stop is on screen', stops.every((s) => s.seen), list((s) => !s.seen));
      p.ok('every stop has a name', stops.every((s) => s.name), list((s) => !s.name));
      return stops;
    },
  };
  await send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.enable');
  await send('Page.navigate', { url: BASE + query });
  if (!(await p.until(`!!document.querySelector('.app')`))) throw new Error(`${name}: the app did not open`);
  await sleep(800);
  return p;
}

const enc = encodeURIComponent;
const OFF = enc('This PC is offline. Connect to the internet and try again.');
const DISK = enc('Couldn’t copy the file: Espaço insuficiente no disco. (os error 112)');

const runs = {
  library: async (page) => {
    const p = await page('library', '?fresh');
    await p.walk();
    await p.run(`document.querySelector('.s-bk').focus()`);
    await p.key('F10', true);
    if (!(await p.run(`!!document.querySelector('.menu')`))) await p.key('ContextMenu');
    p.ok('the Menu key opens a book’s menu', await p.run(`!!document.querySelector('.menu')`));
    await p.key('ArrowUp');
    await p.key('Enter');
    p.ok('Remove asks first', await p.run(`!!document.querySelector('dialog[open]')`));
    await p.key('Escape');
    await sleep(200);
    p.ok('Esc closes it and the book has the focus again', await p.run(`!document.querySelector('dialog[open]') && document.activeElement.classList.contains('s-bk')`), await p.here());
  },
  order: async (page) => {
    const p = await page('library order', '?fresh&shelf');
    await p.walk();
    await p.run(`document.querySelector('.s-sort').focus()`);
    await p.key('Enter');
    p.ok('Enter opens the order menu, on an item', await p.run(`document.activeElement.closest('.menu') !== null`), await p.here());
    await p.key('Escape');
    p.ok('Esc closes it and gives the focus back', await p.run(`!document.querySelector('.menu') && document.activeElement.classList.contains('s-sort')`), await p.here());
  },
  diary: async (page) => {
    const p = await page('diary', '?fresh&shelf&diary&screen=diary');
    await p.walk();
    await p.run(`document.querySelectorAll('.d-in .btn')[1].focus()`);
    await p.key('Enter');
    p.ok('Enter opens the review, on its text', await p.run(`document.activeElement.matches('.rev-dlg textarea')`), await p.here());
    const stops = await p.walk();
    p.ok('Tab never leaves the window', stops.every((s) => s.modal), stops.filter((s) => !s.modal).map((s) => s.name).join(' | '));
    await p.key('Escape');
    p.ok('Esc closes it and gives the focus back', await p.run(`!document.querySelector('dialog[open]') && document.activeElement === document.querySelectorAll('.d-in .btn')[1]`), await p.here());
    const b = await page('a book’s stars', '?fresh&shelf&diary');
    await b.walk();
  },
  many: async (page) => {
    const p = await page('many files', '?fresh&shelf=Pride&many&adds');
    await p.run(`document.querySelector('.s-add').focus()`);
    await p.run(`window.mockDrop(['D:\\\\Audiobooks'])`);
    p.ok('the list opens', await p.until(`document.querySelectorAll('.many > li').length > 1`));
    const stops = await p.walk();
    p.ok('Tab never leaves the window', stops.every((s) => s.modal), stops.filter((s) => !s.modal).map((s) => s.name).join(' | '));
    await p.run(`document.querySelector('.mb-ask .btn').focus()`);
    await p.key('Enter');
    p.ok('an answer keeps the focus in the window', await p.run(`document.querySelector('.dlg').contains(document.activeElement)`), await p.here());
    await p.walk();
    await p.run(`document.querySelectorAll('.mb-in .btn')[1].focus()`);
    await p.key('Enter');
    await p.key('Escape');
    p.ok('Esc closes the join menu and its button has the focus', await p.run(`!document.querySelector('.menu') && document.activeElement === document.querySelectorAll('.mb-in .btn')[1]`), await p.here());
    await p.run(`document.querySelectorAll('.mb-in .btn')[0].focus()`);
    await p.key('Enter');
    p.ok('taking a book apart keeps the focus in the window', await p.run(`document.querySelector('.dlg').contains(document.activeElement)`), await p.here());
    await p.key('Escape');
    p.ok('Esc closes the window', await p.run(`!document.querySelector('.overlay')`), await p.here());
  },
  add: async (page) => {
    const p = await page('add book offline', `?fresh&link=${OFF}`);
    await p.run(`document.querySelector('.s-add').focus()`);
    await p.key('Enter');
    p.ok('opens on the link field', await p.run(`document.activeElement.id === 'lnk'`), await p.here());
    await p.type('https://youtu.be/abc');
    p.ok('says it is offline', await p.until(`document.querySelector('.alert-title')?.textContent === 'You’re offline'`));
    await p.shot('add-offline');
    const stops = await p.walk();
    p.ok('Tab never leaves the dialog', stops.every((s) => s.modal), stops.filter((s) => !s.modal).map((s) => s.name).join(' | '));
    await p.run(`document.querySelector('[role="radio"][tabindex="0"]').focus()`);
    await p.key('ArrowDown');
    p.ok('arrows move the choice', await p.run(`document.activeElement.getAttribute('aria-checked') === 'true' && document.activeElement.textContent.startsWith('Wait')`), await p.here());
    const asked = await p.run('window.mockProbes');
    await p.run(`window.dispatchEvent(new Event('online'))`);
    p.ok('looks the link up again when back online', await p.until(`window.mockProbes === ${asked + 1}`, 3000));
    await p.key('Escape');
    p.ok('Esc closes it and Add book has the focus again', await p.run(`!document.querySelector('.overlay') && document.activeElement.classList.contains('s-add')`), await p.here());
  },
  podcast: async (page) => {
    const p = await page('podcast', '?fresh&show&adds=2');
    await p.run(`document.querySelector('.s-add').focus()`);
    await p.key('Enter');
    await p.type('planet money');
    p.ok('a name offers to look for podcasts, and hides the options', await p.until(`document.querySelector('.eps-ask')?.textContent.includes('planet money') && !document.querySelector('#lang')`));
    await p.walk();
    await p.run(`document.querySelector('#lnk').focus()`);
    await p.key('Enter');
    p.ok('Enter finds them, on the first one', await p.until(`document.activeElement.classList.contains('show')`), await p.here());
    await p.key('Enter');
    p.ok('it opens on the find box', await p.until(`!!document.activeElement.closest('.eps-find')`), await p.here());
    await p.shot('podcast-episodes');
    await p.type('gift');
    p.ok('the find box narrows the list', await p.until(`document.querySelector('.eps-n').textContent === '8 of 40'`), await p.run(`document.querySelector('.eps-n').textContent`));
    await p.key('Tab');
    await p.key(' ');
    await p.key('Tab');
    await p.key(' ');
    p.ok('Space ticks', await p.run(`document.querySelector('.foot-say').textContent.startsWith('2 episodes · ')`), await p.run(`document.querySelector('.foot-say').textContent`));
    await p.run(`document.querySelector('.dialog-foot .btn-primary').focus()`);
    await p.key('Enter');
    p.ok('Next folds the list, on Change episodes', await p.until(`document.activeElement.textContent.includes('Change episodes')`), await p.here());
    p.ok('several take no book text', await p.run(`!document.querySelector('.drop') && document.querySelector('.dialog-foot .btn-primary').textContent.includes('Add 2')`));
    await p.walk();
    await p.run(`document.querySelector('.dialog-foot .btn-primary').focus()`);
    await p.key('Enter');
    // the mock's second add fails: the first stays added, the other can go again
    p.ok('the one that failed is left', await p.until(`document.querySelector('.alert-body')?.textContent.includes('The disk is full') && document.querySelector('.dialog-foot .btn-primary').textContent.includes('Add and')`));
    await p.shot('podcast-half-added');
    await p.run(`document.querySelector('.alert-actions .btn').focus()`);
    await p.key('Enter');
    p.ok('Try again adds only that one', await p.until(`!document.querySelector('.overlay')`) && await p.run(`window.mockAll.length === 3 && window.mockAll[1].source === window.mockAll[2].source && window.mockAll.every((b) => b.ext === 'mp3' && b.author === 'Planet Money')`), await p.run('JSON.stringify(window.mockAll?.map((b) => b.source))'));
    const n = await page('podcast, narrow', '?fresh&show=book&adds', [960, 700]);
    await n.run(`document.querySelector('.s-add').click()`);
    await sleep(100);
    await n.type('librivox.org/rss/52');
    p.ok('a book in parts comes as one book, on Pick parts', await n.until(`document.activeElement.textContent.includes('Pick parts') && document.querySelector('.found .list-sub').textContent.endsWith('57 chapters')`), await n.here());
    p.ok('and takes a book text', await n.run(`!!document.querySelector('.drop') && !document.querySelector('.dialog-foot .btn-primary').disabled`));
    await n.walk();
    await n.shot('podcast-whole-960');
    await n.run(`document.querySelector('.found .btn').focus()`);
    await n.key('Enter');
    p.ok('a book’s parts, in a low window', await n.until(`document.querySelector('.found .list-sub')?.textContent.includes('57 parts, in book order')`));
    p.ok('the list stays above the buttons', await n.run(`(() => { const l = document.querySelector('.eps-list').getBoundingClientRect(), f = document.querySelector('.dialog-foot').getBoundingClientRect(); return l.height > 90 && l.bottom <= f.top + 1; })()`));
    await n.shot('podcast-book-960');
    await n.run(`document.querySelector('.ep input').focus()`);
    await n.key(' ');
    await n.run(`document.querySelector('.fd-acts .btn').focus()`);
    await n.key('Enter');
    p.ok('Whole book goes back, without the ticks', await n.until(`document.activeElement.textContent.includes('Pick parts') && document.querySelector('.dialog-foot .btn-primary').textContent.trim() === 'Add and transcribe'`), await n.here());
    await n.run(`document.querySelector('.dialog-foot .btn-primary').focus()`);
    await n.key('Enter');
    p.ok('it is added once, with all its parts', await n.until(`!document.querySelector('.overlay')`) && await n.run(`window.mockAll.length === 1 && window.mockAdded.parts.length === 57 && window.mockAdded.chapters.length === 57 && window.mockAdded.author === 'Honoré de Balzac'`));
    await n.run(`document.querySelector('.s-add').click()`);
    await sleep(100);
    await n.type('two brides');
    await n.key('Enter');
    await n.until(`document.activeElement.classList.contains('show')`);
    await n.key('Enter');
    await n.until(`document.activeElement.textContent.includes('Pick parts')`);
    await n.key('Enter');
    p.ok('found by name, both ways back fit', await n.until(`document.querySelectorAll('.fd-acts .btn').length === 2`) && await n.run(`(() => { const d = document.querySelector('.dlg'); return document.querySelector('.fd-acts').getBoundingClientRect().right <= d.getBoundingClientRect().right - 16 && document.querySelector('.found .list-title').clientWidth > 120; })()`));
    await n.shot('podcast-book-by-name');
    await n.key('Escape');
    p.ok('Esc closes it', await n.run(`!document.querySelector('.overlay')`));
  },
  addFails: async (page) => {
    const p = await page('add book fails', '?fresh&link=ok');
    await p.run(`document.querySelector('.s-add').click()`);
    await sleep(100);
    await p.type('https://youtu.be/abc');
    await p.until(`!!document.querySelector('.found:not(:has(.arc))')`);
    await p.run(`document.querySelector('.dialog-foot .btn-primary').click()`);
    p.ok('plain words, keeps what was typed', await p.until(`document.querySelector('.alert-body')?.textContent.includes('The disk is full') && document.getElementById('lnk').value !== ''`));
    await p.shot('add-disk-full');
    await p.key('F11');
    await p.run(`document.querySelector('.dialog-foot .btn').focus()`);
    await p.key('Escape');
    p.ok('Esc closes the dialog, not full screen', await p.run(`!document.querySelector('.overlay') && document.documentElement.dataset.fs === 'on'`));
  },
  failed: async (page) => {
    const p = await page('failed books', `?fresh&fail=${DISK}`);
    p.ok('no raw error on the page', await p.run(`!document.body.innerText.includes('os error') && document.body.innerText.includes('The disk is full')`));
    await p.shot('library-failed');
    await p.run(`document.querySelector('.fail-note .retry').focus()`);
    await p.key('Enter');
    p.ok('Try again puts it back in the queue', await p.run(`(window.mockCalls ?? []).some((c) => c.retry)`));
    const n = await page('failed books, narrow', `?fresh&fail=${DISK}`, [960, 1032]);
    await n.shot('library-failed-960');
  },
  failedReader: async (page) => {
    const p = await page('failed book in the reader', `?fresh&fail=${DISK}`);
    await p.run(`document.querySelector('.s-bk:has(.bad)').click()`);
    await sleep(1200);
    await p.shot('reader-failed');
    p.ok('Try again is there', await p.run(`document.querySelectorAll('.retry').length > 0`));
    await p.run(`document.querySelector('.s-nav button').click()`);
    await sleep(400);
    await p.shot('library-failed-hero');
  },
  reader: async (page) => {
    const id = await (await fetch(BASE + 'mock-books/_list')).json().then((b) => b.find((x) => /bohemia/i.test(x.id))?.id ?? b[0].id);
    const p = await page('reader', `?fresh&open=${enc(id)}`);
    await p.until(`!!document.querySelector('.ln')`);
    if (await p.run(`!!document.querySelector('.overlay')`)) await p.key('Escape');
    await sleep(300);
    p.ok('the page has the focus', await p.run(`document.activeElement.classList.contains('page-r')`), await p.here());
    await p.key(' ');
    await sleep(600);
    p.ok('Space plays and keeps following', await p.run(`!document.querySelector('audio').paused && !document.querySelector('.back-now')`));
    await p.key(' ');
    await p.key('F10', true);
    if (!(await p.run(`!!document.querySelector('.menu')`))) await p.key('ContextMenu');
    p.ok('the Menu key opens the line’s menu', await p.run(`document.querySelector('.menu')?.textContent.includes('Bookmark this line') ?? false`));
    await p.shot('reader-menu');
    await p.key('Escape');
    p.ok('Esc gives the page the focus back', await p.run(`!document.querySelector('.menu') && document.activeElement.classList.contains('page-r')`), await p.here());
    p.ok('the progress line takes no focus', await p.run(`document.querySelector('.s-scrub').tabIndex`) === -1);
    for (const label of ['Reading look', 'Sleep timer']) {
      await p.run(`document.querySelector('button[aria-label="${label}"]').focus()`);
      await p.key('Enter');
      await p.key('Tab');
      const inside = await p.run(`!!document.activeElement.closest('.sleep-pop')`);
      await p.key('Escape');
      p.ok(`${label}: Tab goes in, Esc comes back`, inside && (await p.run(`!document.querySelector('.sleep-pop') && document.activeElement.getAttribute('aria-label') === '${label}'`)), await p.here());
    }
    await p.run(`document.querySelector('button[aria-label="Marks"]').focus()`);
    await p.key('Enter');
    p.ok('Marks: the keys go on in the panel', await p.until(`!!document.activeElement.closest('.mk-panel')`, 2000), await p.here());
    await p.walk(160);
    await p.run(`document.querySelector('.mk-panel button').focus()`);
    await p.key('Escape');
    p.ok('Marks: Esc closes it and comes back', await p.until(`!document.querySelector('.mk-panel') && document.activeElement.getAttribute('aria-label') === 'Marks'`, 2000), await p.here());
    await p.walk(160);
  },
  goPage: async (page) => {
    // a book whose EPUB has printed pages, in the default folder: Dune
    let book, pages;
    for (const b of await (await fetch(BASE + 'mock-books/_list')).json()) {
      pages = (await (await fetch(`${BASE}mock-books/${enc(b.id)}/words.guessed.json`)).json().catch(() => null))?.pages?.filter((x) => /^\d+$/.test(x[1])) ?? [];
      if (pages.length > 100) { book = b; break; }
    }
    if (!book) { console.log('skip go to page: no book with printed pages in the books folder'); return; }
    const far = pages[Math.floor(pages.length * 0.7)][1], last = pages[pages.length - 1][1];
    const gap = pages.find((x, i) => i && +x[1] > +pages[i - 1][1] + 1);
    // the line at the page's first word (or, in Read, the next one) stands inside the text's view
    const farAt = pages.find((x) => x[1] === far)[0];
    const onScreen = (i) => `(() => { const v = document.querySelector('.page-r').getBoundingClientRect(), e = document.querySelector('.w[data-i="${i}"], [data-i="${i}"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; })()`;
    const p = await page('go to page', `?fresh&open=${enc(book.id)}`);
    const number = () => p.run(`document.querySelector('.s-page-no')?.textContent.split(' /')[0] ?? ''`);
    const shows = (n) => p.until(`document.querySelector('.s-page-no')?.textContent.split(' /')[0] === '${n}'`, 6000);
    const to = async (typed) => { await p.run(`document.querySelector('.s-page-no').focus()`); await p.key('Enter'); await sleep(60); await p.type(typed); await p.key('Enter'); };
    for (const mode of ['Listen', 'Read']) {
      await p.until(`!!document.querySelector('.ln, .bk-page') && !!document.querySelector('.s-page-no')`);
      if (mode === 'Read') { await p.run(`document.querySelector('.s-nav [title="Read"]').click()`); await sleep(700); }
      const was = await number();
      await p.run(`document.querySelector('.s-page-no').focus()`);
      await p.key('Enter');
      await sleep(60);
      p.ok(`${mode}: Enter on the number opens a field with the page picked`, await p.run(`(() => { const e = document.activeElement; return e.className === 's-page-in' && e.value === '${was}' && e.selectionEnd - e.selectionStart === e.value.length; })()`), await p.here());
      await p.key('Escape');
      await sleep(60);
      p.ok(`${mode}: Esc gives the number the focus back`, await p.run(`document.activeElement.className === 's-page-no'`), await p.here());
      await to(String(+last + 100));
      p.ok(`${mode}: a page the book doesn’t have says which it has`, await p.until(`document.querySelector('.s-page-say')?.textContent.includes('to ${last}') && document.activeElement.className === 's-page-in'`, 2000));
      await p.shot(`page-${mode}-none`);
      await p.type(far);
      await p.key('Enter');
      p.ok(`${mode}: goes to page ${far}`, await shows(far), await number());
      p.ok(`${mode}: the text on screen is that page`, await p.until(onScreen(farAt), 2000));
      p.ok(`${mode}: says so, and the text has the keys`, await p.run(`document.querySelector('.toast-title')?.textContent === 'At page ${far}' && document.activeElement.classList.contains('page-r')`), await p.here());
      await p.shot(`page-${mode}-there`);
      await p.run(`[...document.querySelectorAll('.toast .btn')].find((b) => b.textContent === 'Go back').click()`);
      p.ok(`${mode}: Go back returns to page ${was}`, await shows(was), await number());
    }
    // still in Read mode, far from the audio
    await p.run(`[...document.querySelectorAll('.chap')].at(-3).click()`);
    await sleep(500);
    p.ok('Read: a chapter picked in the list stays open', await p.run(`[...document.querySelectorAll('.chap')].at(-3).classList.contains('cur')`));
    p.ok('Read: the chapter time is the place on the page, not the audio', await p.run(`(() => { const [a, b] = document.querySelector('.s-side div b').textContent.split(' / ').map((t) => t.split(':').reduce((s, x) => s * 60 + +x, 0)); return a <= b; })()`), await p.run(`document.querySelector('.s-side div b').textContent`));
    if (gap) {
      const none = String(+gap[1] - 1), before = pages.findLast((x) => +x[1] < +none)[1];
      await to(none);
      p.ok(`page ${none}, not in the audio, goes to ${before} and says why`, (await shows(before)) && (await p.run(`document.querySelector('.toast').textContent.includes('Page ${none} isn’t in the audio')`)), await number());
      await p.shot('page-gap');
    }
    await p.run(`document.querySelector('.toast-close')?.click(); document.querySelector('button[aria-label="Marks"]').click()`);
    await sleep(300);
    await p.run(`document.querySelector('.s-page-no').click()`);
    await sleep(60);
    await p.key('Escape');
    p.ok('Esc closes the field, not the Marks panel', await p.run(`!document.querySelector('.s-page-in') && !!document.querySelector('.mk-panel')`));
  },
  intro: async (page) => {
    const p = await page('intro', '?fresh&empty&intro&adds&link=ok&setup=failed');
    const h1 = () => p.run(`document.querySelector('.in-step h1').textContent`);
    const press = (sel) => p.run(`document.querySelector('${sel}').click()`);
    p.ok('opens by itself on a new PC, on its title', await p.run(`document.activeElement === document.querySelector('.in-step h1')`), await p.here());
    await p.key(' ');
    p.ok('Space plays the sample and lights its words', await p.until(`!document.querySelector('audio').paused && !!document.querySelector('.w.cw')`));
    await p.run(`document.querySelectorAll('.w')[25].click()`);
    p.ok('a word jumps there', await p.run(`document.querySelector('audio').currentTime > 8`), String(await p.run(`document.querySelector('audio').currentTime`)));
    await p.run(`document.querySelector('.in-try input').focus()`);
    await p.key('End');
    p.ok('the text size changes, and all three are ticked', await p.run(`getComputedStyle(document.documentElement).getPropertyValue('--read-size') === '48px' && document.querySelectorAll('.in-try .icon').length === 3`));
    await p.shot('intro-1-big');
    await p.key('Home');
    await p.walk();
    await p.run(`document.querySelector('.in-setup').focus()`);
    await p.key('Enter');
    p.ok('setup shows its parts with Try again', await p.run(`document.querySelector('.in-parts')?.textContent.includes('Try again') ?? false`));
    await p.shot('intro-setup-failed');
    await p.key('Escape');
    p.ok('Esc closes them and gives the focus back', await p.run(`!document.querySelector('.in-parts') && document.activeElement.classList.contains('in-setup')`), await p.here());
    await press('.in-go .btn:last-child');
    await sleep(200);
    p.ok('Next opens the book screen on its title', (await h1()) === 'Add your first book' && (await p.run(`document.activeElement.tagName === 'H1'`)), await p.here());
    await press('.in-form .s-bk');
    p.ok('a free book is found with its own title', await p.until(`document.querySelector('.found .list-title')?.textContent === 'The Time Machine'`));
    // the screen's fade-in must be over: a stop still at opacity 0 counts as hidden
    await p.until(`document.getAnimations().every((a) => a.playState !== 'running' || !a.effect.target?.closest?.('.in-step'))`);
    await p.walk();
    await p.shot('intro-2');
    await press('.in-go .btn:last-child');
    await sleep(200);
    p.ok('then its text', (await h1()) === 'Give it the book’s text');
    await p.walk();
    await p.shot('intro-3');
    await press('.in-go .btn:last-child');
    p.ok('Add and transcribe adds it and opens the library', await p.until(`!!document.querySelector('.s-lib') && window.mockAdded?.title === 'The Time Machine' && window.mockAdded.source.includes('timemachine')`));

    const f = await page('intro, add fails', '?fresh&empty&intro&link=ok');
    await f.run(`document.querySelectorAll('.s-nav button')[1].click()`);
    await sleep(200);
    await f.run(`document.querySelector('.in-form .s-bk').click()`);
    await f.until(`!!document.querySelector('.found:not(:has(.arc))')`);
    await f.run(`document.querySelectorAll('.s-nav button')[2].click()`);
    await sleep(200);
    await f.run(`document.querySelector('.in-go .btn-primary').click()`);
    f.ok('goes back to the book and says why', await f.until(`document.querySelector('.alert-title')?.textContent === 'Couldn’t add the book' && !!document.querySelector('.found')`));

    const n = await page('intro without an NVIDIA card', '?fresh&empty&intro&setup=nogpu', [960, 1032]);
    await n.shot('intro-1-960');
    p.ok('two screens only', (await n.run(`document.querySelectorAll('.s-nav button').length`)) === 2);
    await n.run(`document.querySelectorAll('.s-nav button')[1].click()`);
    await sleep(300);
    p.ok('says so plainly', (await n.run(`document.querySelector('.in-step h1').textContent`)) === 'This PC can’t transcribe');
    await n.walk();
    await n.shot('intro-nogpu-960');

    const r = await page('replay', '?fresh&screen=help');
    await r.run(`[...document.querySelectorAll('.list-row')].find((x) => x.textContent.startsWith('First-run intro')).querySelector('button').click()`);
    r.ok('Help replays it', await r.until(`!!document.querySelector('.in-step')`));
    await r.run(`document.querySelector('.in-skip').click()`);
    r.ok('Skip opens the library', await r.until(`!!document.querySelector('.s-lib')`));
    const e = await page('empty library later', '?fresh&empty');
    e.ok('no intro once it was done', await e.run(`!document.querySelector('.in-step') && !!document.querySelector('.empty-lib')`));
  },
  settings: async (page) => {
    const p = await page('settings', '?fresh&screen=settings');
    await p.walk(220);
    const bug = async (lang) => {
      await p.run(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${lang}').click()`);
      await sleep(200);
      return p.run(`document.querySelector('.bug-btn').title + ' / ' + [...document.querySelectorAll('body > div')].map((d) => d.shadowRoot?.querySelector('.bug-report h2')?.textContent).filter(Boolean).join()`);
    };
    const said = [await bug('Português'), await bug('English')];
    p.ok('the bug button and its form follow the language', said.join('|') === 'Relatar um problema / O que deu errado?|Report a problem / What went wrong?', said.join('|'));
  },
  replaced: async (page) => {
    // the book Resume opens; the made-up words stand at its place
    const [b] = (await (await fetch(BASE + 'mock-books/_list')).json()).sort((x, y) => (y.openedAt ?? 0) - (x.openedAt ?? 0));
    const p = await page('words replaced while they load', '?fresh');
    await p.until(`!!document.querySelector('.s-resume')`);
    // the first answer is the old text and comes after the news that it was replaced, before the new one
    await p.run(`(() => {
      const I = window.__TAURI_INTERNALS__, real = I.invoke, wait = (ms) => new Promise((r) => setTimeout(r, ms));
      let n = 0;
      I.invoke = async (cmd, a, o) => {
        if (cmd !== 'get_words') return real(cmd, a, o);
        const words = (w, k) => Array.from({ length: k }, (_, i) => [w + i, ${b.position ?? 0} + i * 0.4, ${b.position ?? 0} + i * 0.4 + 0.3, 0]).slice(a.from);
        if (n++) { await wait(700); return words('new', 90); }
        setTimeout(() => real('plugin:event|emit', { event: 'words-reset', payload: a.id }), 100);
        await wait(400);
        return words('old', 60);
      };
      document.querySelector('.s-resume').click();
    })()`);
    p.ok('the new text comes', await p.until(`document.querySelector('.ln')?.textContent.includes('new')`));
    const left = await p.run(`[...document.querySelectorAll('.w[data-i]')].filter((w) => w.textContent.startsWith('old')).length`);
    p.ok('no word of the old text stays', left === 0, `${left} old words`);
  },
  help: async (page) => {
    const p = await page('help', '?fresh&screen=help');
    const press = (text) => p.run(`[...document.querySelectorAll('.hp-foot .btn')].find((b) => b.textContent.includes('${text}')).click()`);
    await p.walk(160);
    await p.run(`document.querySelector('.hp-tab').focus()`);
    for (const k of ['ArrowDown', 'End', 'ArrowDown', 'ArrowUp']) await p.key(k);
    p.ok('the arrows go around the How to tabs', await p.run(`document.activeElement.getAttribute('aria-selected') === 'true' && document.activeElement.textContent === 'Name the voices' && document.querySelector('.hp-say').textContent.includes('rename')`), await p.here());
    await p.shot('help');
    const form = `[...document.querySelectorAll('body > div')].map((d) => d.shadowRoot?.querySelector('.bug-report')).find(Boolean)`;
    await p.run(`[...document.querySelectorAll('.list-row .btn')].find((b) => b.textContent.includes('Report a problem')).click()`);
    p.ok('Report a problem opens the form, ready to type', await p.until(`!!${form} && !${form}.hidden && ${form}.getRootNode().activeElement === ${form}.querySelector('.words')`, 3000));
    await p.type('Why?');
    await p.key('?');
    p.ok('? while typing opens nothing', await p.run(`!document.querySelector('dialog[open]')`));
    p.ok('it lists the version, the PC, the screen and the log', await p.until(`['0.0.0-mock', 'Windows 11 (26300)', 'Help', 'The last'].every((t) => ${form}.querySelector('dl').textContent.includes(t))`, 2000), await p.run(`${form}.querySelector('dl').textContent`));
    await sleep(300);
    await p.shot('help-report');
    await p.key('Escape');
    p.ok('Esc closes it, the words stay', await p.run(`${form}.hidden && ${form}.querySelector('.words').value.startsWith('Why?')`));
    const url = await p.run('location.href');
    await p.run(`document.querySelector('.hp-cred a').click()`);
    p.ok('a credit opens in the browser, never in the app', (await p.run('location.href')) === url && (await p.run('window.mockLink')).includes('huggingface.co'));
    const n0 = await p.run(`document.querySelectorAll('.hp-new').length`);
    for (let i = 0; i < 200 && await p.run(`!!document.querySelector('.hp-foot .btn')`); i++) { await press('Show'); await sleep(20); }
    p.ok('Show older reaches the first entry', (await p.run(`document.querySelectorAll('.hp-new').length`)) > n0 && (await p.run(`!document.querySelector('.hp-foot .btn')`)));
    await p.run(`document.querySelectorAll('.list-row .btn')[0].focus()`);
    await p.key('Enter');
    p.ok('Show opens the shortcuts', await p.run(`!!document.querySelector('.hp-sheet[open]')`));
    await sleep(300);
    await p.shot('help-sheet');
    await p.key('Escape');
    await sleep(100);
    p.ok('Esc closes it and Show has the focus again', await p.run(`!document.querySelector('dialog[open]') && document.activeElement.textContent.trim() === 'Show'`), await p.here());
    await p.key('?');
    const opened = await p.run(`!!document.querySelector('.hp-sheet[open]')`);
    await p.key('?');
    p.ok('? opens and closes them', opened && (await p.run(`!document.querySelector('.hp-sheet')`)));

    const b = await page('shortcuts over the reader', `?fresh&open=${enc((await (await fetch(BASE + 'mock-books/_list')).json())[0].id)}`);
    await b.until(`!!document.querySelector('.ln')`);
    if (await b.run(`!!document.querySelector('.overlay')`)) {
      await b.key('?');
      b.ok('? leaves an open dialog alone', await b.run(`!document.querySelector('.hp-sheet')`));
      await b.key('Escape');
    }
    await sleep(200);
    await b.key('?');
    await sleep(200);
    await b.shot('reader-sheet');
    await b.key('Tab');
    await b.key(' ');
    b.ok('Space on the sheet doesn’t play the book', await b.run(`!!document.querySelector('.hp-sheet[open]') && document.querySelector('audio').paused`), await b.here());
    await b.key('Escape');
    await sleep(100);
    b.ok('Esc gives the page the focus back', await b.run(`!document.querySelector('.hp-sheet') && document.activeElement.classList.contains('page-r')`), await b.here());

    const u = await page('after an update', '?fresh&updated');
    await u.shot('updated-toast');
    await u.run(`document.querySelector('.ready-toast .btn').click()`);
    await sleep(300);
    u.ok('What’s new opens Help there', await u.run(`(() => { const h = [...document.querySelectorAll('.sec-h')].find((x) => x.textContent === 'What’s new'); return !document.querySelector('.ready-toast') && !!h && h.getBoundingClientRect().top < 250; })()`));
    await u.shot('help-news');
    const l = await page('help, small', '?fresh&screen=help', [960, 1032]);
    await l.shot('help-960');
  },
};

try {
  for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/json`); break; } catch { if (i > 50) throw new Error('Edge did not start'); await sleep(200); } }
  const only = process.argv.slice(3);
  const left = Object.entries(runs).filter(([k]) => !only.length || only.includes(k));
  const work = async () => {
    for (let next; (next = left.shift());) {
      const [k, f] = next;
      const tabs = [];
      try { await f((...a) => page(tabs, ...a)); } catch (e) { failed++; console.log(`FAIL ${k}: ${e.message}`); }
      for (const t of tabs) await fetch(`http://127.0.0.1:${port}/json/close/${t}`).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
} finally { edge.kill(); }
console.log(failed ? `${failed} failed` : 'all ok', '· screenshots in', out);
process.exit(failed ? 1 : 0);
