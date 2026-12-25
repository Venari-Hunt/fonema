import { useEffect, useRef, useState } from 'react';
import { setLook, useLook } from '../../shared/look';
import { installRoller } from '../../shared/roller';
import { addSleep, cancelSleep, startSleep, useSleep, type SleepAct } from '../../shared/sleep';
import { isPhone } from '../../shared/phone';
import { Icon } from '../../shared/ui';
import { T } from '../../text';

const MAX_MIN = 24 * 60;
const PRESETS = (): [string, number | 'chapter'][] => [['15m', 15], ['30m', 30], ['45m', 45], ['1h', 60], ['2h', 120], [T.sleep.chapter, 'chapter']];
const ACTS: [SleepAct, string][] = [['pause', 'pause'], ['screen', 'eye-off'], ['sleep', 'moon'], ['shutdown', 'power']];

const two = (n: number) => String(n).padStart(2, '0');
const clockAt = (ms: number) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const leftText = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
};

/** "23:45" or "2345" → minutes from now (the next time it is that time), or null. */
function minutesUntil(text: string): number | null {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(text.trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  const now = new Date(), at = new Date(now);
  at.setHours(+m[1], +m[2], 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  return Math.max(1, Math.round((at.getTime() - now.getTime()) / 60000));
}

/**
 * The sleep timer popover, in the design system's sleep parts (Noctívago's): hour and minute fields with the picked one
 * stepped by the roller and −/+, "ends at" to type a time, common times, what happens at the end, Fade out, Start.
 * Running: the time left, big, with Add 15 min and Cancel timer.
 */
export function SleepPanel(p: { chapterEnd: () => number; chapterName: string; onClose: () => void }) {
  const l = useLook();
  const s = useSleep();
  const [min, setMin] = useState(l.sleepMin);
  const [unit, setUnit] = useState<'h' | 'm'>('m');
  const [chapter, setChapter] = useState(false);
  const [endText, setEndText] = useState('');
  const [fieldText, setFieldText] = useState('');
  const [editing, setEditing] = useState<'' | 'h' | 'm' | 'at'>('');
  const [, setNow] = useState(0);
  const rollEl = useRef<HTMLDivElement>(null);
  const roll = useRef<ReturnType<typeof installRoller> | null>(null);
  const unitRef = useRef(unit);
  unitRef.current = unit;

  // the "ends at" clock moves with the minute
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, []);

  useEffect(() => {
    if (s.running || !rollEl.current) return;
    roll.current = installRoller(rollEl.current, (up) => {
      let ok = true;
      setChapter(false);
      setMin((m) => {
        const step = unitRef.current === 'h' ? 60 : 1;
        const next = m + (up ? step : -step);
        if (next < 1 || next > MAX_MIN) { ok = false; return m; }
        return next;
      });
      return ok;
    });
    return () => { roll.current?.destroy(); roll.current = null; };
  }, [s.running]);

  const pick = (m: number) => { setMin(Math.min(MAX_MIN, Math.max(1, m))); setChapter(false); };
  const h = Math.floor(min / 60), mm = min % 60;
  const endsAt = chapter ? '' : clockAt(Date.now() + min * 60000);

  const start = () => {
    setLook('sleepMin', min);
    // the phone turns its own screen off; Fonema only stops playing
    const act = isPhone ? 'pause' : l.sleepAct;
    if (chapter) startSleep('chapter', act, l.sleepFade, p.chapterEnd());
    else startSleep(min, act, l.sleepFade);
  };

  if (s.running) {
    const at = s.endsAt ? T.sleep.at(clockAt(s.endsAt)) : T.sleep.atEnd(p.chapterName);
    return (
      <div className="sleep-pop running s-sleep-pop" role="dialog" aria-label={T.sleep.h} onClick={(e) => e.stopPropagation()}>
        <span className="sleep-pop-arrow" aria-hidden="true"></span>
        <h3>{T.sleep.h}<button className="btn-tool" type="button" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button></h3>
        <div className="sleep-read"><b>{leftText(s.left)}</b><span className="sleep-dim">{s.fading ? T.sleep.fading : T.sleep.thenLine(s.fade, T.sleep.then[s.act], at)}</span></div>
        <div className="sleep-foot"><button className="btn" type="button" onClick={() => addSleep(15)}>{T.sleep.add}</button><button className="btn btn-primary" type="button" onClick={cancelSleep}>{T.sleep.cancel}</button></div>
      </div>
    );
  }

  return (
    <div className="sleep-pop s-sleep-pop" role="dialog" aria-label={T.sleep.h} onClick={(e) => e.stopPropagation()}>
      <span className="sleep-pop-arrow" aria-hidden="true"></span>
      <h3>{T.sleep.h}<button className="btn-tool" type="button" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button></h3>
      <div className="sleep-fields s-sleep-fields">
        <label className={`sleep-unit${unit === 'h' && !chapter ? ' active' : ''}`} onClick={() => setUnit('h')}>
          <input type="text" inputMode="numeric" placeholder="0" aria-label={T.sleep.hours} value={editing === 'h' ? fieldText : chapter ? '' : h || ''}
            onFocus={() => { setUnit('h'); setEditing('h'); setFieldText(h ? String(h) : ''); }} onChange={(e) => setFieldText(e.target.value)} onBlur={(e) => { setEditing(''); const v = parseFloat(e.target.value.replace(',', '.')); if (!isNaN(v)) pick(Math.round(v * 60) + mm); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><span>{T.sleep.hr}</span>
        </label>
        <label className={`sleep-unit${unit === 'm' && !chapter ? ' active' : ''}`} onClick={() => setUnit('m')}>
          <input type="text" inputMode="numeric" placeholder="0" aria-label={T.sleep.minutes} value={editing === 'm' ? fieldText : chapter ? '' : mm || (h ? '' : '0')}
            onFocus={() => { setUnit('m'); setEditing('m'); setFieldText(String(mm)); }} onChange={(e) => setFieldText(e.target.value)} onBlur={(e) => { setEditing(''); const v = parseInt(e.target.value, 10); if (!isNaN(v)) pick(h * 60 + v); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><span>{T.sleep.min}</span>
        </label>
        <span className="sleep-dim sleep-endrow">{chapter ? T.sleep.endsWith(p.chapterName) : <>{T.sleep.endsAt} <input className="sleep-endat" type="text" inputMode="numeric" aria-label={T.sleep.endsAtName}
          value={editing === 'at' ? endText : endsAt} onFocus={() => { setEditing('at'); setEndText(endsAt); }} onChange={(e) => setEndText(e.target.value)}
          onBlur={() => { setEditing(''); const m = endText === endsAt ? null : minutesUntil(endText); if (m) pick(m); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></>}</span>
      </div>
      <div className="roll-row">
        <button type="button" className="roll-btn" aria-label={T.sleep.less} onClick={() => roll.current?.nudge(false)}><Icon n="minus" /></button>
        <div className="roller" ref={rollEl} tabIndex={0} role="slider" aria-label={unit === 'h' ? T.sleep.rollH : T.sleep.rollM} aria-valuenow={min} aria-valuetext={`${h ? h + ' h ' : ''}${mm} min`}><canvas></canvas></div>
        <button type="button" className="roll-btn" aria-label={T.sleep.more} onClick={() => roll.current?.nudge(true)}><Icon n="plus" /></button>
      </div>
      <div className="sleep-presets" role="group" aria-label={T.sleep.times}>
        {PRESETS().map(([label, v]) => (
          <button key={label} type="button" aria-pressed={v === 'chapter' ? chapter : !chapter && min === v} onClick={() => (v === 'chapter' ? setChapter(true) : pick(v))}>{label}</button>
        ))}
      </div>
      {!isPhone && <div className="sleep-acts" role="group" aria-label={T.sleep.when}>
        {ACTS.map(([v, icon]) => (
          <button key={v} type="button" aria-pressed={l.sleepAct === v} onClick={() => setLook('sleepAct', v)}><Icon n={icon} />{T.sleep.acts[v]}</button>
        ))}
      </div>}
      <div className="sleep-foot">
        <label className="toggle"><input type="checkbox" role="switch" checked={l.sleepFade} onChange={(e) => setLook('sleepFade', e.target.checked)} aria-label={T.sleep.fade} /><span className="track"></span> {T.sleep.fade}</label>
        <button className="btn btn-primary" type="button" onClick={start}><Icon n="moon" c="icon-sm" />{T.sleep.start}</button>
      </div>
    </div>
  );
}
