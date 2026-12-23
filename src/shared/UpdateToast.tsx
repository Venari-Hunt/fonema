import { useEffect, useRef, useState } from 'react';
import { dismissFailed, installUpdate, later, useUpdates } from './updates';
import { Icon } from './ui';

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
        <div className="toast-body"><p className="toast-title">{u.note || 'Installing…'}</p><p>Fonema opens again right where you are.</p></div>
      </div>
    );
  }
  if (u.phase === 'failed' && u.version) {
    return (
      <div className="toast flat ready-toast lib-toast" role="alert">
        <Icon n="circle-alert" />
        <div className="toast-body"><p className="toast-title">The update didn’t install</p><p>Nothing changed and your place is kept. Settings › Updates can try again.</p></div>
        <div className="toast-side"><button className="toast-close" aria-label="Close" onClick={dismissFailed}><Icon n="x" /></button></div>
      </div>
    );
  }
  if (!u.offer) return null;
  return (
    <div className={`toast flat ready-toast lib-toast${counting ? ' timed' : ''}`} role="status" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}>
      <Icon n="download" />
      <div className="toast-body">
        <p className="toast-title">{counting ? (held ? `Version ${u.version} waits while the mouse is here` : `Updating to ${u.version} in a moment`) : `Version ${u.version} is ready`}</p>
        <p>A few seconds; Fonema opens again right where you are.</p>
      </div>
      <div className="toast-side">
        <button className="btn btn-sm btn-primary" onClick={installUpdate}>Update now</button>
        <button className="btn btn-sm btn-ghost" onClick={later}>Later</button>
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
      <div className="toast-body"><p className="toast-title">Updated to {p.version}</p><p>{p.where}</p></div>
      <div className="toast-side"><button className="btn btn-sm" onClick={() => { p.onClose(); p.onNews(); }}>What’s new</button><button className="toast-close" aria-label="Close" onClick={p.onClose}><Icon n="x" /></button></div>
      <span className="toast-drain" ref={drain}></span>
    </div>
  );
}
