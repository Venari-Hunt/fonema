import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { api, type Book } from '../shared/api';
import { span, speedOf } from '../shared/format';
import { useModal } from '../shared/focus';
import { Icon, Radios, Segmented } from '../shared/ui';
import { kindOf } from '../shared/files';
import { isMany } from './domain/many';
import { pickLine } from './domain/shows';
import { ManyBooks } from './Many';
import { ReadCard, SourceFields, TextField, useSource } from './Source';
import { T } from '../text';

type Adds = { startDefault: 'stream' | 'all'; link?: string; into?: Book; /** dropped on the library */ files?: string[]; onClose: () => void; onAdded: () => void };

/** The Add book window: for one book, or for what was made of many files. into: Add audio, for a book that has none, or the
 * next parts of one that has some, one after another. */
export function AddBook(p: Adds) {
  const dlg = useRef<HTMLDivElement>(null);
  useModal(dlg, p.onClose);
  const [many, setMany] = useState(p.files && isMany(p.files.map(kindOf)) ? p.files : null);
  return (
    <>
      <div className="scrim" onClick={p.onClose}></div>
      {many ? <ManyBooks paths={many} dlg={dlg} startDefault={p.startDefault} onClose={p.onClose} onAdded={p.onAdded} /> : <OneBook {...p} dlg={dlg} onMany={setMany} />}
    </>
  );
}

/** Asks only what changes the transcription (owner, 2026-12-21). */
function OneBook(p: Adds & { dlg: RefObject<HTMLDivElement | null>; onMany: (paths: string[]) => void }) {
  const { dlg } = p;
  const src = useSource(p.link, p.into, p.into ? undefined : p.onMany);
  const { found } = src;
  const first = useCallback(src.takeFiles, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (p.files) { src.pick('file'); first(p.files); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [lang, setLang] = useState('auto');
  const [voices, setVoices] = useState<'find' | 'one'>('find');
  const [wait, setWait] = useState(!!p.into || p.startDefault === 'all');
  const [gpu, setGpu] = useState('');
  const [adding, setAdding] = useState(false);
  const next = !!p.into && !p.into.textOnly;
  /** the next parts added so far: the window stays for the one after */
  const [parts, setParts] = useState<string[]>([]);

  const [speed, setSpeed] = useState(speedOf());
  useEffect(() => {
    api.gpu().then(setGpu);
    api.books().then((all) => setSpeed(speedOf(undefined, all)));
  }, []);

  const add = () => {
    setAdding(true);
    src.add({ language: lang, findSpeakers: voices === 'find', waitAll: wait, ...(p.into && { joins: p.into.id }) }).then((ok) => {
      if (ok && !next) { p.onAdded(); return; }
      setAdding(false);
      if (ok) { setParts((all) => [...all, ...(src.picks.length ? src.picks.map((e) => e.title) : [src.found?.title ?? ''])]); src.empty(); }
    });
  };
  const many = src.picks.length > 1;
  // one book has one audio: parts picked one by one would each be a book
  const tooMany = !!p.into && !next && many;
  const title = p.into ? (next ? T.add.nextFor : T.add.audioFor)(p.into.title) : T.library.add;
  // until there is audio to add, the window is only about finding it
  const finding = src.picking || src.searching;
  const whole = found?.duration ? span(found.duration / speed) : '';
  return (
    <>
      <div className={`dlg${src.picking ? ' picking' : ''}`} ref={dlg} tabIndex={-1} role="dialog" aria-label={title} aria-modal="true">
        <div className="dialog-head"><h2>{title}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll">
          {p.into && <p className="muted">{next ? T.add.nextSub : T.add.audioSub}</p>}
          {parts.length > 0 && <div className="add-parts" role="status"><Icon n="circle-check" /><span><b>{T.add.partsIn(parts.length)}</b><small>{parts.join(' · ')}</small></span></div>}
          <SourceFields s={src} autoFocus onAddAgain={add} />
          {!finding && <>
          {!many && !p.into && <TextField s={src} />}
          {tooMany && <p className="set-err" role="alert">{T.add.oneAudio}</p>}
          <ReadCard s={src} />
          {!src.reading && <>
          {!next && <div className="two">
            <div className="field"><label htmlFor="lang">{T.add.language}</label><span className="select-wrap"><select id="lang" className="input" value={lang} onChange={(e) => setLang(e.target.value)}><option value="auto">{T.add.findIt}</option><option value="en">English</option><option value="pt">Português (Brasil)</option></select><Icon n="chevron-down" c="icon-sm" /></span></div>
            <div className="field"><label>{T.add.voices}</label><Segmented label={T.add.voices} value={voices} onChange={setVoices} options={[['find', <><Icon n="user" c="icon-sm" /> {T.add.findSpeakers}</>], ['one', T.add.one]]} /></div>
          </div>}
          {!p.into && <div className="field"><label>{T.add.when}</label>
            <Radios label={T.add.when} value={wait ? 'all' : 'stream'} onChange={(v) => setWait(v === 'all')} options={[
              ['stream', T.add.stream, src.whole && src.show!.episodes.length > 1 ? T.add.streamParts(src.show!.episodes.length) : T.add.streamSub],
              ['all', many ? T.add.wholeEach : T.add.whole, whole ? T.add.about(whole, gpu) : T.add.wholeSub],
            ]} />
          </div>}
          </>}
          </>}
        </div>
        <div className="dialog-foot">
          {src.picking && <span className="foot-say" role="status">{pickLine(src.show!, src.picks)}</span>}
          <button className="btn" onClick={parts.length ? p.onAdded : p.onClose}>{parts.length ? T.common.done : T.common.cancel}</button>
          {src.picking ? <button className="btn btn-primary icon-after" disabled={!src.picks.length} onClick={src.takePicks}>{T.add.next} <Icon n="arrow-right" c="icon-sm" /></button>
            : src.reading ? <button className="btn btn-primary" disabled={!src.read || adding} onClick={add}><Icon n="book-open-text" /> {T.library.add}</button>
            : !finding && <button className="btn btn-primary" disabled={!found || adding || tooMany} onClick={add}><Icon n="sparkles" /> {next ? T.add.goNext : p.into ? T.add.goAudio : many ? T.add.goMany(src.picks.length) : T.add.go}</button>}
        </div>
      </div>
    </>
  );
}
