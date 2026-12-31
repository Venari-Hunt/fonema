import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api, type SoundLook, type SpokenVoice } from '../shared/api';
import { plain } from '../shared/errors';
import { clock, span } from '../shared/format';
import { Arc, Icon, Segmented } from '../shared/ui';
import { T } from '../text';
import { box, isShort, LENGTHS, timeOf, USUAL, within, type Length } from './domain/part';
import { useSound, wavUrl } from './useSound';

/** Which part of a recording a voice is copied from. A short one has nothing to pick, and is a voice right away. */
export function Picker({ path, name, onKeep, onBack }: { path: string; name: string; onKeep: (v: SpokenVoice) => void; onBack: (err: string) => void }) {
  const P = T.aloud.part;
  const [heard, setHeard] = useState(0);
  const [look, setLook] = useState<SoundLook | null>(null);
  const [start, setStart] = useState(0);
  const [len, setLen] = useState<Length>(USUAL);
  const [busy, setBusy] = useState<'' | 'hear' | 'keep'>('');
  const [err, setErr] = useState('');
  const { playing, play, stop } = useSound();
  const gone = useRef(false);
  const wanted = useRef(0);
  const main = useRef<HTMLButtonElement>(null);

  const keep = async (part: [number, number]) => {
    const v = await api.addVoice(path, name, part);
    if (gone.current) api.removeVoice(v.id).catch(() => {}); else onKeep(v);
  };
  useEffect(() => {
    gone.current = false;
    api.lookAtSound(path, +USUAL, (p) => { if (!gone.current) setHeard(p); }).then(async (l) => {
      if (gone.current) return;
      if (isShort(l.secs)) return keep([0, l.secs]);
      setStart(l.parts[0]?.[0] ?? 0);
      setLook(l);
    }).catch((e) => { if (!gone.current) onBack(plain(e).text); });
    return () => { gone.current = true; api.stopLooking().catch(() => {}); };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (look) main.current?.focus({ preventScroll: true }); }, [look]);

  if (!look) return (
    <>
      <div className="dlg-body thin-scroll">
        <div className="vo-hearing" role="status"><span><Arc sm /> {P.hearing}</span><span className="tnum">{Math.floor(heard * 100)}%</span><span className="many-bar"><i style={{ transform: `scaleX(${heard})` } as CSSProperties}></i></span></div>
      </div>
      <div className="dialog-foot"><button className="btn" onClick={() => onBack('')}>{T.aloud.rec.back}</button></div>
    </>
  );

  const all = look.secs, secs = +len, at = within(start, secs, all), b = box(at, secs, all);
  const hear = async (from: number, long: number) => {
    const n = ++wanted.current;
    stop(); setErr(''); setBusy('hear');
    try {
      const url = await wavUrl(await api.hearPart(path, from, long));
      if (n === wanted.current && !gone.current) play('part', url);
    } catch (e) { if (n === wanted.current) setErr(plain(e).text); }
    if (n === wanted.current) setBusy('');
  };
  const quiet = () => { wanted.current++; stop(); setBusy((x) => (x === 'hear' ? '' : x)); };
  const move = (to: number) => { quiet(); setStart(within(to, secs, all)); };
  const use = async () => {
    quiet(); setErr(''); setBusy('keep');
    try { await keep([at, secs]); } catch (e) { if (!gone.current) { setErr(plain(e).text); setBusy(''); } }
  };
  return (
    <>
      <div className="dlg-body thin-scroll">
        <p className="muted">{P.sub(span(all))}</p>
        <div className="field">
          <div className="vo-wave">
            {look.peaks.map((p, i) => <i key={i} style={{ height: `${Math.max(3, p)}%` }}></i>)}
            <span className="vo-box" style={{ left: `${b.left}%`, width: `${b.width}%` }}></span>
            <input type="range" min={0} max={Math.max(0, all - secs)} step={1} value={at} aria-label={P.start} aria-valuetext={clock(at)} onChange={(e) => move(+e.target.value)} />
          </div>
          <div className="vo-at">
            <button type="button" className="btn" onClick={() => (playing ? quiet() : hear(at, secs))}>{busy === 'hear' ? <Arc sm /> : <Icon n={playing ? 'pause' : 'play'} />} {playing ? P.stop : P.hear}</button>
            <span className="grow"></span>
            <label htmlFor="vo-start">{P.start}</label>
            <button type="button" className="btn btn-sm btn-icon" aria-label={P.earlier} title={P.earlier} disabled={at <= 0} onClick={() => move(at - 5)}><Icon n="minus" c="icon-sm" /></button>
            <input key={at} id="vo-start" className="input tnum" defaultValue={clock(at)} onFocus={(e) => e.target.select()}
              onBlur={(e) => { const t = timeOf(e.target.value); if (t === null) e.target.value = clock(at); else if (t !== Math.floor(at)) move(t); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
            <button type="button" className="btn btn-sm btn-icon" aria-label={P.later} title={P.later} disabled={at >= all - secs} onClick={() => move(at + 5)}><Icon n="plus" c="icon-sm" /></button>
          </div>
        </div>
        <div className="field"><label>{P.length}</label>
          <Segmented block label={P.length} value={len} onChange={(v) => { quiet(); setLen(v); }} options={LENGTHS.map((l) => [l, P.secs(l)])} />
          <span className="hint">{P.lengthSub}</span>
        </div>
        {look.parts.length > 0 && <div className="field"><label>{P.clearest}</label>
          <div className="vo-parts">{look.parts.map(([from]) => {
            const to = within(from, secs, all);
            return <button key={from} type="button" className="btn btn-sm" aria-pressed={to === at} onClick={() => { setStart(to); hear(to, secs); }}><Icon n="play" c="icon-sm" /> <span className="tnum">{clock(from)}</span></button>;
          })}</div>
        </div>}
        <p className="vo-tip"><b>{P.tip[0]}</b> {P.tip[1]}</p>
      </div>
      {err && <p className="vo-err" role="alert"><Icon n="circle-alert" c="icon-sm" /> {err}</p>}
      <div className="dialog-foot">
        <span className="foot-say" role="status">{busy === 'keep' ? T.aloud.busy.clip : ''}</span>
        <button className="btn" onClick={() => { quiet(); onBack(''); }}>{T.aloud.rec.back}</button>
        <button ref={main} className="btn btn-primary" disabled={busy === 'keep'} onClick={use}>{busy === 'keep' ? <Arc sm /> : <Icon n="check" />} {P.use}</button>
      </div>
    </>
  );
}
