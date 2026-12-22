import { useCallback, useEffect, useRef, useState } from 'react';
import { api, coverUrl, type Book, type Now } from '../shared/api';
import { clock, initials, span } from '../shared/format';
import { Menu, pickBookText, type MenuItem } from '../shared/Menu';
import { Arc, Icon, TitleBar } from '../shared/ui';

const tone = (t: string) => ({ '--tone': `var(--color-${t})` }) as React.CSSProperties;

/** The badge text for a book's state, like the mock's ("Transcribing · 38% · playable to 3:41:00"). */
export function statusOf(b: Book, now: Now, books: Book[]): { kind: 'run' | 'done' | 'wait' | 'fail'; text: string } {
  const pct = b.duration ? Math.floor((b.transcribedTo / b.duration) * 100) : 0;
  if (b.status === 'failed') return { kind: 'fail', text: `Couldn’t finish · ${b.error}` };
  if (b.status === 'ready') {
    const n = b.voices.length;
    return { kind: 'done', text: b.textShare > 0 ? 'Ready · matched to the book text' : n > 1 ? `Ready · ${n} speakers` : 'Ready' };
  }
  if (b.status === 'downloading') {
    if (now.book === b.id) return { kind: 'run', text: `Getting the audio · ${Math.floor(b.progress * 100)}%` };
  } else if (now.book === b.id && now.phase !== 'paused') {
    return { kind: 'run', text: b.waitAll ? `Transcribing · ${pct}%` : `Transcribing · ${pct}% · playable to ${clock(b.transcribedTo)}` };
  }
  if (now.phase === 'paused') return { kind: 'wait', text: `Paused · ${pct}%` };
  if (now.phase === 'game') return { kind: 'wait', text: `Paused · ${now.note} is running` };
  const ahead = books.find((x) => x.id === now.book);
  return { kind: 'wait', text: ahead ? `Waiting · after ${ahead.title}` : 'Waiting' };
}

const ICON = { done: 'circle-check', wait: 'clock', fail: 'triangle-alert' } as const;

/** Plain facts for the row's second line once a book is ready: no badge, since ready is the normal state. */
const readyFacts = (b: Book) => {
  const n = b.voices.filter((v) => v.mergedInto == null).length;
  return [n > 1 ? `${n} voices` : '', b.textShare > 0 ? 'matched to the book text' : ''].filter(Boolean);
};
const TONE = { run: '', done: 'positive', wait: 'neutral', fail: 'negative' } as const;

function Cover({ b, dir, big }: { b: Book; dir: string; big?: boolean }) {
  const url = coverUrl(dir, b);
  return <span className={'cover' + (big ? ' big' : '') + (url ? ' art' : '')} style={url ? undefined : tone(b.tone)}>{url ? <img src={url} alt="" /> : initials(b.title)}</span>;
}

export function Library(p: { books: Book[]; now: Now; booksDir: string; onOpen: (id: string) => void; onAdd: () => void; onSettings: () => void }) {
  const { books, now } = p;
  const last = [...books].filter((b) => b.openedAt).sort((a, b) => b.openedAt - a.openedAt)[0];
  const lastChap = last ? [...last.chapters].reverse().find((c) => c.start <= last.position) : undefined;
  const [menu, setMenu] = useState<{ book: Book; x: number; y: number; right: boolean } | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 8000); return () => clearTimeout(t); }, [note]);
  const [removing, setRemoving] = useState<Book | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [find, setFind] = useState<string | null>(null);
  const findBtn = useRef<HTMLButtonElement>(null);
  const q = (find ?? '').trim().toLowerCase();
  const shown = q ? books.filter((b) => [b.title, b.author, b.site].some((x) => x.toLowerCase().includes(q))) : books;
  const bookItems = (b: Book): MenuItem[] => [
    { icon: 'file-text', label: 'Open', onClick: () => p.onOpen(b.id) },
    { icon: 'upload', label: b.textFile ? 'Change book text…' : 'Add book text (EPUB, PDF, TXT)…', onClick: async () => {
      const f = await pickBookText();
      if (f) api.setBookText(b.id, f).then(() => setNote(`Book text added to ${b.title}. Names and spelling get fixed once it is matched to the transcript.`), (e) => setNote(String(e)));
    } },
    'sep',
    { icon: 'trash-2', label: 'Remove book…', danger: true, onClick: () => setRemoving(b) },
  ];
  return (
    <div className="app lib-app">
      <TitleBar />
      <header className="bar">
        <h1 className="lib-title">Library</h1><span className="grow"></span>
        <div className="bar-tools">
          {find === null
            ? books.length > 0 && <button ref={findBtn} className="btn btn-ghost btn-sm btn-icon" aria-label="Find a book" onClick={() => setFind('')}><Icon n="search" /></button>
            : <input className="input lib-find" autoFocus placeholder="Title or author" aria-label="Find a book" value={find}
                onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setFind(null); requestAnimationFrame(() => findBtn.current?.focus()); } }}
                onBlur={() => { if (!find.trim()) setFind(null); }} />}
          <button className="btn btn-ghost btn-sm btn-icon" aria-label="Settings" onClick={p.onSettings}><Icon n="settings" /></button>
        </div>
        <button className="btn btn-primary btn-sm" onClick={p.onAdd}><Icon n="plus" /> Add book</button>
      </header>
      <div className="lib thin-scroll">
        {!books.length ? (
          <div className="empty-lib">
            <Icon n="file-text" c="big-ic" />
            <h2>No books yet</h2>
            <p className="muted">Paste a link to an audiobook (YouTube and most video or podcast sites) or pick an audio file. Add the book’s text too if you have it.</p>
            <button className="btn btn-primary" onClick={p.onAdd}><Icon n="plus" /> Add your first book</button>
          </div>
        ) : (
          <>
            {now.phase === 'game' && (
              <div className="game-note" role="status">
                <Icon n="gamepad-2" />
                <span className="grow"><b>Transcribing paused: {now.note} is running</b><small>It uses the graphics card, so it waits until the game closes.</small></span>
                <button className="btn btn-sm" onClick={() => api.startDespiteGame()}><Icon n="play" c="icon-sm" /> Start anyway</button>
              </div>
            )}
            {last && !q && (
              <section className="cont">
                <Cover b={last} dir={p.booksDir} big />
                <div className="cont-main">
                  <p className="muted cont-k">Continue</p>
                  <h2>{last.title}</h2>
                  <p className="muted">{lastChap ? `${lastChap.title} · ` : ''}{clock(last.position)} of {clock(last.duration)} · {span(Math.max(0, last.duration - last.position))} left</p>
                  <div className="cont-bar"><span style={{ width: (last.duration ? (last.position / last.duration) * 100 : 0) + '%' }}></span></div>
                </div>
                <button className="btn btn-primary" onClick={() => p.onOpen(last.id)}><Icon n="play" /> Resume</button>
              </section>
            )}
            <h3 className="sec-h">{q ? 'Found' : 'All books'} <span className="muted">{shown.length}</span></h3>
            {q && !shown.length && <p className="muted lib-none">No book matches “{find?.trim()}”.</p>}
            <div className="list books">
              {shown.map((b) => {
                const s = statusOf(b, now, books);
                const ready = s.kind === 'done';
                const fresh = ready && !b.openedAt;
                const started = b.position > 30 && b.duration > 0;
                const by = [b.author, b.site, ...(ready ? readyFacts(b) : [])].filter(Boolean).join(' · ');
                return (
                  <div key={b.id} className="list-row interactive" role="button" tabIndex={0} onClick={() => p.onOpen(b.id)} onKeyDown={(e) => { if (e.key === 'Enter') p.onOpen(b.id); }}
                    onContextMenu={(e) => { e.preventDefault(); setMenu({ book: b, x: e.clientX, y: e.clientY, right: false }); }}>
                    <Cover b={b} dir={p.booksDir} />
                    <span className="list-main"><span className="list-title">{b.title}</span><span className="list-sub">{by}</span></span>
                    <span className="list-trail">
                      {fresh && <span className="new-tag" title="Finished transcribing, not opened yet">New</span>}
                      {!ready && <span className="badge" style={tone(TONE[s.kind] || 'neutral')} title={s.text}>{s.kind === 'run' ? <Arc sm /> : <Icon n={ICON[s.kind]} c="icon-sm" />}<span className="badge-text">{s.text}</span></span>}
                      <span className="len tnum">{!b.duration ? '' : started ? `${span(b.duration - b.position)} left` : span(b.duration)}</span>
                      {s.kind === 'fail' && <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); api.updateBook(b.id, { retry: true }); }}><Icon n="refresh-cw" c="icon-sm" /> Try again</button>}
                      <button className="btn btn-ghost btn-sm btn-icon" aria-label={`More for ${b.title}`} aria-haspopup="menu"
                        onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ book: b, x: r.right, y: r.bottom + 4, right: true }); }}
                        onKeyDown={(e) => e.stopPropagation()}><Icon n="ellipsis" /></button>
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="foot-note muted"><Icon n="folder" c="icon-sm" /><span>Books live in <span className="path">{p.booksDir}</span>; Syncthing can mirror the folder to your phone.</span></p>
          </>
        )}
      </div>
      {menu && <Menu x={menu.x} y={menu.y} alignRight={menu.right} label={menu.book.title} onClose={closeMenu} items={bookItems(menu.book)} />}
      {note && <div className="toast flat lib-toast" role="status"><Icon n="file-text" /><p>{note}</p><button className="btn btn-ghost btn-sm btn-icon" aria-label="Close" onClick={() => setNote('')}><Icon n="x" /></button></div>}
      {removing && <RemoveDialog book={removing} onClose={() => setRemoving(null)} />}
    </div>
  );
}

/** Asks before a book goes to the Recycle Bin. */
function RemoveDialog(p: { book: Book; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  const remove = () => api.removeBook(p.book.id).then(() => ref.current?.close(), (e) => setErr(String(e)));
  return (
    <dialog ref={ref} className="dialog" onClose={p.onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <div className="dialog-head"><h2>Remove this book?</h2></div>
      <div className="dialog-body">
        <p><b>{p.book.title}</b> leaves the library. Its audio, transcript and bookmarks go to the Recycle Bin, so you can still bring them back from there.</p>
        {err && <p className="set-err">{err}</p>}
      </div>
      <div className="dialog-foot">
        <button className="btn" autoFocus onClick={() => ref.current?.close()}>Cancel</button>
        <button className="btn btn-danger" onClick={remove}><Icon n="trash-2" c="icon-sm" /> Remove</button>
      </div>
    </dialog>
  );
}
