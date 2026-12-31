import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { api, type Book, type BookPatch, type DiaryEntry, type Now } from '../shared/api';
import { clock, gpuShort, hms, num } from '../shared/format';
import { percentAt, whereIn } from '../shared/where';
import { Cover, useBookColor } from '../shared/cover';
import { Menu, pickBookText, type MenuItem } from '../shared/Menu';
import { Arc, Icon, TitleBar, Top } from '../shared/ui';
import { plain } from '../shared/errors';
import { isPhone, phone } from '../shared/phone';
import { FailNote, retryBook } from '../shared/FailNote';
import { isAloud } from '../aloud/domain/voices';
import { ComingNote } from './ComingNote';
import { unfit } from './domain/coming';
import { SetupList, setupDone, useSetup } from '../shared/setup';
import { labelVars, nameOf, toneOf, useLabels } from '../shared/labels';
import { Lit } from '../shared/Lit';
import { findMarks, kindOf } from '../reader/domain/markList';
import { collect, type Collection } from './domain/collections';
import { CollectionDialog } from './CollectionDialog';
import { EditDialog } from './EditDialog';
import { ListHead, useListed } from './ListHead';
import { TagDialog } from './TagDialog';
import { tagged } from './domain/order';
import { Diary } from '../diary/Diary';
import { ReviewDialog } from '../diary/ReviewDialog';
import { ReviewKey, Stars, Yours } from '../diary/Stars';
import { dayName } from '../diary/domain/dates';
import { lastReview } from '../diary/domain/diary';
import { T } from '../text';

/** Marks listed at once under the found books. */
const MOST = 50;
/** Collections folded on this PC, by name. */
const FOLDED = 'fonema-folded';
const readFolded = (): string[] => { try { const v = JSON.parse(localStorage.getItem(FOLDED) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

/** The badge text for a book's state, like the mock's ("Transcribing · 38% · playable to 3:41:00"). */
export function statusOf(b: Book, now: Now, books: Book[]): { kind: 'run' | 'done' | 'wait' | 'fail'; text: string } {
  const pct = isAloud(b) ? Math.floor(b.progress * 100) : b.duration ? Math.floor((b.transcribedTo / b.duration) * 100) : 0;
  if (b.status === 'failed') return { kind: 'fail', text: T.library.unfinished };
  if (b.status === 'ready') {
    const n = b.voices.length;
    return { kind: 'done', text: b.textShare > 0 ? T.library.readyMatched : n > 1 ? T.library.readySpeakers(n) : T.library.ready };
  }
  if (now.phase === 'setup' && now.book === b.id) return { kind: 'wait', text: T.library.waitSetup };
  if (b.status === 'downloading') {
    if (now.book === b.id && now.phase === 'voice') return { kind: 'run', text: T.library.engineComing(now.note) };
    if (now.book === b.id && now.phase === 'card') return { kind: 'wait', text: T.library.cardBusy(pct) };
    if (now.book === b.id && isAloud(b)) return { kind: 'run', text: T.library.aloud(pct) };
    if (now.book === b.id) return { kind: 'run', text: T.library.getting(Math.floor(b.progress * 100)) };
  } else if (now.book === b.id && now.phase !== 'paused') {
    return { kind: 'run', text: b.waitAll ? T.library.doing(pct) : T.library.playableTo(pct, clock(b.transcribedTo)) };
  }
  if (now.phase === 'paused') return { kind: 'wait', text: T.library.pausedAt(pct) };
  if (now.phase === 'game') return { kind: 'wait', text: T.library.pausedFor(now.note) };
  const ahead = books.find((x) => x.id === now.book);
  return { kind: 'wait', text: ahead ? T.library.waitingAfter(ahead.title) : T.library.waiting };
}

const liveVoices = (b: Book) => b.voices.filter((v) => v.mergedInto == null && v.secs > 0).length;
/** the words of a book without audio, whose clock gives every word 0.4 s (src-tauri/src/reading.rs) */
const wordsOf = (b: Book) => Math.round((b.duration * 5) / 2);
const pad = (n: number) => String(n).padStart(2, '0');
const chapIndex = (b: Book) => Math.max(0, b.chapters.findLastIndex((c) => c.start <= b.position + 0.01));
/** the chapter's own name ("Chapter 01"), since an Intro makes its number and its index differ */
const chapName = (b: Book) => b.chapters[chapIndex(b)]?.title || T.library.chapter(pad(chapIndex(b) + 1));

/** The engine readout: what the GPU is doing right now. */
export function engineState(now: Now, books: Book[]): { text: string; tone: 'ok' | 'run' | 'warn'; title: string } {
  const b = books.find((x) => x.id === now.book);
  const pct = b?.duration ? Math.floor(((b.status === 'downloading' ? b.progress * b.duration : b.transcribedTo) / b.duration) * 100) : 0;
  switch (now.phase) {
    case 'downloading': return { text: T.library.eng.download(pct), tone: 'run', title: b ? T.library.eng.downloadOf(b.title) : '' };
    case 'voice': return { text: T.library.eng.voice(now.note), tone: 'run', title: T.library.eng.voiceLong };
    case 'reading': return { text: T.library.eng.aloud(pct), tone: 'run', title: b ? T.library.eng.aloudOf(b.title) : '' };
    case 'card': return { text: T.library.eng.card, tone: 'warn', title: T.library.eng.cardLong };
    case 'loading': return { text: T.library.eng.starting, tone: 'run', title: T.library.eng.startingLong };
    case 'transcribing': return { text: `${pct}%`, tone: 'run', title: b ? T.library.eng.of(b.title) : '' };
    case 'gaps': return { text: T.library.eng.checking, tone: 'run', title: b ? T.library.eng.checkingOf(b.title) : '' };
    case 'paused': return { text: T.library.eng.paused, tone: 'warn', title: T.library.eng.pausedLong };
    case 'game': return { text: T.library.eng.game, tone: 'warn', title: T.library.eng.gameLong(now.note) };
    case 'setup': return { text: T.library.eng.setup, tone: 'warn', title: T.library.eng.setupLong };
    default: return { text: T.library.eng.idle, tone: 'ok', title: T.library.eng.idleLong };
  }
}

/** Chapter ruler: one tick per chapter, sized by its length; books without chapters get a tick every 10 minutes, or every 5% of a text. */
function Ruler({ b }: { b: Book }) {
  const d = b.duration || 1;
  const byChap = b.chapters.length > 1;
  const starts = byChap ? b.chapters.map((c) => c.start) : b.textOnly ? Array.from({ length: 20 }, (_, i) => (i * d) / 20) : Array.from({ length: Math.max(1, Math.ceil(d / 600)) }, (_, i) => i * 600);
  const every = byChap ? 10 : b.textOnly ? 5 : 6;
  const at = (b.position / d) * 100 + '%';
  const marks: string[] = [b.textOnly ? '0%' : '0:00'];
  for (let i = every; i < starts.length; i += every) marks.push(byChap ? T.library.ch(i) : b.textOnly ? `${i * 5}%` : `${i / 6} H`);
  marks.push(b.textOnly ? '100%' : hms(d));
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

function Hero({ b, audio, now, books, dir, onOpen, onReview, onAgain, onErr }: { b: Book; audio?: Book; now: Now; books: Book[]; dir: string; onOpen: (id: string, play?: boolean) => void; /** no line: a new one */ onReview: (entry?: DiaryEntry) => void; onAgain: () => void; onErr: (text: string) => void }) {
  const s = statusOf(b, now, books);
  const n = liveVoices(b);
  const len = b.title.length;
  // long titles step down so they still fit in two lines at the hero size
  const scale = len <= 10 ? 1 : len <= 18 ? 0.72 : len <= 32 ? 0.5 : 0.38;
  const over = !!b.finished;
  const day = over && b.diary?.findLast((e) => e.done)?.on;
  const review = lastReview(b);
  const meta = [b.finished ? T.order.done : b.openedAt ? T.library.nowReading : T.library.newest, over ? day && dayName(day) : b.chapters.length > 1 ? `${chapName(b)} · ${T.library.chapters(b.chapters.length)}` : '', s.kind === 'done' ? '' : s.text, audio && !isPhone && !unfit(audio) ? (b.textOnly ? T.library.audioK : T.library.nextK)(statusOf(audio, now, books).text) : ''];
  return (
    <section className="s-hero">
      <Cover b={b} dir={dir} className="s-big" />
      <div className="s-meta s-k">{meta.filter(Boolean).map((m, i) => <span key={i}>{m}</span>)}</div>
      <h1 className="s-title" style={{ '--scale': scale } as React.CSSProperties}>{b.title}</h1>
      <div className="s-by">{[b.author || b.site, n > 1 ? T.library.voices(n) : '', b.textShare > 0 ? T.library.matched : ''].filter(Boolean).join(' · ')}</div>
      {over ? null : b.textOnly ? <div className="s-read">
        <span className="s-k">{T.library.readK}</span><span className="s-k">{T.library.chapterK}</span><span className="s-k">{T.read.words}</span><span className="s-k">{T.library.fileK}</span>
        <b>{percentAt(b, b.position)}<small>%</small></b><b>{b.chapters.length > 1 ? <>{chapIndex(b) + 1}<small> / {b.chapters.length}</small></> : '—'}</b><b>{num(wordsOf(b))}</b><b>{b.textFile.split('.').pop()?.toUpperCase()}</b>
      </div> : <div className="s-read">
        <span className="s-k">{T.library.heard}</span><span className="s-k">{T.library.left}</span><span className="s-k">{T.library.voicesK}</span><span className="s-k">{T.library.matchedK}</span>
        <b>{hms(b.position)}</b><b>{hms(Math.max(0, b.duration - b.position))}</b><b>{n || '—'}</b>
        <b>{b.textShare > 0 ? <>{Math.round(b.textShare * 100)}<small>%</small></> : '—'}</b>
      </div>}
      {!over && <Ruler b={b} />}
      {s.kind === 'fail' && !isPhone && <FailNote b={b} />}
      {audio && !isPhone && <ComingNote b={audio} />}
      {!over && <div className="s-go">
        <button className="s-resume" onClick={() => onOpen(b.id, true)}>
          <span className="dot"><Icon n={b.textOnly ? 'book-open-text' : 'play'} /></span>
          <span>{b.position > 30 ? T.library.resume : T.library.start}{b.chapters.length > 1 ? ` ${chapName(b)}` : ''}</span>
        </button>
        {b.chapters.length > 1 && <button className="s-alt" onClick={() => onOpen(b.id)}>{T.library.pick}</button>}
      </div>}
      <div className="s-own">
        <Yours book={b} onErr={onErr} /><span className="rule"></span>
        <ReviewKey onClick={() => onReview()} />
        {over && <button className="btn btn-ghost btn-sm" onClick={onAgain}><Icon n="undo-2" c="icon-sm" /> {T.diary.again}</button>}
      </div>
      {review && <div className="s-rev">
        <div className="s-k"><span>{T.diary.yourReview}</span><span>{dayName(review.on)}{!review.done && ` · ${T.diary.at(review.at)}`}</span></div>
        <p>{review.text}</p>
        <button className="btn btn-ghost btn-sm" onClick={() => onReview(review)}><Icon n="pencil" c="icon-sm" /> {T.diary.edit}</button>
      </div>}
    </section>
  );
}

export function Library(p: { books: Book[]; /** the diary in place of the books, under the same top row and player */ diary: boolean; onLibrary: () => void; onDiary: () => void; /** the books folder can't be reached: looks for it again */ lost?: () => Promise<boolean>; /** audio on its way into a book, by that book */ coming: Map<string, Book[]>; now: Now; booksDir: string; onOpen: (id: string, play?: boolean, at?: number) => void; onAdd: (link?: string) => void; onAddAudio: (into: Book) => void; onReadAloud: (b: Book) => void; onDrop: (paths: string[]) => void; onSettings: () => void; onHelp: () => void }) {
  const { books, coming, now } = p;
  /** also what the engine works on that is no book yet */
  const all = useMemo(() => [...books, ...[...coming.values()].flat()], [books, coming]);
  const last = [...books].filter((b) => b.openedAt).sort((a, b) => b.openedAt - a.openedAt)[0];
  const hero = last ?? [...books].sort((a, b) => b.createdAt - a.createdAt)[0];
  const color = useBookColor(p.booksDir, hero);
  const [menu, setMenu] = useState<{ book: Book; x: number; y: number; right: boolean } | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 8000); return () => clearTimeout(t); }, [note]);
  const [removing, setRemoving] = useState<Book | null>(null);
  const [placing, setPlacing] = useState<{ book?: Book; rename?: string } | null>(null);
  const [editing, setEditing] = useState<Book | null>(null);
  const [tagging, setTagging] = useState<Book | null>(null);
  const [reviewing, setReviewing] = useState<{ book: Book; entry?: DiaryEntry } | null>(null);
  const listed = useListed(books);
  const [groupMenu, setGroupMenu] = useState<{ group: Collection<Book>; x: number; y: number; right: boolean } | null>(null);
  const closeGroupMenu = useCallback(() => setGroupMenu(null), []);
  const [folded, setFolded] = useState(readFolded);
  const fold = (name: string) => setFolded((f) => { const next = f.includes(name) ? f.filter((x) => x !== name) : [...f, name]; localStorage.setItem(FOLDED, JSON.stringify(next)); return next; });
  const closeMenu = useCallback(() => setMenu(null), []);
  const [find, setFind] = useState('');
  const findRef = useRef<HTMLInputElement>(null);
  const [gpu, setGpu] = useState('');
  useEffect(() => { if (!isPhone) api.gpu().then((g) => setGpu(gpuShort(g))).catch(() => {}); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); findRef.current?.focus(); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const { onDrop } = p;
  useEffect(() => {
    if (isPhone) return;
    const un = getCurrentWebview().onDragDropEvent((e) => { if (e.payload.type === 'drop' && e.payload.paths.length) onDrop(e.payload.paths); });
    return () => { un.then((f) => f()); };
  }, [onDrop]);
  const isLink = !isPhone && /^https?:\/\/\S+\.\S+/.test(find.trim());
  const q = isLink ? '' : find.trim().toLowerCase();
  const shown = q ? books.filter((b) => [b.title, b.author, b.site, b.collection ?? ''].some((x) => x.toLowerCase().includes(q)) || tagged(b, q)) : listed.list;
  const { list: labels } = useLabels();
  const found = useMemo(() => findMarks(books, labels, q), [books, labels, q]);
  // a book without audio has no hours to hear
  const toHear = books.filter((b) => !b.textOnly);
  const heardAll = toHear.reduce((s, b) => s + Math.min(b.position, b.duration), 0);
  const totalAll = toHear.reduce((s, b) => s + b.duration, 0);
  const lit = totalAll ? Math.round((heardAll / totalAll) * 120) : 0;
  const eng = engineState(now, all);
  const queued = all.filter((b) => b.status !== 'ready' && b.status !== 'failed').length;
  const change = (b: Book, patch: BookPatch) => { api.updateBook(b.id, patch).catch((e) => setNote(plain(e).text)); };
  const bookItems = (b: Book): MenuItem[] => [
    { icon: 'file-text', label: T.common.open, onClick: () => p.onOpen(b.id) },
    b.finished ? { icon: 'undo-2', label: T.order.notDone, onClick: () => change(b, { finished: false }) } : { icon: 'circle-check', label: T.order.markDone, onClick: () => change(b, { finished: true }) },
    { icon: 'pen', label: T.diary.log, onClick: () => setReviewing({ book: b }) },
    ...(b.status === 'failed' ? [{ icon: 'refresh-cw', label: T.common.tryAgain, onClick: () => { retryBook(b.id).catch((e) => setNote(plain(e).text)); } } as MenuItem] : []),
    ...(b.textOnly ? coming.has(b.id) ? [] : [{ icon: 'volume-2', label: T.library.addAudio, onClick: () => p.onAddAudio(b) } as MenuItem, { icon: 'sparkles', label: T.aloud.menu, onClick: () => p.onReadAloud(b) } as MenuItem]
      : b.status === 'failed' ? [] : [{ icon: 'volume-2', label: T.library.addNext, onClick: () => p.onAddAudio(b) } as MenuItem]),
    ...(coming.get(b.id)?.at(-1)?.status === 'failed' ? [{ icon: 'refresh-cw', label: T.library.audioAgain, onClick: () => { retryBook(coming.get(b.id)!.at(-1)!.id).catch((e) => setNote(plain(e).text)); } } as MenuItem] : []),
    // the last one added goes first: the parts before it stay in order
    ...(coming.has(b.id) ? [{ icon: 'x', label: b.textOnly ? T.library.audioStop : T.library.nextStop, onClick: () => { api.removeBook(coming.get(b.id)!.at(-1)!.id).catch((e) => setNote(plain(e).text)); } } as MenuItem] : []),
    ...(b.textOnly ? [] : [{ icon: 'upload', label: b.textFile ? T.library.changeText : T.library.addText, onClick: async () => {
      const f = await pickBookText();
      if (f) api.setBookText(b.id, f).then(() => setNote(T.library.textAdded(b.title)), (e) => setNote(plain(e).text));
    } } as MenuItem]),
    { icon: 'pencil', label: T.details.menu, onClick: () => setEditing(b) },
    { icon: 'tag', label: T.order.edit, onClick: () => setTagging(b) },
    { icon: 'folder', label: b.collection ? T.collections.move : T.collections.put, onClick: () => setPlacing({ book: b }) },
    ...(b.collection ? [{ icon: 'x', label: T.collections.out(b.collection), onClick: () => change(b, { collection: '' }) } as MenuItem] : []),
    'sep',
    { icon: 'trash-2', label: T.library.removeBook, danger: true, onClick: () => setRemoving(b) },
  ];
  const groupItems = (g: Collection<Book>): MenuItem[] => [
    { icon: 'pencil', label: T.collections.renameIt, onClick: () => setPlacing({ rename: g.name }) },
    { icon: 'x', label: T.collections.ungroup, onClick: async () => { try { for (const b of g.books) await api.updateBook(b.id, { collection: '' }); } catch (e) { setNote(plain(e).text); } } },
  ];
  // while finding, or with some left out, one list: a folded collection must not hide a book that was found
  const { collections, loose } = q || listed.show !== 'all' || listed.tag ? { collections: [], loose: shown } : collect(shown);
  const row = (b: Book) => {
    // a book still being transcribed itself says that, not what comes after it
    const audio = isPhone || !(b.textOnly || b.status === 'ready') ? undefined : coming.get(b.id)?.[0];
    const s = audio && !unfit(audio) ? statusOf(audio, now, all) : statusOf(b, now, all);
    const ready = s.kind === 'done';
    const fresh = ready && !b.openedAt;
    const heard = percentAt(b, b.position);
    const work = audio ?? b;
    const pct = work.duration ? Math.floor((work.transcribedTo / work.duration) * 100) : 0;
    const n = liveVoices(b);
    return (
      <Fragment key={b.id}>
        <button className={`s-bk${b === hero ? ' cur' : ''}`} onClick={() => p.onOpen(b.id)} title={ready ? undefined : `${audio ? (b.textOnly ? T.library.audioK : T.library.nextK)(s.text) : s.text}${s.kind === 'fail' ? `: ${plain(work.error).text}` : ''}`}
          onContextMenu={(e) => { e.preventDefault(); if (!isPhone) setMenu({ book: b, x: e.clientX, y: e.clientY, right: false }); }}>
          <Cover b={b} dir={p.booksDir} />
          <b>{b.title}</b>
          <span className="m">{b.textOnly ? T.library.textK : b.duration ? hms(b.duration) : '—'}</span>
          <small>{[b.author || b.site, n > 1 ? T.library.voices(n) : ''].filter(Boolean).join(' · ')}</small>
          {s.kind === 'fail' ? <span className="m bad">{T.library.failed}</span>
            : s.kind === 'run' ? <span className="m y"><Arc sm /> {work.status === 'downloading' ? Math.floor(work.progress * 100) : pct}%</span>
              : s.kind === 'wait' ? <span className="m">{now.phase === 'paused' || now.phase === 'game' ? T.library.pausedK : T.library.queued}</span>
                : b.finished && b.grade ? <span className="m" title={T.order.done}><Stars grade={b.grade} /></span>
                : b.finished ? <span className="m" title={T.order.done}><Icon n="check" /> {heard > 0 && heard < 95 ? `${heard}%` : T.order.done}</span>
                : fresh ? <span className="m y" title={b.textOnly ? T.library.newText : T.library.newLong}>{T.library.new}</span>
                  : <span className={`m${heard > 0 ? ' y' : ''}`}>{heard > 0 ? `${heard}%` : '—'}</span>}
        </button>
        {audio ? b !== hero && <ComingNote b={audio} row /> : s.kind === 'fail' && b !== hero && !isPhone && <FailNote b={b} row />}
      </Fragment>
    );
  };
  const finder = (
    <label className="s-find">
      <Icon n="search" c="icon-sm" />
      <input ref={findRef} placeholder={isPhone ? T.phone.find : T.library.find} aria-label={isPhone ? T.phone.find : T.library.findLong} value={find}
        onChange={(e) => { setFind(e.target.value); if (p.diary && e.target.value) p.onLibrary(); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { setFind(''); e.currentTarget.blur(); }
          if (e.key === 'Enter' && isLink) { p.onAdd(find.trim()); setFind(''); }
        }} />
      {!isPhone && <kbd>{isLink ? T.library.enterToAdd : 'CTRL K'}</kbd>}
    </label>
  );
  return (
    <div className="app stark s-lib-app" style={{ '--book': color } as React.CSSProperties}>
      <TitleBar />
      <Top nav={[{ label: T.common.library, on: !p.diary, onClick: p.diary ? p.onLibrary : undefined }, { label: T.diary.name, on: p.diary, onClick: p.diary ? undefined : p.onDiary }, { label: isPhone ? T.phone.settings : T.common.settings, onClick: p.onSettings }, { label: T.common.help, onClick: p.onHelp }]}>
        {!isPhone && finder}
        {!isPhone && <button className="s-add" onClick={() => p.onAdd()}><Icon n="plus" c="icon-sm" /> {T.library.add}</button>}
      </Top>
      {p.diary ? <Diary books={books} dir={p.booksDir} onEdit={setReviewing} /> : <div className="s-lib">
        <div className="s-main thin-scroll">
          {now.phase === 'game' && (
            <div className="game-note" role="status">
              <Icon n="gamepad-2" />
              <span className="grow"><b>{T.library.gameTitle(now.note)}</b><small>{T.library.gameSub}</small></span>
              <button className="btn btn-sm" onClick={() => api.startDespiteGame()}><Icon n="play" c="icon-sm" /> {T.library.gameGo}</button>
            </div>
          )}
          {hero && !isPhone && <SetupNote />}
          {hero ? <Hero b={hero} audio={hero.textOnly || hero.status === 'ready' ? coming.get(hero.id)?.[0] : undefined} now={now} books={all} dir={p.booksDir} onOpen={p.onOpen} onReview={(entry) => setReviewing({ book: hero, entry })} onErr={setNote}
            onAgain={() => { api.updateBook(hero.id, { readAgain: true }).then(() => p.onOpen(hero.id, true), (e) => setNote(plain(e).text)); }} /> : isPhone ? <PhoneEmpty /> : p.lost ? <FolderLost dir={p.booksDir} onLook={p.lost} onSettings={p.onSettings} /> : (
            <div className="empty-lib">
              <span className="s-k">{T.library.empty}</span>
              <h2>{T.library.none}</h2>
              <p className="muted">{T.library.noneSub}</p>
              <button className="s-resume" onClick={() => p.onAdd()}><span className="dot"><Icon n="plus" /></span><span>{T.library.first}</span></button>
            </div>
          )}
          {/* empty library: its one action comes first, setup under it (at 1440×900 the note pushed the button under the player) */}
          {!hero && !isPhone && !p.lost && <SetupNote />}
        </div>
        <aside className="s-books">
          {isPhone && books.length > 0 && finder}
          <ListHead l={listed} books={books} finding={!!q} count={shown.length} />
          <div className="s-list thin-scroll">
            {q && !shown.length && <p className="muted s-none">{(found.length ? T.library.noBook : T.library.noMatch)(find.trim())}</p>}
            {!q && !shown.length && books.length > 0 && <p className="muted s-none">{listed.show === 'finished' && !listed.tag ? (isPhone ? T.order.noneDonePhone : T.order.noneDone) : T.order.none}</p>}
            {collections.map((g) => {
              const shut = folded.includes(g.name);
              return (
                <section key={g.name} className="s-col" aria-label={g.name}>
                  <div className="s-col-h" onContextMenu={(e) => { e.preventDefault(); if (!isPhone) setGroupMenu({ group: g, x: e.clientX, y: e.clientY, right: false }); }}>
                    <button className="s-col-t" aria-expanded={!shut} onClick={() => fold(g.name)}><Icon n={shut ? 'chevron-right' : 'chevron-down'} c="icon-sm" /><b>{g.name}</b><span className="m">{pad(g.books.length)}</span></button>
                    {!isPhone && <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.collections.more(g.name)} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setGroupMenu({ group: g, x: r.right, y: r.bottom + 4, right: true }); }}><Icon n="ellipsis" /></button>}
                  </div>
                  {!shut && <div className="s-col-b">{g.books.map(row)}</div>}
                </section>
              );
            })}
            {collections.length > 0 && loose.length > 0 && <div className="s-col-rest s-k">{T.collections.rest}</div>}
            {loose.map(row)}
            {found.length > 0 && (
              <section className="s-found" aria-label={T.library.marksFound} style={labelVars(labels) as React.CSSProperties}>
                <div className="s-hd s-k"><span>{T.library.marks}</span><span>{pad(found.length)}</span></div>
                {found.slice(0, MOST).map(({ book: b, mark: m }) => (
                  <div key={b.id + m.id} className={`mk-row${m.kind === 'bookmark' ? ' fold' : ''}`} style={{ '--mk': toneOf(m.label) } as React.CSSProperties}>
                    <button className="mk-go" onClick={() => p.onOpen(b.id, false, m.t0)}>
                      <span className="mk-q"><Lit s={m.text} find={q} /></span>
                      {m.note.trim() && <span className="mk-n"><Icon n="pencil" /><span><Lit s={m.note} find={q} /></span></span>}
                      <span className="mk-m">{b.title} · {whereIn(b, m.t0)} · {kindOf(m) && `${kindOf(m)} · `}<Lit s={nameOf(labels.find((l) => l.id === m.label))} find={q} /></span>
                    </button>
                  </div>
                ))}
                {found.length > MOST && <p className="muted s-none">{T.library.more(found.length - MOST)}</p>}
              </section>
            )}
          </div>
          {toHear.length > 0 && (
            <div className="s-dots-wrap">
              <div className="row s-k"><span>{T.library.libraryHeard}</span><span>{hms(heardAll)} / {hms(totalAll)}</span></div>
              <div className="s-dots" aria-hidden="true">{Array.from({ length: 120 }, (_, i) => <i key={i} className={i < lit ? 'on' : ''}></i>)}</div>
            </div>
          )}
        </aside>
      </div>}
      {/* the phone resumes from the book itself, and has no engine to tell about */}
      {!isPhone && <footer className="s-player player">
        <div className="who">
          {hero ? <><b>{hero.title}</b><span className="s-k">{hero.finished ? `${T.order.done}${hero.textOnly ? '' : ` · ${hms(hero.duration)}`}` : <>{hero.chapters.length > 1 ? `${chapName(hero)} · ` : ''}{hero.textOnly ? whereIn(hero, hero.position) : hms(hero.position)}</>}</span></> : <span className="s-k">{T.library.nothing}</span>}
        </div>
        <div className="s-keys">
          <button className="s-key go" disabled={!hero} aria-label={hero ? T.library.resumeBook(hero.title) : T.library.resume} onClick={() => hero && p.onOpen(hero.id, true)}><Icon n={hero?.textOnly ? 'book-open-text' : 'play'} /><small>{hero?.textOnly ? T.library.readKey : T.library.play}</small></button>
        </div>
        <div className="s-r">
          <span title={eng.title}><span className="s-k">{T.library.engine}</span><b className={eng.tone}>● {eng.text}</b></span>
          {queued > 0 && <span><span className="s-k">{T.library.queue}</span><b>{queued}</b></span>}
          {gpu && <span><span className="s-k">{T.library.gpu}</span><b>{gpu}</b></span>}
        </div>
      </footer>}
      {menu && <Menu x={menu.x} y={menu.y} alignRight={menu.right} label={menu.book.title} onClose={closeMenu} items={bookItems(menu.book)} />}
      {note && <div className="toast flat lib-toast" role="status"><Icon n="file-text" /><p>{note}</p><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={() => setNote('')}><Icon n="x" /></button></div>}
      {groupMenu && <Menu x={groupMenu.x} y={groupMenu.y} alignRight={groupMenu.right} label={groupMenu.group.name} onClose={closeGroupMenu} items={groupItems(groupMenu.group)} />}
      {editing && <EditDialog book={editing} dir={p.booksDir} onClose={() => setEditing(null)} />}
      {tagging && <TagDialog books={books} book={tagging} onClose={() => setTagging(null)} />}
      {reviewing && <ReviewDialog {...reviewing} dir={p.booksDir} onClose={() => setReviewing(null)} />}
      {placing && <CollectionDialog books={books} {...placing} onClose={() => setPlacing(null)} />}
      {removing && <RemoveDialog book={removing} onClose={() => setRemoving(null)} />}
    </div>
  );
}

/** The phone has no books yet: they come from the PC through a folder kept in step (docs/phone.md). */
function PhoneEmpty() {
  const [err, setErr] = useState('');
  return (
    <div className="empty-lib">
      <span className="s-k">{T.library.empty}</span>
      <h2>{T.library.none}</h2>
      <p className="muted">{T.phone.none}</p>
      <ol className="ph-steps">{T.phone.steps.map((x) => <li key={x}>{x}</li>)}</ol>
      <button className="btn" onClick={() => phone.browse('https://syncthing.net/downloads/').catch((e) => setErr(plain(e).text))}><Icon n="external-link" c="icon-sm" /> {T.phone.getSync}</button>
      {err && <p className="set-err" role="alert">{err}</p>}
    </div>
  );
}

/** The folder with the books can't be reached, which is not the same as having none. */
function FolderLost(p: { dir: string; onLook: () => Promise<boolean>; onSettings: () => void }) {
  const [still, setStill] = useState(false);
  const look = () => { setStill(false); p.onLook().then((there) => setStill(!there), () => setStill(true)); };
  return (
    <div className="empty-lib">
      <span className="s-k">{T.library.lostK}</span>
      <h2>{T.library.lost}</h2>
      <p className="muted">{T.library.lostSub[0]}<span className="path">{p.dir}</span>{T.library.lostSub[1]}</p>
      <div className="row">
        <button className="btn btn-primary" onClick={look}><Icon n="refresh-cw" c="icon-sm" /> {T.library.lostLook}</button>
        <button className="btn" onClick={p.onSettings}><Icon n="folder" c="icon-sm" /> {T.library.lostPick}</button>
      </div>
      <p className="muted" role="status">{still ? T.library.lostStill : ''}</p>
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
      <div className="dialog-head"><h2>{T.library.removeQ}</h2></div>
      <div className="dialog-body">
        <p><b>{p.book.title}</b>{T.library.removeSub}</p>
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
      <div className="dialog-foot">
        <button className="btn" autoFocus onClick={() => ref.current?.close()}>{T.common.cancel}</button>
        <button className="btn btn-danger" onClick={remove}><Icon n="trash-2" c="icon-sm" /> {T.common.remove}</button>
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
      <span className="grow"><b>{T.library.cannot}</b><small>{T.library.cannotSub}</small></span>
    </div>
  );
  return (
    <section className="setup-note" aria-live="polite">
      <span className="s-k">{T.library.settingUp}</span>
      <h2>{status.running ? T.library.getReady : T.library.needs}</h2>
      <p className="muted">{status.running
        ? T.library.getReadySub
        : T.library.needsSub}</p>
      <div className="list"><SetupList repair={!status.running} /></div>
    </section>
  );
}
