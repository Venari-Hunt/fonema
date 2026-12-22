import { useEffect, useRef, useState } from 'react';
import { cancelWarning, goNow, useSleep } from '../../shared/sleep';
import { Icon } from '../../shared/ui';

/** The 30 s before the sleep timer puts the PC to sleep or shuts it down (Noctívago's warning), as the app's toast. */
export function SleepWarning() {
  const s = useSleep();
  const [, tick] = useState(0);
  const drain = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!s.warnUntil) return;
    const ms = s.warnUntil - Date.now();
    const anim = drain.current?.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: Math.max(0, ms), fill: 'forwards' });
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => { clearInterval(t); anim?.cancel(); };
  }, [s.warnUntil]);
  if (!s.warnUntil) return null;
  const left = Math.max(0, Math.ceil((s.warnUntil - Date.now()) / 1000));
  const off = s.act === 'shutdown';
  return (
    <div className="toast flat timed ready-toast lib-toast" role="alert">
      <Icon n={off ? 'power' : 'moon'} />
      <div className="toast-body">
        <p className="toast-title">{off ? 'Shutting down' : 'Going to sleep'} in {left} s</p>
        <p>The sleep timer ended. Your place is saved.</p>
      </div>
      <div className="toast-side">
        <button className="btn btn-sm btn-primary" onClick={cancelWarning}>Cancel</button>
        <button className="btn btn-sm btn-ghost" onClick={goNow}>{off ? 'Shut down now' : 'Sleep now'}</button>
      </div>
      <span className="toast-drain" ref={drain}></span>
    </div>
  );
}
