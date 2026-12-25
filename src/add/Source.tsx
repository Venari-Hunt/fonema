import { useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { api, type Episode, type Found, type NewBook, type Show, type ShowHit } from '../shared/api';
import { initials, span } from '../shared/format';
import { plain } from '../shared/errors';
import { Arc, Icon, Segmented } from '../shared/ui';
import { isYtdlpMissing, useYtdlp } from '../shared/ytdlp';
import { asLink, asName, episodeBook, isBook, pickedAs, showError, wholeAs, wholeBook } from './domain/shows';
import { Episodes, ShowSearch } from './Shows';

const AUDIO = ['mp3', 'm4a', 'm4b', 'aac', 'wav', 'flac', 'ogg', 'opus', 'webm', 'mp4', 'mkv'];
const TEXT = ['epub', 'pdf', 'txt'];
const ext = (p: string) => p.split('.').pop()?.toLowerCase() ?? '';
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** What a book is made from (a link or an audio file, and its text), shared by Add book and the first-run intro. */
export function useSource(first = '') {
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

  const pickAudio = async () => {
    const f = await open({ multiple: false, filters: [{ name: 'Audio', extensions: AUDIO }] });
    if (typeof f === 'string') takeFile(f);
  };
  const pickText = async () => {
    const f = await open({ multiple: false, filters: [{ name: 'Book text', extensions: TEXT }] });
    if (typeof f === 'string') setText(f);
  };

  // files dropped on the window: audio goes to the source, EPUB/PDF/TXT to the book text
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== 'drop') return;
      for (const path of e.payload.paths) {
        if (TEXT.includes(ext(path))) setText(path);
        else if (AUDIO.includes(ext(path))) { setKind('file'); takeFile(path); }
      }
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
  const add = async (how: Pick<NewBook, 'language' | 'findSpeakers' | 'waitAll'>, named: Partial<Pick<Found, 'title' | 'author'>> = {}) => {
    if (!found) return false;
    setErr('');
    setAddFailed(false);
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
  const pick = (v: 'link' | 'file') => { setKind(v); clear(); };
  const pickInstead = () => { pick('file'); pickAudio(); };
  const again = () => { if (kind === 'file') takeFile(file); else if (lookAgain.current) lookAgain.current(); else setRetry(retry + 1); };
  /** episodes are being ticked: nothing else to decide yet */
  const picking = !!show && !found;
  /** a podcast is being looked for by its name: there is no audio yet to set anything for */
  const searching = !!name && !show;
  return { kind, pick, link, setLink, file, found, err, why, addFailed, busy, slow, text, setText, pickAudio, pickText, pickInstead, again, add,
    name, hits, findShows, openShow, closeShow, show, find, setFind, picks, tick, takePicks, whole, takeWhole, unfold, picking, searching };
}
export type Source = ReturnType<typeof useSource>;

/** The link or file, its look-up, what went wrong and what was found. named: shown instead of the file's own title. */
export function SourceFields({ s, autoFocus, onAddAgain, named }: { s: Source; autoFocus?: boolean; onAddAgain: () => void; named?: { title: string; author: string } }) {
  const { kind, link, file, found, err, why, addFailed, busy, slow } = s;
  const yt = useYtdlp();
  const about = showError(why.text);
  const title = named?.title ?? found?.title ?? '';
  return (
    <>
      <Segmented label="Source" value={kind} onChange={s.pick}
        options={[['link', <><Icon n="link" c="icon-sm" /> Link</>], ['file', <><Icon n="upload" c="icon-sm" /> Audio file</>]]} />
      {kind === 'link' ? (
        <div className="field"><label htmlFor="lnk">Link, or a podcast’s name</label><input id="lnk" className="input" autoFocus={autoFocus} placeholder="https://youtu.be/… or Planet Money" value={link} onChange={(e) => s.setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && s.name && !busy) { e.preventDefault(); s.findShows(); } }} aria-invalid={err && !addFailed && !why.offline ? 'true' : undefined} aria-describedby={err ? 'add-err' : undefined} /></div>
      ) : (
        <div className="field"><label>Audio file</label>
          <button className={`drop${file ? ' has' : ''}`} onClick={s.pickAudio}>
            <Icon n={file ? 'file' : 'upload'} />
            <span className="fd-main"><span className="list-title">{file ? base(file) : 'Drop an audio file, or pick one'}</span><span className="list-sub">{file ? 'Click to pick another' : 'MP3, M4A, M4B (with chapters), WAV, FLAC, OGG'}</span></span>
          </button>
        </div>
      )}
      {busy && <div className="found"><span className="cover look-up"><Arc /></span><span className="fd-main"><span className="list-title">Looking it up…</span><span className="list-sub">{slow ? 'This site is slow to answer; still looking' : 'Title, length and chapters, or a show’s episodes'}</span></span></div>}
      {err && (
        <div className="alert" role="alert" id="add-err" style={{ '--tone': 'var(--color-negative)', '--tone-soft': 'var(--color-negative-soft)' } as React.CSSProperties}>
          <Icon n="circle-x" /><div className="alert-content"><p className="alert-title">{addFailed ? 'Couldn’t add the book' : why.offline ? 'You’re offline' : about ? about.title : kind === 'file' ? 'Couldn’t read the file' : 'Couldn’t get the audio'}</p>
            <p className="alert-body" title={why.detail || undefined}>{about && !addFailed ? about.text : why.offline ? 'A link needs the internet; Fonema looks it up again when you’re back. An audio file on this PC works now, and so do the books you already have.' : yt.err || why.text}</p>
            <div className="alert-actions">
              {isYtdlpMissing(err) ? <button className="btn btn-sm btn-primary" disabled={yt.busy} onClick={() => yt.get().then((ok) => { if (ok) s.again(); })}><Icon n="download" c="icon-sm" /> {yt.busy ? 'Downloading…' : 'Get yt-dlp'}</button>
                : <button className="btn btn-sm" onClick={addFailed ? onAddAgain : s.again}><Icon n="refresh-cw" c="icon-sm" /> Try again</button>}
              {kind === 'link' && !addFailed && <button className="btn btn-sm" onClick={s.pickInstead}><Icon n="upload" c="icon-sm" /> Pick an audio file</button>}
            </div>
          </div>
        </div>
      )}
      {s.searching && <ShowSearch s={s} />}
      {s.show && <Episodes s={s} />}
      {found && !s.show && (
        <div className="found"><span className="cover" style={{ '--tone': 'var(--color-violet)' } as React.CSSProperties}>{initials(title)}</span>
          <span className="fd-main"><span className="list-title">{title}</span><span className="list-sub">{[found.site, named?.author ?? found.author, found.duration ? span(found.duration) : '', found.chapters.length > 1 ? `${found.chapters.length} chapters found` : ''].filter(Boolean).join(' · ')}</span></span>
        </div>
      )}
    </>
  );
}

/** The book's text, optional: what fixes misheard words and names. */
export function TextField({ s, later }: { s: Source; later?: string }) {
  const { text, setText, pickText } = s;
  return (
      <div className="field"><label>Book text <span className="muted opt">optional</span></label>
        {text ? (
          <div className="drop has"><Icon n="file-text" /><span className="fd-main"><span className="list-title">{base(text)}</span><span className="list-sub">Every word will match the book: names, spelling, punctuation. Also lets you read without audio</span></span><button className="btn btn-ghost btn-sm btn-icon" aria-label="Remove book text" onClick={() => setText('')}><Icon n="x" /></button></div>
        ) : (
          <button className="drop" onClick={pickText}><Icon n="upload" /><span className="fd-main"><span className="list-title">Drop an EPUB, PDF or TXT, or pick a file</span><span className="list-sub">{later ?? 'Without it, words are as heard and names can come out misspelled. With it, they match the book'}</span></span></button>
        )}
      </div>
  );
}
