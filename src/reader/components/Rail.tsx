import { api, type Book, type Now } from '../../shared/api';
import { mins, span, speedOf } from '../../shared/format';
import { plain } from '../../shared/errors';
import { Retry } from '../../shared/FailNote';
import { isPhone } from '../../shared/phone';
import { Arc, Icon } from '../../shared/ui';
import { T } from '../../text';

export type Chap = { title: string; start: number; end: number };
/** A stretch of at most 30 minutes the reader shows at once: part k of chapter ci's n. */
export type Part = { ci: number; k: number; n: number; start: number; end: number };

const Mark = ({ s }: { s: 'done' | 'run' | 'wait' }) =>
  s === 'done' ? <span className="mark done" title={T.rail.done}><Icon n="check" c="icon-sm" /></span>
    : s === 'run' ? <span className="mark run" title={T.rail.run}><Arc /></span>
      : <span className="mark wait" title={T.rail.wait}><span className="dot"></span></span>;

/** What the "Transcribing ahead" card says, or null when the book is done. */
export function txLine(book: Book, now: Now, chaps: Chap[], ahead: Book | undefined): { title: string; sub: string; run: boolean } | null {
  if (book.status === 'ready') return null;
  if (book.status === 'failed') return { title: T.fail.stopped, sub: plain(book.error).text, run: false };
  const pct = book.duration ? Math.floor((book.transcribedTo / book.duration) * 100) : 0;
  if (now.phase === 'paused') return { title: T.rail.ahead, sub: T.rail.paused, run: false };
  if (now.phase === 'game') return { title: T.rail.game, sub: T.rail.gameSub(now.note), run: false };
  if (now.phase === 'setup') return { title: T.rail.setup, sub: T.rail.setupSub, run: false };
  if (book.status === 'downloading') return { title: T.read.getting, sub: `${Math.floor(book.progress * 100)}%`, run: true };
  if (now.book && now.book !== book.id && ahead) return { title: T.rail.wait, sub: T.rail.after(ahead.title), run: false };
  if (now.phase === 'loading') return { title: T.rail.ahead, sub: T.rail.starting, run: true };
  const ci = chaps.findIndex((c) => book.transcribedTo >= c.start && book.transcribedTo < c.end);
  const left = (book.duration - book.transcribedTo) / speedOf(book);
  return { title: T.rail.ahead, sub: T.rail.sub(chaps.length > 1 ? ci + 1 : 0, pct, span(left)), run: true };
}

/** `onClose`: on the phone it is a sheet over the text, with a button of its own. `say`: a time in this book, as people name the
 * place; `pages`: how many a stretch has, which is its length in a book without audio. */
export function Rail(p: { say: (t: number) => string; pages?: (from: number, to: number) => number; onClose?: () => void; book: Book; now: Now; chaps: Chap[]; cur: number; parts: Part[]; part: number; ahead?: Book; onChapter: (i: number) => void; onPart: (k: number) => void }) {
  const { book, chaps, parts, say } = p;
  const long = (x: { start: number; end: number }) => (p.pages ? T.rail.pages(Math.max(1, p.pages(x.start, x.end))) : mins(x.end - x.start));
  // A book without chapters lists its timed parts instead, and a long chapter shows its parts under it (Dudu, 2026-12-22:
  // in long or chapterless books he lost his way and stopped listening)
  const timed = chaps.length === 1 && parts.length > 1;
  const sub = (ci: number) => parts.flatMap((x, k) => (x.ci === ci && x.n > 1 ? [{ ...x, at: k }] : []));
  const tx = txLine(book, p.now, chaps, p.ahead);
  const paused = p.now.phase === 'paused';
  const pct = book.duration ? (book.transcribedTo / book.duration) * 100 : 0;
  const state = (c: { start: number; end: number }) => (book.transcribedTo >= c.end - 0.5 ? 'done' : book.transcribedTo > c.start ? 'run' : book.status === 'ready' ? 'done' : 'wait');
  return (
    <aside className="rail" aria-label={p.onClose && (timed ? T.rail.parts : T.rail.chapters)}>
      <div className="rail-head s-k"><span>{timed ? T.rail.parts : T.rail.chapters}</span><span>{String(timed ? parts.length : chaps.length).padStart(2, '0')}</span>{p.onClose && <button className="btn btn-ghost btn-icon" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button>}</div>
      {tx && (
        <div className="tx-card">
          <div className="tx-row">
            {tx.run && !paused ? <span className="mark run"><Arc /></span> : <span className="mark wait"><span className="dot"></span></span>}
            <span className="tx-main"><b>{tx.title}</b><small>{tx.sub}</small></span>
            {isPhone ? null : p.now.phase === 'game' ? (
              <button className="btn btn-sm tx-anyway" onClick={() => api.startDespiteGame()}>{T.rail.anyway}</button>
            ) : book.status !== 'failed' && (
              <button className="btn btn-ghost btn-sm btn-icon tx-pause" aria-label={paused ? T.rail.resume : T.rail.pause}
                onClick={() => api.setPaused(!paused)}>
                <Icon n={paused ? 'play' : 'pause'} />
              </button>
            )}
          </div>
          {!isPhone && book.status === 'failed' && <Retry id={book.id} />}
          <div className="tx-bar" role="progressbar" aria-label={T.rail.bar} aria-valuenow={Math.floor(pct)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: pct + '%' }}></span></div>
        </div>
      )}
      <ol className="chapters thin-scroll">
        {timed && parts.map((x, k) => {
          const s = state(x);
          return (
            <li key={k}>
              <button className={`chap${k === p.part ? ' cur' : ''}${s === 'wait' ? ' later' : ''}`} aria-current={k === p.part ? 'true' : undefined} onClick={() => p.onPart(k)}>
                <span className="num">{String(k + 1).padStart(2, '0')}</span>
                <span className="chap-name tnum">{say(x.start)} – {say(x.end)}</span>
                {s === 'done' ? <small className="chap-len tnum">{long(x)}</small> : <Mark s={s} />}
              </button>
            </li>
          );
        })}
        {!timed && chaps.map((c, i) => {
          const s = state(c);
          return (
            <li key={i}>
              <button className={`chap${i === p.cur ? ' cur' : ''}${s === 'wait' ? ' later' : ''}`} aria-current={i === p.cur ? 'true' : undefined} onClick={() => p.onChapter(i)}>
                <span className="num">{String(i + 1).padStart(2, '0')}</span>
                <span className="chap-name" title={T.rail.startsAt(say(c.start))}>{c.title}</span>
                {/* Transcribed is the normal state, so it shows the length, never a check (a check reads as "already heard"). */}
                {s === 'done' ? <small className="chap-len tnum">{long(c)}</small> : <Mark s={s} />}
              </button>
              {i === p.cur && sub(i).length > 0 && (
                <ol className="chap-parts">
                  {sub(i).map((x) => (
                    <li key={x.at}>
                      <button className={`chap part${x.at === p.part ? ' cur' : ''}${state(x) === 'wait' ? ' later' : ''}`} aria-current={x.at === p.part ? 'true' : undefined} onClick={() => p.onPart(x.at)}>
                        <span className="num"></span>
                        <span className="chap-name">{T.rail.part(x.k + 1)} · <span className="tnum">{p.pages ? say(x.start) : say(x.start - c.start)}</span></span>
                        <small className="chap-len tnum">{long(x)}</small>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
