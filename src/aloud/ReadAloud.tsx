import { useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { api, type AloudStatus, type Book, type SpokenVoice, type VoiceModel } from '../shared/api';
import { plain } from '../shared/errors';
import { AUDIO_FILES, kindOf } from '../shared/files';
import { useModal } from '../shared/focus';
import { gpuShort, span } from '../shared/format';
import { Arc, Icon, Radios } from '../shared/ui';
import { LANG, T } from '../text';
import { canRead, cardGb, freeName, inOrder, makes, MODEL_GB, modelOf, nameOfFile, startWith, toGet, type Lang } from './domain/voices';
import { Picker } from './Picker';
import { Recorder } from './Recorder';
import { Tune } from './Tune';
import { VoiceList } from './VoiceList';

const LAST = 'fonema-voice';

/** Read aloud: a voice for a book without audio (docs/aloud.md). Fonema comes with none, so the window is also where they come from. */
export function ReadAloud({ b, onModel, onClose }: { b: Book; /** keeps the model in the settings; '' = the one that fits the card */ onModel: (m: '' | VoiceModel) => Promise<void>; onClose: () => void }) {
  const A = T.aloud;
  const dlg = useRef<HTMLDivElement>(null);
  useModal(dlg, onClose);
  const [st, setSt] = useState<AloudStatus | null>(null);
  const [voices, setVoices] = useState<SpokenVoice[] | null>(null);
  const [voice, setVoice] = useState('');
  const [recording, setRecording] = useState(false);
  const [picking, setPicking] = useState('');
  const [tuning, setTuning] = useState<SpokenVoice | null>(null);
  const [busy, setBusy] = useState<'' | 'given' | 'go' | 'model'>('');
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
  const refresh = (pick?: string) => api.voices().then((all) => show(all, pick), (e) => setErr(plain(e).text));
  const take = (path: string) => {
    if (busy) return;
    if (kindOf(path) !== 'audio') { setErr(A.notAudio); return; }
    setErr(''); setPicking(path);
  };
  const pickClip = async () => {
    const f = await open({ multiple: false, filters: [{ name: T.add.audio, extensions: AUDIO_FILES }] });
    if (typeof f === 'string') take(f);
  };
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    if (recording || picking || tuning) return;
    const un = getCurrentWebview().onDragDropEvent((e) => { if (e.payload.type === 'drop' && e.payload.paths.length) latest.current(e.payload.paths[0]); });
    return () => { un.then((f) => f()); };
  }, [recording, picking, tuning]);

  const go = () => doing('go', async () => {
    await api.readAloud(b.id, voice);
    localStorage.setItem(LAST, voice);
    onClose();
  });
  const noCard = !!st && !canRead(st);
  const get = st && toGet(st);
  const inside = recording || !!picking || !!tuning;
  const title = recording ? A.rec.title : picking ? A.part.title : tuning ? A.tune.title(tuning.name) : A.title(b.title);
  const setModel = (m: VoiceModel) => doing('model', async () => { const keep = m === st!.best ? '' : m; await onModel(keep); setSt({ ...st!, model: keep }); });
  const bookLang: Lang = st?.lang || (LANG === 'pt' ? 'pt' : 'en');
  const more = (what: 'record' | 'clip' | 'given', icon: string, on: () => void) => (
    <button type="button" className="vo-more" disabled={!!busy} onClick={on}>
      {busy === what ? <Arc sm /> : <Icon n={icon} />}<span><b>{busy === what ? A.busy.given : A[what][0]}</b><small>{A[what][1]}</small></span>
    </button>
  );
  return (
    <>
      <div className="scrim" onClick={inside ? undefined : onClose}></div>
      <div className="dlg" ref={dlg} tabIndex={-1} role="dialog" aria-label={title} aria-modal="true">
        <div className="dialog-head"><h2>{title}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={onClose}><Icon n="x" /></button></div>
        {recording ? <Recorder lang={bookLang} name={freeName(A.mine, voices ?? [])} onBack={() => setRecording(false)} onKeep={(v) => { setRecording(false); refresh(v.id); }} />
          : picking ? <Picker path={picking} name={freeName(nameOfFile(picking) || A.mine, voices ?? [])} onBack={(e) => { setPicking(''); setErr(e); }} onKeep={(v) => { setPicking(''); refresh(v.id); }} />
          : tuning && st ? <Tune b={b} v={tuning} st={st} onBack={() => setTuning(null)} onDone={() => { setTuning(null); refresh(tuning.id); }} onMade={() => api.aloudStatus(b.id).then(setSt, () => {})} /> : (
          <>
            <div className="dlg-body thin-scroll">
              {noCard ? (
                <div className="alert" role="alert" style={{ '--tone': 'var(--color-warning)', '--tone-soft': 'var(--color-warning-soft)' } as React.CSSProperties}>
                  <Icon n="triangle-alert" /><div className="alert-content"><p className="alert-title">{A.noCard}</p><p className="alert-body">{A.noCardSub(st.gpu && gpuShort(st.gpu))}</p></div>
                </div>
              ) : <p className="muted">{A.sub(span(b.duration))}{get && <b className="vo-first">{A.first(get.get, get.disk)}</b>}</p>}
              <div className="field"><label>{A.voice}</label>
                {!voices ? <span className="muted" role="status"><Arc sm /> {A.looking}</span>
                  : voices.length ? <VoiceList voices={voices} value={voice} onPick={setVoice} onTune={(v) => { setErr(''); setTuning(v); }} onRename={(id, name) => { api.renameVoice(id, name).then(() => api.voices()).then((all) => show(all), (e) => setErr(plain(e).text)); }} onRemove={(id) => { setErr(''); api.removeVoice(id).then((all) => show(all), (e) => setErr(plain(e).text)); }} />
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
              {st && !noCard && (
                <details className="vo-model">
                  <summary><Icon n="chevron-down" c="icon-sm" /> {A.model.is(A.model[modelOf(st)][0])}<small>{modelOf(st) === st.best ? A.model.fits(gpuShort(st.gpu), cardGb(st.memory)) : A.model.other(A.model[st.best][0])}</small></summary>
                  <Radios label={A.model.name} value={modelOf(st)} onChange={setModel} options={(['full', 'light'] as const).map((m) => [m, <>{A.model[m][0]}{m === st.best && <span className="tag">{A.model.best}</span>}</>, `${A.model[m][1]} · ${st.models.includes(m) ? A.model.here : A.model.get(MODEL_GB[m])}`])} />
                </details>
              )}
            </div>
            {err && <p className="vo-err" role="alert"><Icon n="circle-alert" c="icon-sm" /> {err}</p>}
            <div className="dialog-foot">
              {st && !noCard && <span className="foot-say">{A.takes(span(makes(b.duration)), gpuShort(st.gpu))}</span>}
              <button className="btn" onClick={onClose}>{T.common.cancel}</button>
              <button className="btn btn-primary" disabled={!voice || !st || noCard || !!busy} onClick={go}><Icon n={get ? 'download' : 'volume-2'} /> {get ? A.goGet : A.go}</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
