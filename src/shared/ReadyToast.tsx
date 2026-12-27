import { useEffect, useRef, useState } from 'react';
import type { Book } from './api';
import { Icon } from './ui';
import { T } from '../text';

const SHOW_MS = 10000;

/** The "book finished transcribing" moment: a timed toast, never a check, so "ready" never reads as "already heard". */
export function ReadyToast(p: { book: Book; current: boolean; /** it was being read without audio */ audio?: boolean; onOpen: () => void; onClose: () => void }) {
  const { book } = p;
  const [held, setHeld] = useState(false);
  const left = useRef(SHOW_MS);
  const drain = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (held) return;
    const from = performance.now();
    const ms = left.current;
    const anim = drain.current?.animate([{ transform: `scaleX(${ms / SHOW_MS})` }, { transform: 'scaleX(0)' }], { duration: ms, fill: 'forwards' });
    const t = setTimeout(p.onClose, ms);
    return () => { clearTimeout(t); anim?.cancel(); left.current = Math.max(0, ms - (performance.now() - from)); };
  }, [held, p.onClose]);

  const n = book.chapters.length;
  return (
    <div className="toast flat timed ready-toast lib-toast" role="status" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}>
      <Icon n="sparkles" />
      <div className="toast-body">
        <p className="toast-title">{p.audio ? T.ready.audio : p.current ? T.ready.here : T.ready.title}</p>
        <p>{p.audio ? T.ready.audioSub : p.current ? T.ready.hereSub(n) : T.ready.sub(book.title, n)}</p>
      </div>
      <div className="toast-side">
        {!p.current && <button className="btn btn-sm" onClick={p.onOpen}>{T.common.open}</button>}
        <button className="toast-close" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button>
      </div>
      <span className="toast-drain" ref={drain}></span>
    </div>
  );
}
