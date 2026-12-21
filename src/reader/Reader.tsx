import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, on, type Book, type Now, type RawWord } from '../shared/api';
import { clock, span, speedOf, voiceName } from '../shared/format';
import { useLook } from '../shared/look';
import { Arc, Icon, TitleBar } from '../shared/ui';
import { Engine, topIn } from './engine';
import { shape } from './domain/shape';
import { Lines } from './components/Lines';
import { LookPanel } from './components/LookPanel';
import { Rail, type Chap } from './components/Rail';

type Props = {
  book: Book; now: Now; ahead?: Book;
  onLibrary: () => void; onSettings: () => void; onFirstOpen: () => void;
};

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

export function Reader({ book, now, ahead, onLibrary, onSettings, onFirstOpen }: Props) {
  const look = useLook();
  const [mode, setMode] = useState<'listen' | 'read'>('listen');
  const [raw, setRaw] = useState<RawWord[]>([]);
  const [src, setSrc] = useState('');
  const [pop, setPop] = useState<'' | 'look' | 'find' | 'marks'>('');
  const [left, setLeft] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [vol, setVol] = useState(70);
  const [savedAgo, setSavedAgo] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState(0);

  const appRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const eng = useRef<Engine | null>(null);
  const count = useRef(0);

  // words: load once, then append as pieces arrive
  useEffect(() => {
    let live = true;
    count.current = 0;
    setRaw([]);
    const pull = async () => {
      const more = await api.words(book.id, count.current);
      if (!live || !more.length) return;
      count.current += more.length;
      setRaw((r) => r.concat(more));
    };
    pull();
    const un = on.words((id) => { if (id === book.id) pull(); });
    const unReset = on.wordsReset((id) => { if (id === book.id) { count.current = 0; setRaw([]); pull(); } });
    return () => { live = false; un.then((f) => f()); unReset.then((f) => f()); };
  }, [book.id]);

  const hasAudio = !!book.audio;
  useEffect(() => { if (hasAudio) api.audioUrl(book.id).then(setSrc); }, [book.id, hasAudio]);

  const shaped = useMemo(() => shape(raw), [raw]);
  const chaps: Chap[] = useMemo(() => {
    const list = book.chapters.length ? book.chapters : [{ title: book.title, start: 0 }];
    return list.map((c, i) => ({ title: c.title || `Chapter ${i + 1}`, start: c.start, end: list[i + 1]?.start ?? book.duration }));
  }, [book.chapters, book.title, book.duration]);
  const [chap, setChap] = useState(() => Math.max(0, chaps.findLastIndex((c) => c.start <= (book.position || book.startAt))));
  const ch = chaps[chap] ?? chaps[0];
  const lineFrom = useMemo(() => shaped.lines.findIndex((l) => l.t0 >= ch.start - 0.01), [shaped, ch]);
  const lineTo = useMemo(() => { const k = shaped.lines.findIndex((l) => l.t0 >= ch.end - 0.01); return k < 0 ? shaped.lines.length : k; }, [shaped, ch]);

  const voices = book.voices;
  const voice = useCallback((v: number): [string, string] => [voiceName(voices[v]?.name ?? '', v), voices[v]?.color || 'info'], [voices]);

  // engine: one per mounted reader; layout effects so it exists before the first bind below
  useLayoutEffect(() => {
    const app = appRef.current, page = pageRef.current, audio = audioRef.current;
    if (!app || !page || !audio) return;
    const e = new Engine(app, page, audio);
    e.onLeave = setLeft;
    e.onPlaying = setPlaying;
    e.onSave = (t) => { api.updateBook(book.id, { position: t }).then(() => setSavedAgo(Date.now())); };
    eng.current = e;
    return () => { e.onSave(audio.currentTime); e.destroy(); eng.current = null; };
  }, [book.id]);

  useLayoutEffect(() => {
    const e = eng.current;
    if (!e) return;
    e.voices = voice;
    e.duration = book.duration;
    e.readyTo = book.status === 'ready' ? book.duration : book.transcribedTo;
    e.onChapterNeeded = (t) => {
      const k = chaps.findLastIndex((c) => c.start <= t + 0.01);
      if (k >= 0 && k !== chap) setChap(k);
    };
  }, [voice, book.duration, book.transcribedTo, book.status, chaps, chap]);

  useLayoutEffect(() => {
    const e = eng.current;
    if (!e) return;
    e.setData(shaped.words, shaped.lines);
    e.bind();
  }, [shaped, chap, mode, book.showNames]);

  // start where the reader left off
  const started = useRef('');
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src || started.current === book.id) return;
    const go = () => { audio.currentTime = book.position || book.startAt; eng.current?.paint(true); };
    started.current = book.id;
    if (audio.readyState >= 1) go(); else audio.addEventListener('loadedmetadata', go, { once: true });
  }, [src, book.id, book.position, book.startAt]);

  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = speed; }, [speed]);
  useEffect(() => { if (audioRef.current) audioRef.current.volume = vol / 100; }, [vol]);

  // close popovers on Esc or a click outside
  useEffect(() => {
    const close = () => setPop('');
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === ' ' && mode === 'listen' && !(e.target as HTMLElement).closest('input, button, textarea, select')) { e.preventDefault(); eng.current?.togglePlay(); }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', key); };
  }, [mode]);

  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 5000); return () => clearInterval(i); }, []);

  // read mode: your place is the line at the top of the view
  const onScroll = () => {
    if (mode !== 'read' || !pageRef.current) return;
    const page = pageRef.current, top = page.scrollTop + page.clientHeight * 0.3;
    const lns = page.querySelectorAll<HTMLElement>('.ln[data-l]');
    let best = lns[0];
    for (const l of lns) { if (topIn(l, page) <= top) best = l; else break; }
    if (best) setPlace(+best.dataset.l!);
  };

  const pageClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const w = t.closest<HTMLElement>('.w[data-i]');
    const g = t.closest<HTMLElement>('.gut');
    const x = w ? shaped.words[+w.dataset.i!]?.t : g ? +(g.closest<HTMLElement>('.ln')!.dataset.t!) : null;
    if (x == null) return;
    if (mode === 'read') { const ln = t.closest<HTMLElement>('.ln'); if (ln) setPlace(+ln.dataset.l!); return; }
    eng.current?.seek(x);
  };

  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const go = (x: number) => { const r = el.getBoundingClientRect(); eng.current?.seek(((x - r.left) / r.width) * book.duration); };
    go(e.clientX);
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => go(m.clientX);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', () => el.removeEventListener('pointermove', move), { once: true });
  };

  const listenFrom = (t: number) => {
    setMode('listen');
    requestAnimationFrame(() => { eng.current?.seek(t); audioRef.current?.play(); });
  };

  const goChapter = (i: number) => {
    setChap(i);
    if (mode === 'listen') eng.current?.seek(chaps[i].start);
    else requestAnimationFrame(() => pageRef.current?.scrollTo({ top: 0 }));
  };

  const addMark = () => {
    const t = audioRef.current?.currentTime ?? 0;
    const li = shaped.words[Math.max(0, eng.current?.cur ?? 0)]?.line ?? 0;
    const L = shaped.lines[li];
    const text = L ? shaped.words.slice(L.from, L.to).map((w) => w.w).join(' ') : clock(t);
    api.updateBook(book.id, { bookmarks: [...book.bookmarks, { t, text }].sort((a, b) => a.t - b.t) });
  };

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const out: { t: number; text: string }[] = [];
    for (const L of shaped.lines) {
      const text = shaped.words.slice(L.from, L.to).map((w) => w.w).join(' ');
      if (text.toLowerCase().includes(q)) out.push({ t: L.t0, text });
      if (out.length >= 50) break;
    }
    return out;
  }, [query, shaped]);
  const jump = (t: number) => {
    setPop('');
    const k = chaps.findLastIndex((c) => c.start <= t + 0.01);
    if (k >= 0) setChap(k);
    if (mode === 'listen') requestAnimationFrame(() => eng.current?.seek(t));
    else requestAnimationFrame(() => {
      const li = shaped.lines.findIndex((l) => l.t0 >= t - 0.01);
      pageRef.current?.querySelector<HTMLElement>(`.ln[data-l="${li}"]`)?.scrollIntoView({ block: 'center' });
      setPlace(li);
    });
  };

  // states before the text exists
  const pct = book.duration ? Math.floor((book.transcribedTo / book.duration) * 100) : 0;
  const waitingAll = book.waitAll && book.status !== 'ready';
  const empty = !raw.length || waitingAll;
  const chapterDone = book.status === 'ready' || book.transcribedTo >= ch.end - 0.5;
  const placeLine = shaped.lines[place];
  const placeText = placeLine ? shaped.words.slice(placeLine.from, Math.min(placeLine.to, placeLine.from + 5)).map((w) => w.w).join(' ') : '';
  const readyPct = book.duration ? ((book.status === 'ready' ? book.duration : book.transcribedTo) / book.duration) * 100 : 0;
  const nowVoice = voice(0);

  useEffect(() => { if (!book.firstOpened && book.voices.length && raw.length && !waitingAll) onFirstOpen(); }, [book.firstOpened, book.voices.length, raw.length, waitingAll, onFirstOpen]);

  return (
    <div className="app" data-screen={mode} ref={appRef}>
      <TitleBar />
      <header className="bar">
        <button className="btn btn-ghost btn-sm" onClick={onLibrary}><Icon n="arrow-left" /> Library</button>
        <div className="book"><b>{book.title}</b><small>{[book.author, book.site].filter(Boolean).join(' · ')}</small></div>
        <div className="segmented" role="group" aria-label="Mode">
          <button aria-pressed={mode === 'listen'} onClick={() => setMode('listen')}><Icon n="volume-2" c="icon-sm" /> Listen</button>
          <button aria-pressed={mode === 'read'} onClick={() => { audioRef.current?.pause(); setMode('read'); }}><Icon n="file-text" c="icon-sm" /> Read</button>
        </div>
        <div className="bar-tools" onClick={(e) => e.stopPropagation()}>
          <div className="look-wrap">
            <button className="btn btn-ghost btn-sm btn-icon" aria-label="Reading look" aria-expanded={pop === 'look'} onClick={() => setPop(pop === 'look' ? '' : 'look')}><Icon n="sliders-horizontal" /></button>
            {pop === 'look' && <LookPanel />}
          </div>
          <div className="look-wrap">
            <button className="btn btn-ghost btn-sm btn-icon" aria-label="Find in book" aria-expanded={pop === 'find'} onClick={() => setPop(pop === 'find' ? '' : 'find')}><Icon n="search" /></button>
            {pop === 'find' && (
              <div className="sleep-pop look find" role="dialog" aria-label="Find in book">
                <h3>Find in book</h3>
                <div className="look-body">
                  <input className="input" autoFocus placeholder="A word or a phrase" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find" />
                  <div className="hits thin-scroll">
                    {query.trim().length >= 2 && !hits.length && <p className="muted hit-none">Nothing found in the text so far.</p>}
                    {hits.map((h, i) => <button key={i} className="hit" onClick={() => jump(h.t)}><span className="tnum muted">{clock(h.t)}</span><span>{h.text}</span></button>)}
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="look-wrap">
            <button className="btn btn-ghost btn-sm btn-icon" aria-label="Bookmarks" aria-expanded={pop === 'marks'} onClick={() => setPop(pop === 'marks' ? '' : 'marks')}><Icon n="bookmark" /></button>
            {pop === 'marks' && (
              <div className="sleep-pop look find" role="dialog" aria-label="Bookmarks">
                <h3>Bookmarks</h3>
                <div className="look-body">
                  <button className="btn btn-sm add-mark" onClick={addMark} disabled={!raw.length}><Icon n="plus" c="icon-sm" /> Bookmark this line</button>
                  <div className="hits thin-scroll">
                    {!book.bookmarks.length && <p className="muted hit-none">No bookmarks yet.</p>}
                    {book.bookmarks.map((b, i) => (
                      <div key={i} className="hit-row">
                        <button className="hit" onClick={() => jump(b.t)}><span className="tnum muted">{clock(b.t)}</span><span>{b.text}</span></button>
                        <button className="btn btn-ghost btn-sm btn-icon" aria-label="Remove bookmark" onClick={() => api.updateBook(book.id, { bookmarks: book.bookmarks.filter((_, k) => k !== i) })}><Icon n="x" /></button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
          <button className="btn btn-ghost btn-sm btn-icon" aria-label="Settings" onClick={onSettings}><Icon n="settings" /></button>
        </div>
      </header>

      <div className="work">
        <Rail book={book} now={now} chaps={chaps} cur={chap} ahead={ahead} onChapter={goChapter} />
        <div className="reader-cell">
          <section className="page-r thin-scroll" ref={pageRef} aria-label="Book text" tabIndex={0} onClick={pageClick} onScroll={onScroll}>
            <div className="col">
              <p className="ch-label">{chaps.length > 1 ? `Chapter ${chap + 1}` : book.author || ' '}</p>
              <h2 className="ch-title">{ch.title}</h2>
              {empty ? (
                <div className="catch start">
                  {book.status === 'failed' ? <Icon n="triangle-alert" /> : <Arc />}
                  <span>
                    <b>{book.status === 'failed' ? 'Transcribing stopped' : book.status === 'downloading' ? 'Getting the audio' : waitingAll ? 'Transcribing the whole book' : 'Getting the first minutes ready'}</b>
                    <small>{book.status === 'failed' ? book.error
                      : book.status === 'downloading' ? `${Math.floor(book.progress * 100)}% downloaded. Transcribing starts right after.`
                        : waitingAll ? `${pct}% done · about ${span((book.duration - book.transcribedTo) / speedOf(book))} left. It opens when the whole book is ready.`
                          : 'The text appears in about a minute; the rest keeps going in the background.'}</small>
                  </span>
                </div>
              ) : (
                <>
                  {lineFrom >= 0 && <Lines words={shaped.words} lines={shaped.lines} from={lineFrom} to={lineTo} voice={voice} showNames={look.voices ? book.showNames : 'never'} />}
                  {lineFrom < 0 && !chapterDone && <div className="more muted"><Icon n="ellipsis" /> This chapter isn’t transcribed yet · starts at {clock(ch.start)}</div>}
                  {mode === 'listen' && <div className="catch" data-caught hidden><Icon n="sparkles" /><span><b>The text is catching up</b><small>Audio keeps playing; the next lines arrive in about {Math.max(10, Math.round(1200 / speedOf(book) / 6))} s. Your GPU is on {chaps.length > 1 ? `chapter ${chaps.findLastIndex((c) => c.start <= book.transcribedTo) + 1}` : clock(book.transcribedTo)}.</small></span></div>}
                  {!chapterDone && lineFrom >= 0 && <div className="more muted"><Icon n="ellipsis" /> {chaps.length > 1 ? `Chapter ${chap + 1}` : 'The book'} goes on · {span(ch.end - Math.max(ch.start, book.transcribedTo))}</div>}
                </>
              )}
            </div>
          </section>
          <div className="rsvp" aria-live="off">
            <div className="rsvp-top"><div className="recap" hidden><p className="recap-k">Just said</p><div className="recap-lines"></div><div className="recap-foot"><span className="muted"><span data-foot>Starts again in </span><b className="tnum" data-left>3 s</b></span><button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); eng.current?.stayPaused(); }}><Icon n="pause" c="icon-sm" /> Stay paused</button></div><div className="drain"><span data-drain></span></div></div></div>
            <div className="rsvp-word"><span className="pre"></span><span className="piv"></span><span className="post"></span></div>
            <div className="rsvp-bot"><span className="wvoice"><span className="vdot"></span><span data-wvoice></span></span></div>
          </div>
          {left && mode === 'listen' && <button className="btn btn-sm back-now" onClick={() => eng.current?.backToNow()}><Icon n="play" c="icon-sm" /> Back to now</button>}
        </div>
      </div>

      <audio ref={audioRef} src={src || undefined} preload="auto" />
      {mode === 'read' ? (
        <footer className="player read-foot">
          <div className="pl-side"><small><Icon n="bookmark" c="icon-sm" /> Your place: line {place + 1}{placeText ? ` · “${placeText}”` : ''}</small></div>
          <div className="pl-mid"><button className="btn btn-sm" disabled={!placeLine} onClick={() => placeLine && listenFrom(placeLine.t0)}><Icon n="play" c="icon-sm" /> Listen from here</button></div>
          <div className="pl-side end"><Saved ago={savedAgo} /></div>
        </footer>
      ) : (
        <footer className="player">
          <div className="pl-side"><span className="now-voice"><span className="vdot" style={{ '--tone': `var(--color-${nowVoice[1]})` } as React.CSSProperties}></span><b data-voice>{nowVoice[0]}</b></span><small>{chaps.length > 1 ? `Chapter ${chap + 1} · ` : ''}{ch.title}</small></div>
          <div className="pl-mid">
            <div className="pl-keys">
              <button className="btn btn-ghost btn-sm btn-icon" aria-label="Back 15 seconds" onClick={() => eng.current?.seek((audioRef.current?.currentTime ?? 0) - 15)}><Icon n="undo-2" /></button>
              <button className="btn-play" aria-label={playing ? 'Pause' : 'Play'} disabled={!src || waitingAll} onClick={(e) => { e.stopPropagation(); eng.current?.togglePlay(); }}><Icon n={playing ? 'pause' : 'play'} /></button>
              <button className="btn btn-ghost btn-sm btn-icon" aria-label="Forward 15 seconds" onClick={() => eng.current?.seek((audioRef.current?.currentTime ?? 0) + 15)}><Icon n="redo-2" /></button>
            </div>
            <div className="pl-prog"><span className="tnum" data-pos>{clock(book.position)}</span><div className="scrub" onPointerDown={scrub}><span className="ready" style={{ width: readyPct + '%' }}></span><span className="done" data-done></span><span className="head" data-head></span></div><span className="tnum muted">{clock(book.duration)}</span></div>
          </div>
          <div className="pl-side end">
            <button className="btn btn-ghost btn-sm" aria-label="Speed" onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}>{speed}×</button>
            <span className="vol"><Icon n="volume-2" c="icon-sm" /><input className="range" type="range" min={0} max={100} value={vol} aria-label="Volume" onChange={(e) => setVol(+e.target.value)} /></span>
            <Saved ago={savedAgo} />
          </div>
        </footer>
      )}
    </div>
  );
}

/** The mock's "Synced" chip; until phone sync exists it says what is true: the place is saved in the books folder. */
function Saved({ ago }: { ago: number | null }) {
  const s = ago ? Math.round((Date.now() - ago) / 1000) : null;
  return <span className="sync" title={s == null ? 'Your place is saved in the books folder' : `Place saved in the books folder · ${s} s ago`}><Icon n="refresh-cw" c="icon-sm" />Saved</span>;
}
