import { useEffect, useRef, useState } from 'react';
import { Arc, Icon } from '../../shared/ui';
import { T } from '../../text';
import { usePopPlace } from '../popPlace';
import type { OpenMeaning } from './MeaningPop';
import { answerFor, stateNow } from '../../dev/explain';

/** MOCK: a passage in plain words, beside it. Nothing under the screen yet: the answers are written by hand (src/dev/explain.ts). */
export function ExplainPop({ look, el, last, byKey, onClose }: OpenMeaning & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const [state, setState] = useState(stateNow), [said, setSaid] = useState(''), [again, setAgain] = useState(0);
  const E = T.explain, all = answerFor(look, again), done = said.length >= all.length;
  useEffect(() => {
    if (state !== 'ready') return;
    let n = 0, step: ReturnType<typeof setInterval> | undefined;
    setSaid('');
    const start = setTimeout(() => { step = setInterval(() => { n = all.indexOf(' ', n + 1); if (n < 0) { n = all.length; clearInterval(step); } setSaid(all.slice(0, n)); }, 30); }, 700);
    return () => { clearTimeout(start); clearInterval(step); };
  }, [state, all]);
  useEffect(() => { if (state !== 'getting') return; const t = setTimeout(() => setState('ready'), 2500); return () => clearTimeout(t); }, [state]);
  const pos = usePopPlace(ref, el, [state, said], last);
  const placed = pos !== null;
  useEffect(() => { if (placed && byKey) (body.current?.querySelector<HTMLElement>('.btn') ?? body.current)?.focus({ preventScroll: true }); }, [placed, byKey]);
  return (
    <div ref={ref} className="fn-pop mean-pop" role="dialog" aria-label={E.h} style={{ ...(pos ?? { left: 0, top: 0, visibility: 'hidden' as const }) }}>
      <div className="fn-head">{E.h}<button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} title={T.read.closeEsc} onClick={onClose}><Icon n="x" c="icon-sm" /></button></div>
      <div ref={body} className="fn-body thin-scroll" tabIndex={0} role="region" aria-label={E.h} aria-busy={state === 'ready' && !done}>
        {state === 'busy' ? <><p><b>{E.busy}</b></p><p className="muted">{E.busySub}</p></>
          : state !== 'ready' ? (
            <div className="mean-get">
              <p><b>{E.model}</b></p>
              <p>{E.getSub}</p>
              <button className="btn btn-sm btn-primary" disabled={state === 'getting'} onClick={() => setState('getting')}>{state === 'getting' ? <Arc sm /> : <Icon n="download" c="icon-sm" />} {state === 'getting' ? T.meaning.getting : T.meaning.get}</button>
            </div>
          ) : said ? <p>{said}</p> : <p className="ex-wait muted"><Arc sm /> {E.reading}</p>}
      </div>
      {state === 'ready' && <div className="mean-foot ex-foot"><button className="btn btn-ghost btn-sm" disabled={!done} onClick={() => setAgain(again + 1)}><Icon n="refresh-cw" c="icon-sm" /> {E.again}</button><small>{E.wrong}</small></div>}
    </div>
  );
}
