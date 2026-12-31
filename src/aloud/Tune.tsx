import { useEffect, useRef, useState } from 'react';
import { api, on, type AloudStatus, type Book, type Now, type SpokenVoice, type VoicePauses, type VoiceStyle } from '../shared/api';
import { plain } from '../shared/errors';
import { Arc, Icon, Segmented } from '../shared/ui';
import { T } from '../text';
import { canRead, toGet } from './domain/voices';
import { useSound, wavUrl } from './useSound';

/** How a voice reads, tried on a few lines of the book before hours are spent on all of it. */
export function Tune({ b, v, st, onDone, onBack, onMade }: { b: Book; v: SpokenVoice; st: AloudStatus; onDone: () => void; onBack: () => void; /** a sample was made, so the engine is here */ onMade: () => void }) {
  const U = T.aloud.tune;
  const [style, setStyle] = useState<VoiceStyle>(v.style);
  const [pauses, setPauses] = useState<VoicePauses>(v.pauses);
  const [making, setMaking] = useState(false);
  const [now, setNow] = useState<Now | null>(null);
  const [err, setErr] = useState('');
  const { playing, play, stop } = useSound();
  /** the samples made here, so two ways can be compared without waiting again */
  const made = useRef(new Map<string, string>());
  const gone = useRef(false);
  const wanted = useRef('');
  const key = `${style}/${pauses}`;
  wanted.current = key;
  useEffect(() => {
    gone.current = false;
    api.now().then(setNow, () => {});
    const un = on.now(setNow);
    return () => { gone.current = true; un.then((f) => f()); };
  }, []);

  const hear = async () => {
    if (playing) { stop(); return; }
    setErr('');
    const have = made.current.get(key);
    if (have) { play(key, have); return; }
    setMaking(true);
    try {
      const url = await wavUrl(await api.tryVoice(b.id, v.id, style, pauses));
      if (gone.current) return;
      made.current.set(key, url);
      onMade();
      if (wanted.current === key) play(key, url);
    } catch (e) { if (!gone.current) setErr(plain(e).text); }
    if (!gone.current) setMaking(false);
  };
  const done = async () => {
    stop(); setErr('');
    try {
      if (style !== v.style || pauses !== v.pauses) await api.tuneVoice(v.id, style, pauses);
      onDone();
    } catch (e) { setErr(plain(e).text); }
  };
  const get = toGet(st);
  const doing = now?.phase === 'voice' ? T.library.engineComing(now.note) : now?.phase === 'transcribing' || now?.phase === 'gaps' ? U.after : U.making;
  return (
    <>
      <div className="dlg-body thin-scroll">
        <div className="field"><label>{U.style}</label>
          <Segmented block label={U.style} value={style || 'natural'} onChange={(x) => { stop(); setStyle(x === 'natural' ? '' : x); }} options={[['steady', U.styles.steady[0]], ['natural', U.styles.natural[0]], ['lively', U.styles.lively[0]]]} />
          <span className="hint">{U.styles[style || 'natural'][1]}</span>
        </div>
        <div className="field"><label>{U.pauses}</label>
          <Segmented block label={U.pauses} value={pauses || 'normal'} onChange={(x) => { stop(); setPauses(x === 'normal' ? '' : x); }} options={[['short', U.short], ['normal', U.normal], ['long', U.long]]} />
        </div>
        <div className="field"><label>{U.try}</label>
          <div className="vo-heard">
            <button type="button" className="btn" disabled={making || !canRead(st)} onClick={hear}>{making ? <Arc sm /> : <Icon n={playing ? 'pause' : made.current.has(key) || !get ? 'play' : 'download'} />} {playing ? T.aloud.part.stop : U.hear}</button>
            <small role="status">{making ? doing : get ? U.first(get.get) : U.trySub}</small>
          </div>
        </div>
        <p className="vo-tip"><b>{T.aloud.part.tip[0]}</b> {U.tip}</p>
      </div>
      {err && <p className="vo-err" role="alert"><Icon n="circle-alert" c="icon-sm" /> {err}</p>}
      <div className="dialog-foot">
        <button className="btn" onClick={() => { stop(); onBack(); }}>{T.aloud.rec.back}</button>
        <button className="btn btn-primary" onClick={done}><Icon n="check" /> {T.common.done}</button>
      </div>
    </>
  );
}
