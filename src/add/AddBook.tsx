import { useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { api, type Found } from '../shared/api';
import { initials, span, speedOf } from '../shared/format';
import { Arc, Icon, Segmented } from '../shared/ui';
import { isYtdlpMissing, useYtdlp } from '../shared/ytdlp';

const AUDIO = ['mp3', 'm4a', 'm4b', 'aac', 'wav', 'flac', 'ogg', 'opus', 'webm', 'mp4', 'mkv'];
const TEXT = ['epub', 'pdf', 'txt'];
const ext = (p: string) => p.split('.').pop()?.toLowerCase() ?? '';
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Add book: asks only what changes the transcription (owner, 2026-12-21). */
export function AddBook(p: { startDefault: 'stream' | 'all'; link?: string; onClose: () => void; onAdded: () => void }) {
  const [kind, setKind] = useState<'link' | 'file'>('link');
  const [link, setLink] = useState(p.link ?? '');
  const [file, setFile] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [err, setErr] = useState('');
  const yt = useYtdlp();
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [lang, setLang] = useState('auto');
  const [voices, setVoices] = useState<'find' | 'one'>('find');
  const [wait, setWait] = useState(p.startDefault === 'all');
  const [gpu, setGpu] = useState('');
  const [adding, setAdding] = useState(false);
  const seq = useRef(0);

  const [speed, setSpeed] = useState(speedOf());
  useEffect(() => {
    api.gpu().then(setGpu);
    api.books().then((all) => setSpeed(speedOf(undefined, all)));
  }, []);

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
    const url = link.trim();
    setFound(null);
    setErr('');
    if (!/^https?:\/\/\S+\.\S+/.test(url)) { setBusy(false); return; }
    const n = ++seq.current;
    setBusy(true);
    const t = setTimeout(() => {
      api.probeLink(url)
        .then((f) => { if (n === seq.current) setFound(f); })
        .catch((e) => { if (n === seq.current) setErr(String(e)); })
        .finally(() => { if (n === seq.current) setBusy(false); });
    }, 500);
    return () => clearTimeout(t);
  }, [link, kind, retry]);

  const takeFile = (path: string) => {
    setFile(path);
    setFound(null);
    setErr('');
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

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [p]);

  const add = async () => {
    if (!found) return;
    setAdding(true);
    try {
      await api.addBook({
        source: kind === 'link' ? link.trim() : file, title: found.title, author: found.author, site: found.site,
        duration: found.duration, chapters: found.chapters, textFile: text, language: lang,
        findSpeakers: voices === 'find', waitAll: wait,
      });
      p.onAdded();
    } catch (e) {
      setErr(String(e));
      setAdding(false);
    }
  };

  const whole = found?.duration ? span(found.duration / speed) : '';
  return (
    <>
      <div className="scrim" onClick={p.onClose}></div>
      <div className="dlg" role="dialog" aria-label="Add book" aria-modal="true">
        <div className="dialog-head"><h2>Add book</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label="Close" onClick={p.onClose}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll">
          <Segmented label="Source" value={kind} onChange={(v) => { setKind(v); setFound(null); setErr(''); }}
            options={[['link', <><Icon n="link" c="icon-sm" /> Link</>], ['file', <><Icon n="upload" c="icon-sm" /> Audio file</>]]} />
          {kind === 'link' ? (
            <div className="field"><label htmlFor="lnk">Link</label><input id="lnk" className="input" autoFocus placeholder="https://youtu.be/…" value={link} onChange={(e) => setLink(e.target.value)} aria-invalid={err ? 'true' : undefined} /></div>
          ) : (
            <div className="field"><label>Audio file</label>
              <button className={`drop${file ? ' has' : ''}`} onClick={pickAudio}>
                <Icon n={file ? 'file' : 'upload'} />
                <span className="fd-main"><span className="list-title">{file ? base(file) : 'Drop an audio file, or pick one'}</span><span className="list-sub">{file ? 'Click to pick another' : 'MP3, M4A, M4B (with chapters), WAV, FLAC, OGG'}</span></span>
              </button>
            </div>
          )}
          {busy && <div className="found"><span className="cover look-up"><Arc /></span><span className="fd-main"><span className="list-title">Looking it up…</span><span className="list-sub">{slow ? 'This site is slow to answer; still looking' : 'Title, length and chapters'}</span></span></div>}
          {err && (
            <div className="alert" style={{ '--tone': 'var(--color-negative)', '--tone-soft': 'var(--color-negative-soft)' } as React.CSSProperties}>
              <Icon n="circle-x" /><div className="alert-content"><p className="alert-title">Couldn’t get the audio</p><p className="alert-body">{yt.err || err}</p></div>
              {isYtdlpMissing(err) ? <button className="btn btn-sm btn-primary" disabled={yt.busy} onClick={() => yt.get().then((ok) => { if (ok) setRetry(retry + 1); })}>{yt.busy ? 'Downloading…' : 'Get yt-dlp'}</button> : <span></span>}
            </div>
          )}
          {found && (
            <div className="found"><span className="cover" style={{ '--tone': 'var(--color-violet)' } as React.CSSProperties}>{initials(found.title)}</span>
              <span className="fd-main"><span className="list-title">{found.title}</span><span className="list-sub">{[found.site, found.author, found.duration ? span(found.duration) : '', found.chapters.length > 1 ? `${found.chapters.length} chapters found` : ''].filter(Boolean).join(' · ')}</span></span>
            </div>
          )}
          <div className="field"><label>Book text <span className="muted opt">optional</span></label>
            {text ? (
              <div className="drop has"><Icon n="file-text" /><span className="fd-main"><span className="list-title">{base(text)}</span><span className="list-sub">Every word will match the book: names, spelling, punctuation. Also lets you read without audio</span></span><button className="btn btn-ghost btn-sm btn-icon" aria-label="Remove book text" onClick={() => setText('')}><Icon n="x" /></button></div>
            ) : (
              <button className="drop" onClick={pickText}><Icon n="upload" /><span className="fd-main"><span className="list-title">Drop an EPUB, PDF or TXT, or pick a file</span><span className="list-sub">Without it, words are as heard and names can come out misspelled. With it, they match the book</span></span></button>
            )}
          </div>
          <div className="two">
            <div className="field"><label htmlFor="lang">Language</label><span className="select-wrap"><select id="lang" className="input" value={lang} onChange={(e) => setLang(e.target.value)}><option value="auto">Find it</option><option value="en">English</option><option value="pt">Português (Brasil)</option></select><Icon n="chevron-down" c="icon-sm" /></span></div>
            <div className="field"><label>Voices</label><Segmented label="Voices" value={voices} onChange={setVoices} options={[['find', <><Icon n="user" c="icon-sm" /> Find speakers</>], ['one', 'One narrator']]} /></div>
          </div>
          <div className="field"><label>When to start</label>
            <div className="radio-list" role="radiogroup">
              <button className="list-row radio-row interactive no-lead" role="radio" aria-checked={!wait} onClick={() => setWait(false)}><span className="list-main"><span className="list-title">Play while it transcribes</span><span className="list-sub">Ready in about 1 min; the rest keeps going in the background</span></span><span className="radio-dot"></span></button>
              <button className="list-row radio-row interactive no-lead" role="radio" aria-checked={wait} onClick={() => setWait(true)}><span className="list-main"><span className="list-title">Wait for the whole book</span><span className="list-sub">{whole ? `About ${whole}${gpu ? ` on your ${gpu}` : ''}` : 'Opens when every chapter is transcribed'}</span></span><span className="radio-dot"></span></button>
            </div>
          </div>
        </div>
        <div className="dialog-foot"><button className="btn" onClick={p.onClose}>Cancel</button><button className="btn btn-primary" disabled={!found || adding} onClick={add}><Icon n="sparkles" /> Add and transcribe</button></div>
      </div>
    </>
  );
}
