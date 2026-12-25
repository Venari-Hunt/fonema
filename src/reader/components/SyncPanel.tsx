import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../../shared/api';
import { clock, dec } from '../../shared/format';
import { plain } from '../../shared/errors';
import { useReturnFocus } from '../../shared/focus';
import type { Sound } from '../../shared/phone';
import { Icon, Segmented } from '../../shared/ui';
import type { W } from '../domain/shape';
import { T } from '../../text';

type Props = {
  bookId: string;
  words: W[];
  /** the stretch: word indices [a, b) */
  a: number;
  b: number;
  x: number;
  y: number;
  audio: Sound | null;
  /** where the glow is (audio time minus Glow timing): what a tap means */
  glowTime: () => number;
  onClose: () => void;
};

const LEAD = 3; // seconds played before the stretch

/**
 * "Fix sync here…" (docs/sync-fix.md, step 3), in the app's popover parts. Tap to sync: play the stretch, tap Space at
 * the first word and at the last; the words between share the time. Nudge: move the stretch by tenths of a second
 * ([ and ]). From the audio: the engine hears the stretch again (sync_retime). Use what was heard: the transcript's own words for that time. Every fix is kept (sync.fixes.json) and can be
 * taken back with Undo last fix.
 */
type Mode = 'audio' | 'tap' | 'nudge' | 'heard';

export function SyncPanel(p: Props) {
  const first = p.words[p.a], last = p.words[p.b - 1];
  const [mode, setMode] = useState<Mode>('audio');
  const [taps, setTaps] = useState<number[]>([]);
  const [d, setD] = useState(0);
  const [info, setInfo] = useState<[number, boolean]>([0, false]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: p.x, top: p.y });
  useReturnFocus();
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => { api.syncInfo(p.bookId).then(setInfo).catch(() => {}); }, [p.bookId]);
  // inside the window, like the menu it came from
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ left: Math.max(16, Math.min(p.x, innerWidth - r.width - 16)), top: Math.max(16, Math.min(p.y, innerHeight - r.height - 16)) });
  }, [p.x, p.y, mode]);

  const play = () => {
    const a = p.audio;
    if (!a) return;
    a.currentTime = Math.max(0, first.t - LEAD);
    a.play().catch(() => {});
  };
  const tap = () => setTaps((t) => (t.length >= 2 ? [p.glowTime()] : [...t, p.glowTime()]));

  // Space taps and [ ] nudge while this is open (before the reader's own Space, which plays and pauses)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, dialog[open]')) return;
      if (mode === 'tap' && e.key === ' ') { e.preventDefault(); e.stopPropagation(); tap(); }
      if (mode === 'nudge' && (e.key === '[' || e.key === ']')) { e.preventDefault(); setD((v) => Math.round((v + (e.key === ']' ? 0.1 : -0.1)) * 10) / 10); }
      if (e.key === 'Escape') { e.stopPropagation(); p.onClose(); }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (mode === 'audio') {
      setBusy(true);
      setErr('');
      try {
        const n = await api.syncRetime(p.bookId, first.t, last.t);
        setInfo(([, h]) => [n, h]);
        p.onClose();
      } catch (e) { setErr(plain(e).text); } finally { setBusy(false); }
      return;
    }
    const kind = mode === 'tap' ? { kind: 'tap', n0: taps[0], n1: taps[1] } : mode === 'nudge' ? { kind: 'nudge', d } : { kind: 'heard' };
    setBusy(true);
    setErr('');
    try {
      const n = await api.syncFix(p.bookId, { t0: first.t, t1: last.t, ...kind });
      setInfo(([, h]) => [n, h]);
      p.audio?.pause();
      p.onClose();
    } catch (e) { setErr(plain(e).text); } finally { setBusy(false); }
  };
  const undo = async () => {
    setBusy(true);
    try { const n = await api.syncUndo(p.bookId); setInfo(([, h]) => [n, h]); } catch (e) { setErr(plain(e).text); } finally { setBusy(false); }
  };

  const text = p.words.slice(p.a, p.b).map((w) => w.w).join(' ');
  const ready = mode === 'audio' ? true : mode === 'tap' ? taps.length === 2 && taps[1] > taps[0] : mode === 'nudge' ? d !== 0 : info[1];
  const modes: [Mode, string][] = [['audio', T.sync.auto], ['tap', T.sync.tap], ['nudge', T.sync.nudge]];
  const say = T.sync.tapSub(LEAD, first.w, last.w);
  if (info[1]) modes.push(['heard', T.sync.heard]);

  return (
    <div className="sleep-pop running s-sync-pop" ref={box} tabIndex={-1} role="dialog" aria-label={T.sync.h} style={{ left: pos.left, top: pos.top }} onClick={(e) => e.stopPropagation()}>
      <h3>{T.sync.h}<button className="btn-tool" type="button" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button></h3>
      <div className="s-sync-body">
        <p className="s-sync-text">“{text.length > 140 ? text.slice(0, 140) + '…' : text}”<span className="sleep-dim tnum"> {clock(first.t)}–{clock(last.e)}</span></p>
        <Segmented label={T.sync.how} value={mode} options={modes} onChange={(m) => { setMode(m); setErr(''); }} />
        {mode === 'tap' && (
          <>
            <p className="sleep-dim">{say[0]}<kbd>{T.help.space}</kbd>{say[1]}</p>
            <div className="s-sync-row">
              <button className="btn" type="button" onClick={play}><Icon n="play" c="icon-sm" />{T.sync.play}</button>
              <button className="btn" type="button" onClick={tap}>{T.sync.tap} <kbd>{T.help.space}</kbd></button>
              <span className="sleep-dim tnum">{taps.length ? T.sync.firstTap(clock(taps[0])) : T.sync.noTaps}{taps.length > 1 ? T.sync.lastTap(clock(taps[1])) : ''}</span>
            </div>
          </>
        )}
        {mode === 'nudge' && (
          <>
            <p className="sleep-dim">{T.sync.nudgeSub}</p>
            <div className="s-sync-row">
              <button className="btn" type="button" onClick={() => setD((v) => Math.round((v - 0.1) * 10) / 10)}><kbd>[</kbd> {T.sync.earlier}</button>
              <b className="tnum s-sync-d">{d > 0 ? '+' : d < 0 ? '−' : ''}{dec(Math.abs(d).toFixed(1))} s</b>
              <button className="btn" type="button" onClick={() => setD((v) => Math.round((v + 0.1) * 10) / 10)}>{T.sync.later} <kbd>]</kbd></button>
              <button className="btn btn-ghost" type="button" onClick={play}><Icon n="play" c="icon-sm" />{T.sync.play}</button>
            </div>
          </>
        )}
        {mode === 'audio' && <p className="sleep-dim">{T.sync.autoSub}</p>}
        {mode === 'heard' && <p className="sleep-dim">{T.sync.heardSub}</p>}
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
      <div className="sleep-foot">
        {info[0] > 0 && <button className="btn btn-ghost" type="button" disabled={busy} onClick={undo}>{T.sync.undo(info[0])}</button>}
        <button className="btn btn-primary" type="button" disabled={!ready || busy} onClick={save}>{mode === 'audio' ? (busy ? T.sync.listening : T.sync.retime) : T.sync.save}</button>
      </div>
    </div>
  );
}
