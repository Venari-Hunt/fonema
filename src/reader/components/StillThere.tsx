import { useEffect, useRef, useState } from 'react';
import { clock } from '../../shared/format';
import { dismissPaused, here, pauseNow, usePresence } from '../../shared/presence';
import { getLook } from '../../shared/look';
import { Icon } from '../../shared/ui';

/** "Still listening?" and what happened after no answer (shared/presence.ts), as the app's toasts. */
export function StillThere() {
  const p = usePresence();
  const [, tick] = useState(0);
  const drain = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!p.asking) return;
    const ms = Math.max(0, p.until - Date.now());
    const anim = drain.current?.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: ms, fill: 'forwards' });
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => { clearInterval(t); anim?.cancel(); };
  }, [p.asking, p.until]);

  const back = getLook().askBack;
  if (p.asking) {
    const left = Math.max(0, Math.ceil((p.until - Date.now()) / 1000));
    return (
      <div className="toast flat timed ready-toast lib-toast" role="alert">
        <Icon n="bell" />
        <div className="toast-body">
          <p className="toast-title">Still listening?</p>
          <p>{left > 0 ? `Pausing in ${left} s` : 'Fading out'}{back ? `, then back to ${clock(p.quietAt)}, where things went quiet` : ''}. Any key or mouse move counts.</p>
        </div>
        <div className="toast-side">
          <button className="btn btn-sm btn-primary" onClick={here}>I’m here</button>
          <button className="btn btn-sm btn-ghost" onClick={pauseNow}>Pause now</button>
        </div>
        <span className="toast-drain" ref={drain}></span>
      </div>
    );
  }
  if (p.paused) {
    return (
      <div className="toast flat ready-toast lib-toast" role="status">
        <Icon n="pause" />
        <div className="toast-body">
          <p className="toast-title">Paused while you were away</p>
          <p>{back ? `Back at ${clock(p.quietAt)}, where things went quiet.` : 'Play goes on from where it stopped.'}</p>
        </div>
        <div className="toast-side"><button className="toast-close" aria-label="Close" onClick={dismissPaused}><Icon n="x" /></button></div>
      </div>
    );
  }
  return null;
}
