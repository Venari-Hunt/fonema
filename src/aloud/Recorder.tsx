import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api, type SpokenVoice } from '../shared/api';
import { plain } from '../shared/errors';
import { clock } from '../shared/format';
import { Arc, Icon, Segmented } from '../shared/ui';
import { T } from '../text';
import { level, micTrouble, MOST, SAMPLE } from './domain/record';
import type { Lang } from './domain/voices';
import { useSound } from './useSound';

type Step = 'ready' | 'opening' | 'on' | 'saving';
const MIC = 'fonema-mic';

/** Records the reader's own voice: a text to read, a meter, then the recording to hear before it is kept. */
export function Recorder({ lang: first, name, onKeep, onBack }: { lang: Lang; name: string; onKeep: (v: SpokenVoice) => void; onBack: () => void }) {
  const R = T.aloud.rec;
  const [lang, setLang] = useState(first);
  const [step, setStep] = useState<Step>('ready');
  const [err, setErr] = useState('');
  const [secs, setSecs] = useState(0);
  const [loud, setLoud] = useState(0);
  const [mics, setMics] = useState<{ id: string; name: string }[]>([]);
  const [mic, setMic] = useState(() => localStorage.getItem(MIC) ?? '');
  const [made, setMade] = useState<SpokenVoice | null>(null);
  const [called, setCalled] = useState(name);
  const { playing, toggle, stop: quiet } = useSound();
  /** ends the recording under way; `keep`: with what was said */
  const end = useRef<(keep: boolean) => void>(() => {});
  /** recorded, and not said yet whether to keep it: closing the window drops it */
  const undecided = useRef('');
  const gone = useRef(false);
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; end.current(false); if (undecided.current) api.removeVoice(undecided.current).catch(() => {}); };
  }, []);
  // the button that was pressed is another one now
  useEffect(() => { main.current?.focus({ preventScroll: true }); }, [step, made]);

  const drop = () => { quiet(); if (undecided.current) api.removeVoice(undecided.current).catch(() => {}); undecided.current = ''; setMade(null); };

  const save = async (sound: Blob) => {
    setStep('saving');
    try {
      const v = await api.addRecording([...new Uint8Array(await sound.arrayBuffer())], name);
      if (gone.current) { api.removeVoice(v.id).catch(() => {}); return; }
      undecided.current = v.id;
      setMade(v);
    } catch (e) { setErr(plain(e).text); }
    setStep('ready');
  };

  const start = async () => {
    drop();
    setErr('');
    setStep('opening');
    // as it is: what cleans a call up takes away what makes a voice someone's
    const want = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...want, ...(mic && { deviceId: { ideal: mic } }) } });
    } catch (e) { setErr(R.trouble[micTrouble(e)]); setStep('ready'); return; }
    const off = () => stream.getTracks().forEach((t) => t.stop());
    if (gone.current) { off(); return; }
    // names are told only once a microphone was let in
    navigator.mediaDevices.enumerateDevices().then((all) => setMics(all.filter((d) => d.kind === 'audioinput' && !/^(default|communications)$/.test(d.deviceId)).map((d) => ({ id: d.deviceId, name: d.label })))).catch(() => {});
    const ctx = new AudioContext(), ear = ctx.createAnalyser(), heard = new Float32Array(ear.fftSize);
    ctx.createMediaStreamSource(stream).connect(ear);
    const rec = new MediaRecorder(stream, { audioBitsPerSecond: 128000 });
    const parts: Blob[] = [], from = performance.now();
    rec.ondataavailable = (e) => parts.push(e.data);
    const look = setInterval(() => {
      ear.getFloatTimeDomainData(heard);
      setLoud(level(heard));
      const t = (performance.now() - from) / 1000;
      setSecs(t);
      if (t >= MOST) end.current(true);
    }, 80);
    end.current = (keep) => {
      end.current = () => {};
      clearInterval(look);
      rec.onstop = () => { off(); ctx.close(); if (keep) save(new Blob(parts)); };
      rec.stop();
      setLoud(0);
    };
    rec.start();
    setSecs(0);
    setStep('on');
  };

  const keep = async () => {
    const v = made!;
    undecided.current = '';
    quiet();
    onKeep(called.trim() && called.trim() !== v.name ? await api.renameVoice(v.id, called).catch(() => v) : v);
  };
  const back = () => { drop(); onBack(); };

  return (
    <>
      <div className="dlg-body thin-scroll">
        {made ? (
          <>
            <div className="field"><label>{R.listen}</label>
              <div className="vo-heard">
                <button type="button" className="btn btn-icon" aria-label={(playing === made.id ? T.aloud.stop : T.aloud.hear)(called || name)} onClick={() => toggle(made)}><Icon n={playing === made.id ? 'pause' : 'play'} /></button>
                <span>{made.note ? <><b className="vo-warn"><Icon n="triangle-alert" c="icon-sm" /> {R.noteTitle}</b><small>{T.aloud.note[made.note]}</small></> : <><b>{R.good}</b><small>{R.goodSub}</small></>}</span>
              </div>
            </div>
            <div className="field"><label htmlFor="vo-name">{R.name}</label><input id="vo-name" className="input" value={called} maxLength={60} onChange={(e) => setCalled(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') keep(); }} /></div>
          </>
        ) : (
          <>
            <div className="vo-read">
              <div className="vo-read-top"><span className="s-k">{R.read}</span><Segmented label={R.lang} value={lang} onChange={(v) => { if (step === 'ready') setLang(v); }} options={[['en', 'English'], ['pt', 'Português']]} /></div>
              <p lang={lang === 'pt' ? 'pt-BR' : 'en'}>{SAMPLE[lang]}</p>
            </div>
            <div className="vo-meter" role="img" aria-label={step === 'on' ? R.on : R.off}>
              <span className="many-bar"><i style={{ transform: `scaleX(${loud})` } as CSSProperties}></i></span>
              <span className="tnum">{clock(step === 'on' ? secs : 0)}</span>
            </div>
            <ul className="vo-tips">{R.tips.map((t) => <li key={t}>{t}</li>)}</ul>
            {mics.length > 1 && <div className="field"><label htmlFor="vo-mic">{R.mic}</label><span className="select-wrap"><select id="vo-mic" className="input" value={mic} disabled={step !== 'ready'} onChange={(e) => { setMic(e.target.value); localStorage.setItem(MIC, e.target.value); }}>
              <option value="">{R.micAny}</option>{mics.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select><Icon n="chevron-down" c="icon-sm" /></span></div>}
          </>
        )}
      </div>
      {err && <p className="vo-err" role="alert"><Icon n="circle-alert" c="icon-sm" /> {err}</p>}
      <div className="dialog-foot">
        <span className="foot-say" role="status">{step === 'on' ? R.on : step === 'saving' ? R.saving : ''}</span>
        <button className="btn" onClick={back}>{R.back}</button>
        {made ? <>
          <button className="btn" onClick={start}><Icon n="refresh-cw" /> {R.again}</button>
          <button ref={main} className="btn btn-primary" onClick={keep}><Icon n="check" /> {R.keep}</button>
        </> : step === 'on' ? <button ref={main} className="btn btn-primary" onClick={() => end.current(true)}><Icon n="square" /> {R.stop}</button>
          : <button ref={main} className="btn btn-primary" disabled={step !== 'ready'} onClick={start}>{step === 'ready' ? <Icon n="mic" /> : <Arc sm />} {err ? R.again : R.start}</button>}
      </div>
    </>
  );
}
