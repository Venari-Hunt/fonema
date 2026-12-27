import { useEffect, useRef, useState } from 'react';
import { api, type Book } from '../shared/api';
import { span, speedOf } from '../shared/format';
import { useModal } from '../shared/focus';
import { Icon, Radios, Segmented } from '../shared/ui';
import { pickLine } from './domain/shows';
import { ReadCard, SourceFields, TextField, useSource } from './Source';
import { T } from '../text';

/** Add book: asks only what changes the transcription (owner, 2026-12-21). into: Add audio, for a book that has none. */
export function AddBook(p: { startDefault: 'stream' | 'all'; link?: string; into?: Book; onClose: () => void; onAdded: () => void }) {
  const src = useSource(p.link, p.into);
  const { found } = src;
  const dlg = useRef<HTMLDivElement>(null);
  useModal(dlg, p.onClose);
  const [lang, setLang] = useState('auto');
  const [voices, setVoices] = useState<'find' | 'one'>('find');
  const [wait, setWait] = useState(!!p.into || p.startDefault === 'all');
  const [gpu, setGpu] = useState('');
  const [adding, setAdding] = useState(false);

  const [speed, setSpeed] = useState(speedOf());
  useEffect(() => {
    api.gpu().then(setGpu);
    api.books().then((all) => setSpeed(speedOf(undefined, all)));
  }, []);

  const add = () => {
    setAdding(true);
    src.add({ language: lang, findSpeakers: voices === 'find', waitAll: wait, ...(p.into && { joins: p.into.id }) }).then((ok) => { if (ok) p.onAdded(); else setAdding(false); });
  };
  const many = src.picks.length > 1;
  // one book has one audio: parts picked one by one would each be a book
  const tooMany = !!p.into && many;
  const title = p.into ? T.add.audioFor(p.into.title) : T.library.add;
  // until there is audio to add, the window is only about finding it
  const finding = src.picking || src.searching;
  const whole = found?.duration ? span(found.duration / speed) : '';
  return (
    <>
      <div className="scrim" onClick={p.onClose}></div>
      <div className={`dlg${src.picking ? ' picking' : ''}`} ref={dlg} tabIndex={-1} role="dialog" aria-label={title} aria-modal="true">
        <div className="dialog-head"><h2>{title}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll">
          {p.into && <p className="muted">{T.add.audioSub}</p>}
          <SourceFields s={src} autoFocus onAddAgain={add} />
          {!finding && <>
          {!many && !p.into && <TextField s={src} />}
          {tooMany && <p className="set-err" role="alert">{T.add.oneAudio}</p>}
          <ReadCard s={src} />
          {!src.reading && <>
          <div className="two">
            <div className="field"><label htmlFor="lang">{T.add.language}</label><span className="select-wrap"><select id="lang" className="input" value={lang} onChange={(e) => setLang(e.target.value)}><option value="auto">{T.add.findIt}</option><option value="en">English</option><option value="pt">Português (Brasil)</option></select><Icon n="chevron-down" c="icon-sm" /></span></div>
            <div className="field"><label>{T.add.voices}</label><Segmented label={T.add.voices} value={voices} onChange={setVoices} options={[['find', <><Icon n="user" c="icon-sm" /> {T.add.findSpeakers}</>], ['one', T.add.one]]} /></div>
          </div>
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
          <button className="btn" onClick={p.onClose}>{T.common.cancel}</button>
          {src.picking ? <button className="btn btn-primary icon-after" disabled={!src.picks.length} onClick={src.takePicks}>{T.add.next} <Icon n="arrow-right" c="icon-sm" /></button>
            : src.reading ? <button className="btn btn-primary" disabled={!src.read || adding} onClick={add}><Icon n="book-open-text" /> {T.library.add}</button>
            : !finding && <button className="btn btn-primary" disabled={!found || adding || tooMany} onClick={add}><Icon n="sparkles" /> {p.into ? T.add.goAudio : many ? T.add.goMany(src.picks.length) : T.add.go}</button>}
        </div>
      </div>
    </>
  );
}
