import { useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { api, type Book, type Episode, type Found, type FoundText, type NewBook, type Show, type ShowHit } from '../shared/api';
import { AUDIO_FILES, BOOK_FILES, kindOf } from '../shared/files';
import { initials, num, span } from '../shared/format';
import { plain } from '../shared/errors';
import { ReportError } from '../shared/FailNote';
import { Arc, Icon, Segmented } from '../shared/ui';
import { isYtdlpMissing, useYtdlp } from '../shared/ytdlp';
import { isMany } from './domain/many';
import { asLink, asName, episodeBook, isBook, pickedAs, showError, wholeAs, wholeBook } from './domain/shows';
import { Episodes, ShowSearch } from './Shows';
import { T } from '../text';

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** What a book is made from (a link or an audio file, and its text), shared by Add book and the first-run intro.
 * into: only audio is wanted, for this book. onMany: takes what is more than one book's (Many.tsx). */
export function useSource(first = '', into?: Book, onMany?: (paths: string[]) => void) {
  const [kind, setKind] = useState<'link' | 'file'>('link');
  const [link, setLink] = useState(first);
  const [file, setFile] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [err, setErr] = useState('');
  // the last step failed, not the look-up: Try again adds instead of looking up
  const [addFailed, setAddFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  // a book file and no audio to go with it: a book to read, looked into as soon as it is picked
  const [read, setRead] = useState<FoundText | null>(null);
  const [readErr, setReadErr] = useState('');
  const reading = !!text && !(kind === 'link' ? link.trim() : file);
  useEffect(() => {
    setRead(null);
    setReadErr('');
    if (!reading) return;
    let live = true;
    api.probeText(text).then((f) => { if (live) setRead(f); }, (e) => { if (live) setReadErr(String(e)); });
    return () => { live = false; };
  }, [text, reading]);
  const seq = useRef(0);
  // podcasts: what a name found, the show that is open, and its ticked episodes. found stays null until they are taken.
  const [hits, setHits] = useState<ShowHit[] | null>(null);
  const [show, setShow] = useState<Show | null>(null);
  const [find, setFind] = useState('');
  const [picks, setPicks] = useState<Episode[]>([]);
  /** a book in parts, taken as one book */
  const [whole, setWhole] = useState(false);
  const lookAgain = useRef<(() => void) | null>(null);
  const name = kind === 'link' ? asName(link) : '';
  const clear = () => { seq.current++; setBusy(false); setFound(null); setErr(''); setAddFailed(false); setShow(null); setWhole(false); setPicks([]); setFind(''); lookAgain.current = null; };
  const takeWhole = (s: Show) => { setPicks([]); setFind(''); setWhole(true); setFound(wholeAs(s)); };
  const take = (f: Found) => {
    if (!f.show) { setFound(f); return; }
    setShow(f.show);
    setFind(f.show.find);
    if (isBook(f.show) && !f.show.find) takeWhole(f.show);
  };

  // some sites take a while to answer: say so instead of looking stuck
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!busy) return;
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [busy, link, file]);

  // look the link up as it is typed or pasted
  useEffect(() => {
    if (kind !== 'link') return;
    const url = asLink(link);
    clear();
    setHits(null);
    // also ends a look-up still on its way
    const n = ++seq.current;
    if (!url) { setBusy(false); return; }
    setBusy(true);
    const t = setTimeout(() => {
      api.probeLink(url)
        .then((f) => { if (n === seq.current) take(f); })
        .catch((e) => { if (n === seq.current) setErr(String(e)); })
        .finally(() => { if (n === seq.current) setBusy(false); });
    }, 500);
    return () => clearTimeout(t);
  }, [link, kind, retry]);

  /** A look-up the reader asked for: a podcast's name, or one of the shows it found. */
  const look = <T,>(ask: () => Promise<T>, done: (v: T) => void) => {
    clear();
    setBusy(true);
    lookAgain.current = () => look(ask, done);
    const n = ++seq.current;
    ask().then((v) => { if (n === seq.current) done(v); })
      .catch((e) => { if (n === seq.current) setErr(String(e)); })
      .finally(() => { if (n === seq.current) setBusy(false); });
  };
  const findShows = () => { setHits(null); look(() => api.findShows(name), setHits); };
  const openShow = (h: ShowHit) => look(() => api.probeLink(h.url), take);
  const tick = (e: Episode) => setPicks((all) => (all.includes(e) ? all.filter((x) => x !== e) : [...all, e]));
  /** The ticked episodes are the ones to add: in the show's order, whatever order they were ticked in. */
  const takePicks = () => {
    if (!show || !picks.length) return;
    const inOrder = show.episodes.filter((e) => picks.includes(e));
    setPicks(inOrder);
    setFound(pickedAs(show, inOrder));
  };
  const unfold = () => { setFound(null); setWhole(false); setErr(''); setAddFailed(false); };
  const closeShow = () => clear();

  const takeFile = (path: string) => {
    setFile(path);
    clear();
    setBusy(true);
    const n = ++seq.current;
    api.probeFile(path)
      .then((f) => { if (n === seq.current) setFound(f); })
      .catch((e) => { if (n === seq.current) setErr(String(e)); })
      .finally(() => { if (n === seq.current) setBusy(false); });
  };

  /** Files picked or dropped: audio goes to the source, a book file to the book text. */
  const takeFiles = (paths: string[]) => {
    if (onMany && isMany(paths.map(kindOf))) { onMany(paths); return; }
    for (const path of paths) {
      if (kindOf(path) === 'text') { if (!into) setText(path); } else if (kindOf(path) === 'audio') { setKind('file'); takeFile(path); }
    }
  };
  const pickAudio = async () => {
    const f = await open({ multiple: !!onMany, filters: [{ name: into ? T.add.audio : T.add.either, extensions: into ? AUDIO_FILES : [...AUDIO_FILES, ...BOOK_FILES] }] });
    if (f?.length) takeFiles([f].flat());
  };
  const pickText = async () => {
    const f = await open({ multiple: false, filters: [{ name: T.library.bookText, extensions: BOOK_FILES }] });
    if (typeof f === 'string') setText(f);
  };

  const dropped = useRef(takeFiles);
  dropped.current = takeFiles;
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === 'drop' && e.payload.paths.length) dropped.current(e.payload.paths);
    });
    return () => { un.then((f) => f()); };
  }, []);

  const why = plain(err);
  // back online: look the link up again by itself
  useEffect(() => {
    if (!why.offline || kind !== 'link') return;
    const again = () => { if (lookAgain.current) lookAgain.current(); else setRetry((n) => n + 1); };
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [why.offline, kind]);

  /** Adds the book; false when it couldn't (the reason shows in SourceFields or AddError). named: a title and author known better than the file's tags. */
  const add = async (how: Pick<NewBook, 'language' | 'findSpeakers' | 'waitAll' | 'joins'>, named: Partial<Pick<Found, 'title' | 'author'>> = {}) => {
    if (!found && !read) return false;
    setErr('');
    setAddFailed(false);
    if (!found) {
      try { await api.addTextBook(text); return true; } catch (e) { setErr(String(e)); setAddFailed(true); return false; }
    }
    // one that couldn't be added stops the rest; Try again goes on with the ones still ticked
    let left = picks;
    try {
      if (show && whole) {
        await api.addBook({ ...wholeBook(show), textFile: text, ...how });
        return true;
      }
      if (show) {
        for (const e of picks) {
          await api.addBook({ ...episodeBook(show, e), textFile: picks.length === 1 ? text : '', ...how });
          left = left.slice(1);
        }
        return true;
      }
      await api.addBook({
        source: kind === 'link' ? asLink(link) : file, title: found.title, author: found.author, site: found.site,
        duration: found.duration, chapters: found.chapters, textFile: text, ...named, ...how,
      });
      return true;
    } catch (e) {
      if (show && left.length < picks.length) { setPicks(left); setFound(pickedAs(show, left)); }
      setErr(String(e));
      setAddFailed(true);
      return false;
    }
  };
  const pick = (v: 'link' | 'file') => {
    if (v === kind) return;
    setKind(v);
    // the link is looked up again by its effect, the file here
    if (v === 'file' && file) takeFile(file); else clear();
  };
  /** ready for the next one */
  const empty = () => { setLink(''); setFile(''); clear(); };
  const pickInstead = () => { pick('file'); pickAudio(); };
  const again = () => { if (kind === 'file') takeFile(file); else if (lookAgain.current) lookAgain.current(); else setRetry(retry + 1); };
  /** episodes are being ticked: nothing else to decide yet */
  const picking = !!show && !found;
  /** a podcast is being looked for by its name: there is no audio yet to set anything for */
  const searching = !!name && !show;
  return { reading, read, readErr, kind, pick, link, setLink, file, found, err, why, addFailed, busy, slow, text, setText, pickAudio, pickText, pickInstead, again, add,
    name, hits, findShows, openShow, closeShow, show, find, setFind, picks, tick, takePicks, whole, takeWhole, unfold, picking, searching, into, takeFiles, empty, many: !!onMany };
}
export type Source = ReturnType<typeof useSource>;

/** The link or file, its look-up, what went wrong and what was found. named: shown instead of the file's own title. */
export function SourceFields({ s, autoFocus, onAddAgain, named }: { s: Source; autoFocus?: boolean; onAddAgain: () => void; named?: { title: string; author: string } }) {
  const { kind, link, file, found, err, why, addFailed, busy, slow } = s;
  const yt = useYtdlp();
  const about = showError(why.said);
  const failed = addFailed ? T.add.failAdd : why.offline ? T.add.offline : about ? about.title : kind === 'file' ? T.add.failFile : T.add.failAudio;
  const title = named?.title ?? found?.title ?? '';
  return (
    <>
      <Segmented label={T.add.source} value={kind} onChange={s.pick}
        options={[['link', <><Icon n="link" c="icon-sm" /> {T.add.link}</>], ['file', <><Icon n="upload" c="icon-sm" /> {T.add.file}</>]]} />
      {kind === 'link' ? (
        <div className="field"><label htmlFor="lnk">{T.add.linkLabel}</label><input id="lnk" className="input" autoFocus={autoFocus} placeholder={T.add.linkHint} value={link} onChange={(e) => s.setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && s.name && !busy) { e.preventDefault(); s.findShows(); } }} aria-invalid={err && !addFailed && !why.offline ? 'true' : undefined} aria-describedby={err ? 'add-err' : undefined} /></div>
      ) : (
        <div className="field"><label>{T.add.file}</label>
          <button className={`drop${file ? ' has' : ''}`} onClick={s.pickAudio}>
            <Icon n={file ? 'file' : 'upload'} />
            <span className="fd-main"><span className="list-title">{file ? base(file) : s.into ? T.add.dropAudio : s.many ? T.add.dropMany : T.add.drop}</span><span className="list-sub">{file ? T.add.another : s.into ? T.add.kindsAudio : T.add.kinds}</span></span>
          </button>
        </div>
      )}
      {busy && <div className="found"><span className="cover look-up"><Arc /></span><span className="fd-main"><span className="list-title">{T.add.looking}</span><span className="list-sub">{slow ? T.add.slow : T.add.lookingSub}</span></span></div>}
      {err && (
        <div className="alert" role="alert" id="add-err" style={{ '--tone': 'var(--color-negative)', '--tone-soft': 'var(--color-negative-soft)' } as React.CSSProperties}>
          <Icon n="circle-x" /><div className="alert-content"><p className="alert-title">{failed}</p>
            <p className="alert-body" title={why.detail || undefined}>{about && !addFailed ? about.text : why.offline ? T.add.offlineSub : yt.err || why.text}</p>
            <div className="alert-actions">
              {isYtdlpMissing(err) ? <button className="btn btn-sm btn-primary" disabled={yt.busy} onClick={() => yt.get().then((ok) => { if (ok) s.again(); })}><Icon n="download" c="icon-sm" /> {yt.busy ? T.add.downloading : T.add.getYt}</button>
                : <button className="btn btn-sm" onClick={addFailed ? onAddAgain : s.again}><Icon n="refresh-cw" c="icon-sm" /> {T.common.tryAgain}</button>}
              {kind === 'link' && !addFailed && <button className="btn btn-sm" onClick={s.pickInstead}><Icon n="upload" c="icon-sm" /> {T.add.pickFile}</button>}
              {!about && !isYtdlpMissing(err) && <ReportError title={failed} why={why} />}
            </div>
          </div>
        </div>
      )}
      {s.searching && <ShowSearch s={s} />}
      {s.show && <Episodes s={s} />}
      {found && !s.show && (
        <div className="found"><span className="cover" style={{ '--tone': 'var(--color-violet)' } as React.CSSProperties}>{initials(title)}</span>
          <span className="fd-main"><span className="list-title">{title}</span><span className="list-sub">{[found.site, named?.author ?? found.author, found.duration ? span(found.duration) : '', found.chapters.length > 1 ? T.add.chaptersFound(found.chapters.length) : ''].filter(Boolean).join(' · ')}</span></span>
        </div>
      )}
    </>
  );
}

/** What a book file on its own opens as: a book to read, without audio. */
export function ReadCard({ s }: { s: Source }) {
  const { reading, read, readErr } = s;
  if (!reading) return null;
  if (readErr) return (
    <div className="alert" role="alert" style={{ '--tone': 'var(--color-negative)', '--tone-soft': 'var(--color-negative-soft)' } as React.CSSProperties}>
      <Icon n="circle-x" /><div className="alert-content"><p className="alert-title">{T.add.failFile}</p><p className="alert-body">{plain(readErr).text}</p><div className="alert-actions"><ReportError title={T.add.failFile} why={plain(readErr)} /></div></div>
    </div>
  );
  if (!read) return <div className="found alone" role="status"><span className="cover look-up"><Arc /></span><span className="fd-main"><span className="list-title">{T.read.opening}</span><span className="list-sub">{base(s.text)}</span></span></div>;
  return (
    <div className="found alone" role="status"><span className="cover" style={{ '--tone': 'var(--color-violet)' } as React.CSSProperties}>{initials(read.title)}</span>
      <span className="fd-main"><span className="list-title">{read.title}</span><span className="list-sub">{[read.author, T.add.wordsFound(num(read.words)), read.chapters > 1 ? T.library.chapters(read.chapters) : ''].filter(Boolean).join(' · ')}</span></span>
    </div>
  );
}

/** The book's text, optional: what fixes misheard words and names, or what is read when there is no audio. alone: audio is not on offer. */
export function TextField({ s, later, alone }: { s: Source; later?: string; alone?: boolean }) {
  const { text, setText, pickText } = s;
  return (
      <div className="field"><label>{alone ? T.intro.toRead : <>{T.library.bookText} <span className="muted opt">{T.add.optional}</span></>}</label>
        {text ? (
          <div className="drop has"><Icon n="file-text" /><span className="fd-main"><span className="list-title">{base(text)}</span>{!(s.reading && s.readErr) && <span className="list-sub">{alone ? T.intro.toReadSub : s.reading ? T.add.textAlone : T.add.textHas}</span>}</span><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.add.textRemove} onClick={() => setText('')}><Icon n="x" /></button></div>
        ) : (
          <button className="drop" onClick={pickText}><Icon n="upload" /><span className="fd-main"><span className="list-title">{T.add.textDrop}</span><span className="list-sub">{alone ? T.intro.toReadSub : later ?? T.add.textSub}</span></span></button>
        )}
      </div>
  );
}
