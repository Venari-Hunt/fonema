import { useEffect, useRef, useState } from 'react';
import { SetupList, setupDone, setupParts, useSetup } from '../../shared/setup';
import { setupPercent } from '../../shared/setupProgress';
import { Arc, Icon } from '../../shared/ui';
import { T } from '../../text';

/** Setup goes on under the intro: a line over the footer, what it is getting now, and every part on a click. */
export function SetupFoot() {
  const { status, steps } = useSetup();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('click', click);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('click', click); document.removeEventListener('keydown', key); };
  }, [open]);

  if (!status) return <span></span>;
  const parts = setupParts(status, steps);
  const done = setupDone(status);
  const work = parts.find((p) => p.state === 'working');
  const failed = parts.find((p) => p.state === 'failed');
  return (
    <div className="in-setup-wrap" ref={wrap}>
      {work && <span className="in-bar" style={{ width: `${setupPercent(parts)}%` }}></span>}
      {/* parts sit before their button in the page so that Tab goes back into them, and on screen above it */}
      {open && <div className="in-parts list"><SetupList retry /></div>}
      <button className="in-setup" ref={btn} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="s-k">{work ? T.library.settingUp : T.set.h.setup}</span>
        <b>
          {work ? <Arc sm /> : <span className={done ? 'ok' : failed ? 'bad' : ''}><Icon n={!status.gpu ? 'info' : done ? 'circle-check' : 'circle-alert'} c="icon-sm" /></span>}
          <span>{work ? [work.title, work.note].filter(Boolean).join(' · ') : failed ? T.intro.didnt(failed.title) : !status.gpu ? T.intro.noCard : T.setup.all}</span>
          <Icon n={open ? 'chevron-down' : 'chevron-up'} c="icon-sm" />
        </b>
      </button>
    </div>
  );
}
