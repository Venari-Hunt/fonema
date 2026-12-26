import { useEffect, useRef, useState } from 'react';
import { dismissFailed, installUpdate, later, useUpdates } from './updates';
import { isPhone } from './phone';
import { Icon } from './ui';
import { T } from '../text';

const COUNT_MS = 10000;

/**
 * The update moments, in ReadyToast's own parts: a new version to offer (Update now / Later), Update by itself counting
 * down 10 s while nothing plays (hover holds it), the install itself, and a failed one.
 */
export function UpdateToast() {
  const u = useUpdates();
  const [held, setHeld] = useState(false);
  const drain = useRef<HTMLSpanElement>(null);
  const counting = u.offer && u.countdown;

  useEffect(() => {
    if (!counting || held) return;
    const anim = drain.current?.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: COUNT_MS, fill: 'forwards' });
    const t = setTimeout(installUpdate, COUNT_MS);
    return () => { clearTimeout(t); anim?.cancel(); };
  }, [counting, held]);

  if (u.phase === 'installing') {
    return (
      <div className="toast flat ready-toast lib-toast" role="status">
        <Icon n="download" />
        <div className="toast-body"><p className="toast-title">{u.note || T.update.installing}</p><p>{isPhone ? T.phone.update.opensAgain : T.update.opensAgain}</p></div>
      </div>
    );
  }
  if (u.phase === 'failed' && u.version) {
    return (
      <div className="toast flat ready-toast lib-toast" role="alert">
        <Icon n="circle-alert" />
        <div className="toast-body"><p className="toast-title">{T.update.failed}</p><p>{T.update.failedSub}</p></div>
        <div className="toast-side"><button className="toast-close" aria-label={T.common.close} onClick={dismissFailed}><Icon n="x" /></button></div>
      </div>
    );
  }
  if (!u.offer) return null;
  return (
    <div className={`toast flat ready-toast lib-toast${counting ? ' timed' : ''}`} role="status" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}>
      <Icon n="download" />
      <div className="toast-body">
        <p className="toast-title">{counting ? (held ? T.update.waits(u.version) : T.update.soon(u.version)) : T.update.ready(u.version)}</p>
        <p>{!isPhone ? T.update.seconds : u.ask ? T.phone.update.ask : T.phone.update.seconds}</p>
      </div>
      <div className="toast-side">
        <button className="btn btn-sm btn-primary" onClick={installUpdate}>{T.update.now}</button>
        <button className="btn btn-sm btn-ghost" onClick={later}>{T.update.later}</button>
      </div>
      {counting && <span className="toast-drain" ref={drain}></span>}
    </div>
  );
}

/** After an update: what came back, timed like ReadyToast. */
export function UpdatedToast(p: { version: string; where: string; onNews: () => void; onClose: () => void }) {
  const drain = useRef<HTMLSpanElement>(null);
  const [held, setHeld] = useState(false);
  const left = useRef(COUNT_MS);
  useEffect(() => {
    if (held) return;
    const from = performance.now();
    const ms = left.current;
    const anim = drain.current?.animate([{ transform: `scaleX(${ms / COUNT_MS})` }, { transform: 'scaleX(0)' }], { duration: ms, fill: 'forwards' });
    const t = setTimeout(p.onClose, ms);
    return () => { clearTimeout(t); anim?.cancel(); left.current = Math.max(0, ms - (performance.now() - from)); };
  }, [held, p.onClose]);
  return (
    <div className="toast flat timed ready-toast lib-toast" role="status" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}>
      <Icon n="circle-check" />
      <div className="toast-body"><p className="toast-title">{T.update.updated(p.version)}</p><p>{p.where}</p></div>
      <div className="toast-side"><button className="btn btn-sm" onClick={() => { p.onClose(); p.onNews(); }}>{T.update.news}</button><button className="toast-close" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button></div>
      <span className="toast-drain" ref={drain}></span>
    </div>
  );
}
