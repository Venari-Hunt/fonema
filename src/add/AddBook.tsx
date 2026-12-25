import { useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import { span, speedOf } from '../shared/format';
import { useModal } from '../shared/focus';
import { Icon, Radios, Segmented } from '../shared/ui';
import { pickLine } from './domain/shows';
import { SourceFields, TextField, useSource } from './Source';

/** Add book: asks only what changes the transcription (owner, 2026-12-21). */
export function AddBook(p: { startDefault: 'stream' | 'all'; link?: string; onClose: () => void; onAdded: () => void }) {
  const src = useSource(p.link);
  const { found } = src;
  const dlg = useRef<HTMLDivElement>(null);
  useModal(dlg, p.onClose);
  const [lang, setLang] = useState('auto');
  const [voices, setVoices] = useState<'find' | 'one'>('find');
  const [wait, setWait] = useState(p.startDefault === 'all');
  const [gpu, setGpu] = useState('');
  const [adding, setAdding] = useState(false);

  const [speed, setSpeed] = useState(speedOf());
  useEffect(() => {
    api.gpu().then(setGpu);
    api.books().then((all) => setSpeed(speedOf(undefined, all)));
  }, []);

  const add = () => {
    setAdding(true);
    src.add({ language: lang, findSpeakers: voices === 'find', waitAll: wait }).then((ok) => { if (ok) p.onAdded(); else setAdding(false); });
  };
  const many = src.picks.length > 1;
  // until there is audio to add, the window is only about finding it
  const finding = src.picking || src.searching;
  const whole = found?.duration ? span(found.duration / speed) : '';
  return (
    <>
      <div className="scrim" onClick={p.onClose}></div>
      <div className={`dlg${src.picking ? ' picking' : ''}`} ref={dlg} tabIndex={-1} role="dialog" aria-label="Add book" aria-modal="true">
        <div className="dialog-head"><h2>Add book</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label="Close" onClick={p.onClose}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll">
          <SourceFields s={src} autoFocus onAddAgain={add} />
          {!finding && <>
          {!many && <TextField s={src} />}
          <div className="two">
            <div className="field"><label htmlFor="lang">Language</label><span className="select-wrap"><select id="lang" className="input" value={lang} onChange={(e) => setLang(e.target.value)}><option value="auto">Find it</option><option value="en">English</option><option value="pt">Português (Brasil)</option></select><Icon n="chevron-down" c="icon-sm" /></span></div>
            <div className="field"><label>Voices</label><Segmented label="Voices" value={voices} onChange={setVoices} options={[['find', <><Icon n="user" c="icon-sm" /> Find speakers</>], ['one', 'One narrator']]} /></div>
          </div>
          <div className="field"><label>When to start</label>
            <Radios label="When to start" value={wait ? 'all' : 'stream'} onChange={(v) => setWait(v === 'all')} options={[
              ['stream', 'Play while it transcribes', src.whole && src.show!.episodes.length > 1 ? `Ready about 1 min after all ${src.show!.episodes.length} parts are downloaded; the rest keeps going in the background` : 'Ready in about 1 min; the rest keeps going in the background'],
              ['all', many ? 'Wait for each one to be whole' : 'Wait for the whole book', whole ? `About ${whole}${gpu ? ` on your ${gpu}` : ''}` : 'Opens when every chapter is transcribed'],
            ]} />
          </div>
          </>}
        </div>
        <div className="dialog-foot">
          {src.picking && <span className="foot-say" role="status">{pickLine(src.show!, src.picks)}</span>}
          <button className="btn" onClick={p.onClose}>Cancel</button>
          {src.picking ? <button className="btn btn-primary icon-after" disabled={!src.picks.length} onClick={src.takePicks}>Next <Icon n="arrow-right" c="icon-sm" /></button>
            : !finding && <button className="btn btn-primary" disabled={!found || adding} onClick={add}><Icon n="sparkles" /> {many ? `Add ${src.picks.length} and transcribe` : 'Add and transcribe'}</button>}
        </div>
      </div>
    </>
  );
}
