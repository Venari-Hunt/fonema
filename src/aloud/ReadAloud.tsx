import { useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { api, type AloudStatus, type Book, type SpokenVoice } from '../shared/api';
import { plain } from '../shared/errors';
import { AUDIO_FILES, kindOf } from '../shared/files';
import { useModal } from '../shared/focus';
import { gpuShort, span } from '../shared/format';
import { Arc, Icon } from '../shared/ui';
import { LANG, T } from '../text';
import { freeName, inOrder, makes, nameOfFile, startWith, type Lang } from './domain/voices';
import { Recorder } from './Recorder';
import { VoiceList } from './VoiceList';

const LAST = 'fonema-voice';

/** Read aloud: a voice for a book without audio (docs/aloud.md). Fonema comes with none, so the window is also where they come from. */
export function ReadAloud({ b, onClose }: { b: Book; onClose: () => void }) {
  const A = T.aloud;
  const dlg = useRef<HTMLDivElement>(null);
  useModal(dlg, onClose);
  const [st, setSt] = useState<AloudStatus | null>(null);
  const [voices, setVoices] = useState<SpokenVoice[] | null>(null);
  const [voice, setVoice] = useState('');
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState<'' | 'clip' | 'given' | 'go'>('');
  const [err, setErr] = useState('');

  useEffect(() => {
    Promise.all([api.aloudStatus(b.id), api.voices()]).then(([s, all]) => {
      setSt(s);
      const list = inOrder(all, s.lang);
      setVoices(list);
      setVoice(startWith(list, localStorage.getItem(LAST) ?? ''));
    }, (e) => { setVoices([]); setErr(plain(e).text); });
  }, [b.id]);

  const show = (all: SpokenVoice[], pick = voice) => { const list = inOrder(all, st?.lang ?? ''); setVoices(list); setVoice(startWith(list, pick)); };
  const doing = async (what: typeof busy, f: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(what); setErr('');
    try { await f(); } catch (e) { setErr(plain(e).text); }
    setBusy('');
  };
  const take = (path: string) => doing('clip', async () => {
    if (kindOf(path) !== 'audio') throw new Error(A.notAudio);
    const v = await api.addVoice(path, freeName(nameOfFile(path) || A.mine, voices ?? []));
    show(await api.voices(), v.id);
  });
  const pickClip = async () => {
    const f = await open({ multiple: false, filters: [{ name: T.add.audio, extensions: AUDIO_FILES }] });
    if (typeof f === 'string') take(f);
  };
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    if (recording) return;
    const un = getCurrentWebview().onDragDropEvent((e) => { if (e.payload.type === 'drop' && e.payload.paths.length) latest.current(e.payload.paths[0]); });
    return () => { un.then((f) => f()); };
  }, [recording]);

  const go = () => doing('go', async () => {
    await api.readAloud(b.id, voice);
    localStorage.setItem(LAST, voice);
    onClose();
  });
  const noCard = !!st && !st.gpu;
  const title = recording ? A.rec.title : A.title(b.title);
  const bookLang: Lang = st?.lang || (LANG === 'pt' ? 'pt' : 'en');
  const more = (what: 'record' | 'clip' | 'given', icon: string, on: () => void) => (
    <button type="button" className="vo-more" disabled={!!busy} onClick={on}>
      {busy === what ? <Arc sm /> : <Icon n={icon} />}<span><b>{busy === what ? A.busy[what as 'clip' | 'given'] : A[what][0]}</b><small>{A[what][1]}</small></span>
    </button>
  );
  return (
    <>
      <div className="scrim" onClick={recording ? undefined : onClose}></div>
      <div className="dlg" ref={dlg} tabIndex={-1} role="dialog" aria-label={title} aria-modal="true">
        <div className="dialog-head"><h2>{title}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={onClose}><Icon n="x" /></button></div>
        {recording ? <Recorder lang={bookLang} name={freeName(A.mine, voices ?? [])} onBack={() => setRecording(false)} onKeep={(v) => { setRecording(false); api.voices().then((all) => show(all, v.id), (e) => setErr(plain(e).text)); }} /> : (
          <>
            <div className="dlg-body thin-scroll">
              {noCard ? (
                <div className="alert" role="alert" style={{ '--tone': 'var(--color-warning)', '--tone-soft': 'var(--color-warning-soft)' } as React.CSSProperties}>
                  <Icon n="triangle-alert" /><div className="alert-content"><p className="alert-title">{A.noCard}</p><p className="alert-body">{A.noCardSub}</p></div>
                </div>
              ) : <p className="muted">{A.sub(span(b.duration))}{st && !st.ready && <b className="vo-first">{A.first}</b>}</p>}
              <div className="field"><label>{A.voice}</label>
                {!voices ? <span className="muted" role="status"><Arc sm /> {A.looking}</span>
                  : voices.length ? <VoiceList voices={voices} value={voice} onPick={setVoice} onRename={(id, name) => { api.renameVoice(id, name).then(() => api.voices()).then((all) => show(all), (e) => setErr(plain(e).text)); }} onRemove={(id) => { setErr(''); api.removeVoice(id).then((all) => show(all), (e) => setErr(plain(e).text)); }} />
                  : <p className="vo-none"><b>{A.empty}</b><span>{A.emptySub}</span></p>}
              </div>
              <div className="field"><label>{A.add}</label>
                <div className="vo-adds">
                  {more('record', 'mic', () => { setErr(''); setRecording(true); })}
                  {more('clip', 'upload', pickClip)}
                  {voices && !voices.some((v) => v.given) && more('given', 'download', () => doing('given', async () => show(await api.getVoices())))}
                </div>
                <span className="hint">{A.rule}</span>
              </div>
            </div>
            {err && <p className="vo-err" role="alert"><Icon n="circle-alert" c="icon-sm" /> {err}</p>}
            <div className="dialog-foot">
              {st && !noCard && <span className="foot-say">{A.takes(span(makes(b.duration)), gpuShort(st.gpu))}</span>}
              <button className="btn" onClick={onClose}>{T.common.cancel}</button>
              <button className="btn btn-primary" disabled={!voice || !st || noCard || !!busy} onClick={go}><Icon n={st && !st.ready ? 'download' : 'volume-2'} /> {st && !st.ready ? A.goGet : A.go}</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
