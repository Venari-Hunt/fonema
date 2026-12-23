import { Fragment, memo, type ReactNode } from 'react';
import { clock } from '../../shared/format';
import { Icon } from '../../shared/ui';
import { toneOf } from '../../shared/labels';
import type { LineMarks } from '../domain/marks';
import type { Line, W } from '../domain/shape';

type Props = {
  words: W[]; lines: Line[]; from: number; to: number;
  voice: (v: number) => [string, string]; showNames: 'change' | 'every' | 'never';
  /** highlights, corners and notes by line; a new map only when what this part draws changed */
  drawn: Map<number, LineMarks>;
};
const mkTone = (label: string) => ({ '--mk': toneOf(label) }) as React.CSSProperties;

/** Lines are grouped in blocks the browser can skip laying out while they are off screen (a chapter can hold 10k words). */
const BLOCK = 40;

export const Lines = memo(function Lines({ words, lines, from, to, voice, showNames, drawn }: Props) {
  const word = (i: number) => { const w = words[i]; return <span key={i} className={`w${w.nm ? ' nm' : ''}${w.neg ? ' neg' : ''}`} data-i={i}>{w.w}</span>; };
  const spaced = (from: number, to: number) => { const out: ReactNode[] = []; for (let i = from; i < to; i++) { if (i > from) out.push(' '); out.push(word(i)); } return out; };
  const blocks: number[][] = [];
  for (let l = from; l < to; l += BLOCK) blocks.push([l, Math.min(to, l + BLOCK)]);
  return (
    <div className="lines">
      {blocks.map(([a, b]) => (
        <div className="blk" key={a}>
          {lines.slice(a, b).map((L, k) => {
            const li = a + k;
            const [vName, tone] = voice(L.v);
            const mk = drawn.get(li);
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
                    {(mk?.runs.length ? mk.runs : [{ m: null, from: L.from, to: L.to, end: false }]).map((r) => (
                      <Fragment key={r.from}>
                        {r.m ? (
                          <mark className="mk-h" data-m={r.m.id} style={mkTone(r.m.label)}>{spaced(r.from, r.to)}{r.end && (
                            <span className="mk-end"><button className="mk-pen" data-m={r.m.id} aria-label="Change this highlight" title="Change this highlight"><Icon n="pencil" /></button></span>
                          )}</mark>
                        ) : spaced(r.from, r.to)}{' '}
                      </Fragment>
                    ))}
                  </p>
                  {mk?.folds[0] && <button className="mk-fold" data-m={mk.folds[0].id} style={mkTone(mk.folds[0].label)} aria-label={`Bookmark at ${clock(L.t0)}. Change it`} title="Change this bookmark"></button>}
                  {mk?.notes.map((m) => <button key={m.id} className="mk-note" data-m={m.id} style={mkTone(m.label)} aria-label={`Note: ${m.note}. Change it`}>{m.note}</button>)}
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
  if (a.from !== b.from || a.to !== b.to || a.voice !== b.voice || a.showNames !== b.showNames || a.drawn !== b.drawn) return false;
  if (a.words === b.words && a.lines === b.lines) return true;
  for (let l = a.from; l < a.to; l++) if (a.lines[l] !== b.lines[l]) return false;
  return true;
});
