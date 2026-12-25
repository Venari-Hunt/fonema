import { Fragment, memo, type ReactNode } from 'react';
import { clock } from '../../shared/format';
import { Icon } from '../../shared/ui';
import { toneOf } from '../../shared/labels';
import type { LineMarks } from '../domain/marks';
import { noteName } from '../domain/page';
import type { Line, W } from '../domain/shape';

type Props = {
  words: W[]; lines: Line[]; from: number; to: number;
  /** the book has more than one voice: their words can take their colors */
  many: boolean;
  voice: (v: number) => [string, string]; showNames: 'change' | 'every' | 'never';
  /** highlights, corners and notes by line; a new map only when what this part draws changed */
  drawn: Map<number, LineMarks>;
  /** the book's notes by the word their numbers stand after: [which note, its number] */
  refs?: Map<number, [number, string][]>;
};
const mkTone = (label: string) => ({ '--mk': toneOf(label) }) as React.CSSProperties;

/** Lines are grouped in blocks the browser can skip laying out while they are off screen (a chapter can hold 10k words). */
const BLOCK = 40;
/** First line of each block: it ends where a paragraph does, or the Paragraphs layout would break mid-sentence. */
export function blocksOf(lines: Line[], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  for (let a = from; a < to;) {
    let b = Math.min(to, a + BLOCK);
    while (b < to && !lines[b].para) b++;
    out.push([a, b]);
    a = b;
  }
  return out;
}

/** The lines from a to b, with those of one stretch that only the audio says together. */
function grouped(lines: Line[], a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = a; i < b; i++) {
    const l = out[out.length - 1], own = lines[i].said === 'own';
    if (l && (lines[l[0]].said === 'own') === own && !(own && lines[i].saidStart)) l[1] = i + 1; else out.push([i, i + 1]);
  }
  return out;
}

export const SAID = 'Said in the audio, not in the book';
export const SaidLabel = () => <><Icon n="volume-2" c="icon-sm" />Audio only</>;
const SaidIcon = () => <span className="said-i" role="img" aria-label="Audio only:"><Icon n="volume-2" c="icon-sm" /></span>;

export const Lines = memo(function Lines({ words, lines, from, to, many, voice, showNames, drawn, refs }: Props) {
  const word = (i: number) => {
    const w = words[i], el = <span key={i} className={`w${w.nm ? ' nm' : ''}${w.neg ? ' neg' : ''}`} data-i={i}>{w.w}</span>, fn = refs?.get(i);
    // the number never starts a line without its word
    return fn ? <span key={i} className="fn-at">{el}{fn.map(([n, label], k) => <button key={k} className="fn" data-n={n} data-label={noteName(label)} aria-label={`Note ${noteName(label)}`} aria-expanded={false} aria-haspopup="dialog">{noteName(label)}</button>)}</span> : el;
  };
  const spaced = (from: number, to: number) => { const out: ReactNode[] = []; for (let i = from; i < to; i++) { if (i > from) out.push(' '); out.push(word(i)); } return out; };
  const blocks = blocksOf(lines, from, to);
  return (
    <div className="lines">
      {blocks.map(([a, b]) => (
        <div className="blk" key={a}>
          {grouped(lines, a, b).map(([x, y]) => {
          const drawnLines = lines.slice(x, y).map((L, k) => {
            const li = x + k;
            const [vName, tone] = voice(L.v);
            const mk = drawn.get(li);
            // which layout shows the name here: Lines at each change of voice, Paragraphs only where one opens
            const inLines = showNames === 'every' || (showNames === 'change' && (L.label || li === from));
            const inParas = showNames !== 'never' && (L.paraLabel || li === from);
            return (
              <Fragment key={li}>
                {L.para && li > from && (k > 0 || L.said !== 'own') && <div className="para"></div>}
                {inLines || inParas ? (
                  <div className={`voice${inLines ? '' : ' paras-only'}${inParas ? '' : ' lines-only'}`} style={{ '--tone': `var(--color-${tone})` } as React.CSSProperties}>
                    <span></span><button className="vname" data-vi={L.v} title="Rename or recolor this voice"><Icon n="user" c="icon-sm" />{vName}<Icon n="pencil" c="icon-sm ve-pen" /></button>
                  </div>
                ) : null}
                <div className={`ln${many ? ' vc' : ''}`} data-l={li} data-t={L.t0} style={{ '--tone': `var(--color-${tone})`, '--ind': L.ind } as React.CSSProperties}>
                  <button className="gut" tabIndex={-1} aria-label={`Play from ${clock(L.t0)}`}>{clock(L.t0)}</button>
                  <p className={`txt${L.said === 'in' ? ' said-in' : ''}`} title={L.said && SAID}>
                    {L.said === 'in' && L.saidStart && <SaidIcon />}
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
          });
          if (lines[x].said !== 'own') return drawnLines;
          return (
            <Fragment key={`s${x}`}>
              {x > from && <div className="para"></div>}
              <div className="said">
                {(lines[x].saidStart || x === from) && <p className="said-k"><SaidLabel /></p>}
                {drawnLines}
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
  if (a.from !== b.from || a.to !== b.to || a.many !== b.many || a.voice !== b.voice || a.showNames !== b.showNames || a.drawn !== b.drawn || a.refs !== b.refs) return false;
  if (a.words === b.words && a.lines === b.lines) return true;
  for (let l = a.from; l < a.to; l++) if (a.lines[l] !== b.lines[l]) return false;
  return true;
});
