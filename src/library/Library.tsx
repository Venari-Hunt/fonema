import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type Book, type Now } from '../shared/api';
import { clock, gpuShort, hms } from '../shared/format';
import { Cover, useBookColor } from '../shared/cover';
import { Menu, pickBookText, type MenuItem } from '../shared/Menu';
import { Arc, Icon, TitleBar, Top } from '../shared/ui';
import { plain } from '../shared/errors';
import { FailNote, retryBook } from '../shared/FailNote';
import { SetupList, setupDone, useSetup } from '../shared/setup';
import { labelVars, nameOf, toneOf, useLabels } from '../shared/labels';
import { Lit } from '../shared/Lit';
import { findMarks } from '../reader/domain/markList';

/** Marks listed at once under the found books. */
const MOST = 50;

/** The badge text for a book's state, like the mock's ("Transcribing · 38% · playable to 3:41:00"). */
export function statusOf(b: Book, now: Now, books: Book[]): { kind: 'run' | 'done' | 'wait' | 'fail'; text: string } {
  const pct = b.duration ? Math.floor((b.transcribedTo / b.duration) * 100) : 0;
  if (b.status === 'failed') return { kind: 'fail', text: 'Couldn’t finish' };
  if (b.status === 'ready') {
    const n = b.voices.length;
    return { kind: 'done', text: b.textShare > 0 ? 'Ready · matched to the book text' : n > 1 ? `Ready · ${n} speakers` : 'Ready' };
  }
  if (now.phase === 'setup' && now.book === b.id) return { kind: 'wait', text: 'Waiting for setup' };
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

const liveVoices = (b: Book) => b.voices.filter((v) => v.mergedInto == null && v.secs > 0).length;
const pad = (n: number) => String(n).padStart(2, '0');
const chapIndex = (b: Book) => Math.max(0, b.chapters.findLastIndex((c) => c.start <= b.position + 0.01));
/** the chapter's own name ("Chapter 01"), since an Intro makes its number and its index differ */
const chapName = (b: Book) => b.chapters[chapIndex(b)]?.title || `Chapter ${pad(chapIndex(b) + 1)}`;

/** The engine readout: what the GPU is doing right now. */
export function engineState(now: Now, books: Book[]): { text: string; tone: 'ok' | 'run' | 'warn'; title: string } {
  const b = books.find((x) => x.id === now.book);
  const pct = b?.duration ? Math.floor(((b.status === 'downloading' ? b.progress * b.duration : b.transcribedTo) / b.duration) * 100) : 0;
  switch (now.phase) {
    case 'downloading': return { text: `Download ${pct}%`, tone: 'run', title: b ? `Getting the audio of ${b.title}` : '' };
    case 'loading': return { text: 'Starting', tone: 'run', title: 'Loading the transcription engine' };
    case 'transcribing': return { text: `${pct}%`, tone: 'run', title: b ? `Transcribing ${b.title}` : '' };
    case 'gaps': return { text: 'Checking', tone: 'run', title: b ? `Looking for words the engine missed in ${b.title}` : '' };
    case 'paused': return { text: 'Paused', tone: 'warn', title: 'Transcribing is paused' };
    case 'game': return { text: 'Game', tone: 'warn', title: `Paused: ${now.note} is running` };
    case 'setup': return { text: 'Setup', tone: 'warn', title: 'Waiting for Fonema to finish setting up' };
    default: return { text: 'Idle', tone: 'ok', title: 'Nothing to transcribe' };
  }
}

/** Chapter ruler: one tick per chapter, sized by its length; books without chapters get a tick every 10 minutes. */
function Ruler({ b }: { b: Book }) {
  const d = b.duration || 1;
  const byChap = b.chapters.length > 1;
  const starts = byChap ? b.chapters.map((c) => c.start) : Array.from({ length: Math.max(1, Math.ceil(d / 600)) }, (_, i) => i * 600);
  const every = byChap ? 10 : 6;
  const at = (b.position / d) * 100 + '%';
  const marks: string[] = ['0:00'];
  for (let i = every; i < starts.length; i += every) marks.push(byChap ? `CH ${i}` : `${i / 6} H`);
  marks.push(hms(d));
  return (
    <div className="s-ruler-wrap">
      <div className="s-ruler" aria-hidden="true">
        {starts.map((s, i) => <i key={i} className={i % every === 0 ? 'tall' : ''} style={{ flexGrow: (starts[i + 1] ?? d) - s }}></i>)}
        <span className="heard" style={{ width: at }}></span><span className="head" style={{ left: at }}></span>
      </div>
      <div className="s-marks s-k">{marks.map((m, i) => <span key={i}>{m}</span>)}</div>
    </div>
  );
}

function Hero({ b, now, books, dir, onOpen }: { b: Book; now: Now; books: Book[]; dir: string; onOpen: (id: string, play?: boolean) => void }) {
  const s = statusOf(b, now, books);
  const n = liveVoices(b);
  const len = b.title.length;
  // long titles step down so they still fit in two lines at the hero size
  const scale = len <= 10 ? 1 : len <= 18 ? 0.72 : len <= 32 ? 0.5 : 0.38;
  const meta = [b.openedAt ? 'Now reading' : 'Newest', b.chapters.length > 1 ? `${chapName(b)} · ${b.chapters.length} chapters` : '', s.kind === 'done' ? '' : s.text];
  return (
    <section className="s-hero">
      <Cover b={b} dir={dir} className="s-big" />
      <div className="s-meta s-k">{meta.filter(Boolean).map((m, i) => <span key={i}>{m}</span>)}</div>
      <h1 className="s-title" style={{ '--scale': scale } as React.CSSProperties}>{b.title}</h1>
      <div className="s-by">{[b.author || b.site, n > 1 ? `${n} voices` : '', b.textShare > 0 ? 'matched to the book text' : ''].filter(Boolean).join(' · ')}</div>
      <div className="s-read">
        <span className="s-k">Heard</span><span className="s-k">Left</span><span className="s-k">Voices</span><span className="s-k">Matched</span>
        <b>{hms(b.position)}</b><b>{hms(Math.max(0, b.duration - b.position))}</b><b>{n || '—'}</b>
        <b>{b.textShare > 0 ? <>{Math.round(b.textShare * 100)}<small>%</small></> : '—'}</b>
      </div>
      <Ruler b={b} />
      {s.kind === 'fail' && <FailNote b={b} />}
      <div className="s-go">
        <button className="s-resume" onClick={() => onOpen(b.id, true)}>
          <span className="dot"><Icon n="play" /></span>
          <span>{b.position > 30 ? 'Resume' : 'Start'}{b.chapters.length > 1 ? ` ${chapName(b)}` : ''}</span>
        </button>
        {b.chapters.length > 1 && <button className="s-alt" onClick={() => onOpen(b.id)}>or pick a chapter</button>}
      </div>
    </section>
  );
}

export function Library(p: { books: Book[]; now: Now; booksDir: string; onOpen: (id: string, play?: boolean, at?: number) => void; onAdd: (link?: string) => void; onSettings: () => void; onHelp: () => void }) {
  const { books, now } = p;
  const last = [...books].filter((b) => b.openedAt).sort((a, b) => b.openedAt - a.openedAt)[0];
  const hero = last ?? [...books].sort((a, b) => b.createdAt - a.createdAt)[0];
  const color = useBookColor(p.booksDir, hero);
  const [menu, setMenu] = useState<{ book: Book; x: number; y: number; right: boolean } | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 8000); return () => clearTimeout(t); }, [note]);
  const [removing, setRemoving] = useState<Book | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [find, setFind] = useState('');
  const findRef = useRef<HTMLInputElement>(null);
  const [gpu, setGpu] = useState('');
  useEffect(() => { api.gpu().then((g) => setGpu(gpuShort(g))).catch(() => {}); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); findRef.current?.focus(); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const isLink = /^https?:\/\/\S+\.\S+/.test(find.trim());
  const q = isLink ? '' : find.trim().toLowerCase();
  const shown = q ? books.filter((b) => [b.title, b.author, b.site].some((x) => x.toLowerCase().includes(q))) : books;
  const { list: labels } = useLabels();
  const found = useMemo(() => findMarks(books, labels, q), [books, labels, q]);
  const heardAll = books.reduce((s, b) => s + Math.min(b.position, b.duration), 0);
  const totalAll = books.reduce((s, b) => s + b.duration, 0);
  const lit = totalAll ? Math.round((heardAll / totalAll) * 120) : 0;
  const eng = engineState(now, books);
  const queued = books.filter((b) => b.status !== 'ready' && b.status !== 'failed').length;
  const bookItems = (b: Book): MenuItem[] => [
    { icon: 'file-text', label: 'Open', onClick: () => p.onOpen(b.id) },
    ...(b.status === 'failed' ? [{ icon: 'refresh-cw', label: 'Try again', onClick: () => { retryBook(b.id).catch((e) => setNote(plain(e).text)); } } as MenuItem] : []),
    { icon: 'upload', label: b.textFile ? 'Change book text…' : 'Add book text (EPUB, PDF, TXT)…', onClick: async () => {
      const f = await pickBookText();
      if (f) api.setBookText(b.id, f).then(() => setNote(`Book text added to ${b.title}. Names and spelling get fixed once it is matched to the transcript.`), (e) => setNote(plain(e).text));
    } },
    'sep',
    { icon: 'trash-2', label: 'Remove book…', danger: true, onClick: () => setRemoving(b) },
  ];
  return (
    <div className="app stark s-lib-app" style={{ '--book': color } as React.CSSProperties}>
      <TitleBar />
      <Top nav={[{ label: 'Library', on: true }, { label: 'Settings', onClick: p.onSettings }, { label: 'Help', onClick: p.onHelp }]}>
        <label className="s-find">
          <Icon n="search" c="icon-sm" />
          <input ref={findRef} placeholder="Find, or paste a link" aria-label="Find a book or a mark, or paste a link" value={find}
            onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { setFind(''); e.currentTarget.blur(); }
              if (e.key === 'Enter' && isLink) { p.onAdd(find.trim()); setFind(''); }
            }} />
          <kbd>{isLink ? 'ENTER TO ADD' : 'CTRL K'}</kbd>
        </label>
        <button className="s-add" onClick={() => p.onAdd()}><Icon n="plus" c="icon-sm" /> Add book</button>
      </Top>
      <div className="s-lib">
        <div className="s-main thin-scroll">
          {now.phase === 'game' && (
            <div className="game-note" role="status">
              <Icon n="gamepad-2" />
              <span className="grow"><b>Transcribing paused: {now.note} is running</b><small>It uses the graphics card, so it waits until the game closes.</small></span>
              <button className="btn btn-sm" onClick={() => api.startDespiteGame()}><Icon n="play" c="icon-sm" /> Start anyway</button>
            </div>
          )}
          {hero && <SetupNote />}
          {hero ? <Hero b={hero} now={now} books={books} dir={p.booksDir} onOpen={p.onOpen} /> : (
            <div className="empty-lib">
              <span className="s-k">Library empty</span>
              <h2>No books yet</h2>
              <p className="muted">Paste a link to an audiobook (YouTube and most video or podcast sites), type a podcast’s name, or pick an audio file. Add the book’s text too if you have it.</p>
              <button className="s-resume" onClick={() => p.onAdd()}><span className="dot"><Icon n="plus" /></span><span>Add your first book</span></button>
            </div>
          )}
          {/* empty library: its one action comes first, setup under it (at 1440×900 the note pushed the button under the player) */}
          {!hero && <SetupNote />}
        </div>
        <aside className="s-books">
          <div className="s-hd s-k"><span>{q ? 'Found' : 'All books'}</span><span>{pad(shown.length)}</span></div>
          <div className="s-list thin-scroll">
            {q && !shown.length && <p className="muted s-none">No book{found.length ? '' : ' or mark'} matches “{find.trim()}”.</p>}
            {shown.map((b) => {
              const s = statusOf(b, now, books);
              const ready = s.kind === 'done';
              const fresh = ready && !b.openedAt;
              const heard = b.duration ? Math.floor((b.position / b.duration) * 100) : 0;
              const pct = b.duration ? Math.floor((b.transcribedTo / b.duration) * 100) : 0;
              const n = liveVoices(b);
              return (
                <Fragment key={b.id}>
                <button className={`s-bk${b === hero ? ' cur' : ''}`} onClick={() => p.onOpen(b.id)} title={ready ? undefined : s.kind === 'fail' ? `${s.text}: ${plain(b.error).text}` : s.text}
                  onContextMenu={(e) => { e.preventDefault(); setMenu({ book: b, x: e.clientX, y: e.clientY, right: false }); }}>
                  <Cover b={b} dir={p.booksDir} />
                  <b>{b.title}</b>
                  <span className="m">{b.duration ? hms(b.duration) : '—'}</span>
                  <small>{[b.author || b.site, n > 1 ? `${n} voices` : ''].filter(Boolean).join(' · ')}</small>
                  {s.kind === 'fail' ? <span className="m bad">FAILED</span>
                    : s.kind === 'run' ? <span className="m y"><Arc sm /> {b.status === 'downloading' ? Math.floor(b.progress * 100) : pct}%</span>
                      : s.kind === 'wait' ? <span className="m">{now.phase === 'paused' || now.phase === 'game' ? 'PAUSED' : 'QUEUED'}</span>
                        : fresh ? <span className="m y" title="Finished transcribing, not opened yet">NEW</span>
                          : <span className={`m${heard > 0 ? ' y' : ''}`}>{heard > 0 ? `${heard}%` : '—'}</span>}
                </button>
                {s.kind === 'fail' && b !== hero && <FailNote b={b} row />}
                </Fragment>
              );
            })}
            {found.length > 0 && (
              <section className="s-found" aria-label="Marks found" style={labelVars(labels) as React.CSSProperties}>
                <div className="s-hd s-k"><span>Marks</span><span>{pad(found.length)}</span></div>
                {found.slice(0, MOST).map(({ book: b, mark: m }) => (
                  <div key={b.id + m.id} className={`mk-row${m.kind === 'bookmark' ? ' fold' : ''}`} style={{ '--mk': toneOf(m.label) } as React.CSSProperties}>
                    <button className="mk-go" onClick={() => p.onOpen(b.id, false, m.t0)}>
                      <span className="mk-q"><Lit s={m.text} find={q} /></span>
                      {m.note.trim() && <span className="mk-n"><Icon n="pencil" /><span><Lit s={m.note} find={q} /></span></span>}
                      <span className="mk-m">{b.title} · {clock(m.t0)} · {m.kind === 'bookmark' && 'Bookmark · '}<Lit s={nameOf(labels.find((l) => l.id === m.label))} find={q} /></span>
                    </button>
                  </div>
                ))}
                {found.length > MOST && <p className="muted s-none">{found.length - MOST} more. Add a word to narrow it down.</p>}
              </section>
            )}
          </div>
          {books.length > 0 && (
            <div className="s-dots-wrap">
              <div className="row s-k"><span>Library heard</span><span>{hms(heardAll)} / {hms(totalAll)}</span></div>
              <div className="s-dots" aria-hidden="true">{Array.from({ length: 120 }, (_, i) => <i key={i} className={i < lit ? 'on' : ''}></i>)}</div>
            </div>
          )}
        </aside>
      </div>
      <footer className="s-player player">
        <div className="who">
          {hero ? <><b>{hero.title}</b><span className="s-k">{hero.chapters.length > 1 ? `${chapName(hero)} · ` : ''}{hms(hero.position)}</span></> : <span className="s-k">Nothing playing</span>}
        </div>
        <div className="s-keys">
          <button className="s-key go" disabled={!hero} aria-label={hero ? `Resume ${hero.title}` : 'Resume'} onClick={() => hero && p.onOpen(hero.id, true)}><Icon n="play" /><small>PLAY</small></button>
        </div>
        <div className="s-r">
          <span title={eng.title}><span className="s-k">Engine</span><b className={eng.tone}>● {eng.text}</b></span>
          {queued > 0 && <span><span className="s-k">Queue</span><b>{queued}</b></span>}
          {gpu && <span><span className="s-k">GPU</span><b>{gpu}</b></span>}
        </div>
      </footer>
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
  const remove = () => api.removeBook(p.book.id).then(() => ref.current?.close(), (e) => setErr(plain(e).text));
  return (
    <dialog ref={ref} className="dialog" onClose={p.onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <div className="dialog-head"><h2>Remove this book?</h2></div>
      <div className="dialog-body">
        <p><b>{p.book.title}</b> leaves the library. Its audio, transcript, bookmarks, highlights and notes go to the Recycle Bin, so you can still bring them back from there.</p>
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
      <div className="dialog-foot">
        <button className="btn" autoFocus onClick={() => ref.current?.close()}>Cancel</button>
        <button className="btn btn-danger" onClick={remove}><Icon n="trash-2" c="icon-sm" /> Remove</button>
      </div>
    </dialog>
  );
}

/** A new PC: what Fonema is still getting, above the library, until every part is here (docs/setup.md). */
function SetupNote() {
  const { status } = useSetup();
  if (!status) return null;
  if (setupDone(status)) return status.gpu ? null : (
    <div className="game-note" role="status">
      <Icon n="info" />
      <span className="grow"><b>This PC can’t transcribe</b><small>Fonema turns speech into text on an NVIDIA graphics card, and this PC has none. Books transcribed on another PC open and play here.</small></span>
    </div>
  );
  return (
    <section className="setup-note" aria-live="polite">
      <span className="s-k">Setting up</span>
      <h2>{status.running ? 'Getting Fonema ready' : 'Fonema needs a few parts'}</h2>
      <p className="muted">{status.running
        ? 'Downloading what Fonema needs, once. You can add books now; they start when it’s done.'
        : 'Some parts didn’t download. Check the internet and try again.'}</p>
      <div className="list"><SetupList repair={!status.running} /></div>
    </section>
  );
}
