import { useEffect, useRef, useState } from 'react';
import { clock } from '../../shared/format';
import { dismissPaused, here, pauseNow, usePresence } from '../../shared/presence';
import { getLook } from '../../shared/look';
import { Icon } from '../../shared/ui';
import { T } from '../../text';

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
          <p className="toast-title">{T.sleep.there}</p>
          <p>{T.sleep.pausing(left, back ? clock(p.quietAt) : '')}</p>
        </div>
        <div className="toast-side">
          <button className="btn btn-sm btn-primary" onClick={here}>{T.sleep.here}</button>
          <button className="btn btn-sm btn-ghost" onClick={pauseNow}>{T.sleep.pauseNow}</button>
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
          <p className="toast-title">{T.sleep.away}</p>
          <p>{back ? T.sleep.awayBack(clock(p.quietAt)) : T.sleep.awayOn}</p>
        </div>
        <div className="toast-side"><button className="toast-close" aria-label={T.common.close} onClick={dismissPaused}><Icon n="x" /></button></div>
      </div>
    );
  }
  return null;
}
