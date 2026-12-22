import { Fragment, memo } from 'react';
import { clock } from '../../shared/format';
import { Icon } from '../../shared/ui';
import type { Line, W } from '../domain/shape';

type Props = {
  words: W[]; lines: Line[]; from: number; to: number;
  voice: (v: number) => [string, string]; showNames: 'change' | 'every' | 'never';
};

/** Lines are grouped in blocks the browser can skip laying out while they are off screen (a chapter can hold 10k words). */
const BLOCK = 40;

export const Lines = memo(function Lines({ words, lines, from, to, voice, showNames }: Props) {
  const blocks: number[][] = [];
  for (let l = from; l < to; l += BLOCK) blocks.push([l, Math.min(to, l + BLOCK)]);
  return (
    <div className="lines">
      {blocks.map(([a, b]) => (
        <div className="blk" key={a}>
          {lines.slice(a, b).map((L, k) => {
            const li = a + k;
            const [vName, tone] = voice(L.v);
            const label = showNames === 'every' || (showNames === 'change' && (L.label || li === from));
            return (
              <Fragment key={li}>
                {label ? (
                  <div className="voice" style={{ '--tone': `var(--color-${tone})` } as React.CSSProperties}>
                    <span></span><button className="vname" data-vi={L.v} title="Rename or recolor this voice"><Icon n="user" c="icon-sm" />{vName}<Icon n="pencil" c="icon-sm ve-pen" /></button>
                  </div>
                ) : null}
                <div className="ln" data-l={li} data-t={L.t0} style={{ '--tone': `var(--color-${tone})`, '--ind': L.ind } as React.CSSProperties}>
                  <button className="gut" tabIndex={-1} aria-label={`Play from ${clock(L.t0)}`}>{clock(L.t0)}</button>
                  <p className="txt">
                    {words.slice(L.from, L.to).map((w, j) => {
                      const i = L.from + j;
                      return (
                        <Fragment key={i}><span className={`w${w.nm ? ' nm' : ''}${w.neg ? ' neg' : ''}`} data-i={i}>{w.w}</span>{' '}</Fragment>
                      );
                    })}
                  </p>
                </div>
              </Fragment>
            );
          })}
        </div>
      ))}
    </div>
  );
}, (a, b) => {
  // a landed piece hands new arrays but keeps every finished line the same object: skip the re-render when this part's
  // lines did not change (owner, 2026-12-22: each piece re-rendered the ~3k words on screen)
  if (a.from !== b.from || a.to !== b.to || a.voice !== b.voice || a.showNames !== b.showNames) return false;
  if (a.words === b.words && a.lines === b.lines) return true;
  for (let l = a.from; l < a.to; l++) if (a.lines[l] !== b.lines[l]) return false;
  return true;
});
