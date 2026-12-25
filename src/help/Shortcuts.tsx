import { useEffect, useRef, useState } from 'react';
import { Icon } from '../shared/ui';
import { SHORTCUTS } from './domain/shortcuts';
import { T } from '../text';

const OPEN = 'fonema-shortcuts';
export const openShortcuts = () => { window.dispatchEvent(new Event(OPEN)); };

/** The keyboard shortcuts sheet, once for the whole app: ? (not while typing) or Ctrl / opens and closes it on any screen. */
export function Shortcuts() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const show = () => setOn(true);
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.('input:not([type="range"], [type="checkbox"]), textarea, select');
      if (!((e.key === '?' && !typing) || (e.ctrlKey && e.key === '/'))) return;
      e.preventDefault();
      // a dialog or a menu that is open keeps the screen; the sheet itself closes
      if (!document.querySelector('dialog[open]:not(.hp-sheet), .overlay, .menu.floating')) setOn((v) => !v);
    };
    window.addEventListener(OPEN, show);
    document.addEventListener('keydown', key, true);
    return () => { window.removeEventListener(OPEN, show); document.removeEventListener('keydown', key, true); };
  }, []);
  return on ? <Sheet onClose={() => setOn(false)} /> : null;
}

function Sheet(p: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    // closed here, not only removed: that is what gives the focus back to where it was
    return () => d.close();
  }, []);
  const close = () => ref.current?.close();
  return (
    <div className="stark hp-sheet-host">
      {/* its keys stop here: Space on the sheet must not play the book behind it */}
      <dialog ref={ref} className="dialog hp-sheet" aria-labelledby="keys-h" onClose={p.onClose} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === ref.current) close(); }}>
        <div className="dialog-head"><h2 id="keys-h">{T.help.keys[0]}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={close}><Icon n="x" /></button></div>
        <div className="dialog-body thin-scroll" tabIndex={0} role="group" aria-label={T.help.shortcuts}>
          {SHORTCUTS().map(([group, keys]) => (
            <section key={group} className="hp-keys"><h3>{group}</h3>
              <dl>{keys.map(([what, ...ways]) => (
                <div key={what}><dt>{what}</dt><dd>{ways.map((w, i) => <span key={i} style={{ display: 'contents' }}>{i > 0 && <span>{T.help.or}</span>}{w.map((k) => <kbd key={k} className="kbd">{k}</kbd>)}</span>)}</dd></div>
              ))}</dl>
            </section>
          ))}
        </div>
      </dialog>
    </div>
  );
}
