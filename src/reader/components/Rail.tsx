import { api, type Book, type Now } from '../../shared/api';
import { clock, mins, span, speedOf } from '../../shared/format';
import { Arc, Icon } from '../../shared/ui';

export type Chap = { title: string; start: number; end: number };

const Mark = ({ s }: { s: 'done' | 'run' | 'wait' }) =>
  s === 'done' ? <span className="mark done" title="Transcribed"><Icon n="check" c="icon-sm" /></span>
    : s === 'run' ? <span className="mark run" title="Transcribing"><Arc /></span>
      : <span className="mark wait" title="Waiting"><span className="dot"></span></span>;

/** What the "Transcribing ahead" card says, or null when the book is done. */
export function txLine(book: Book, now: Now, chaps: Chap[], ahead: Book | undefined): { title: string; sub: string; run: boolean } | null {
  if (book.status === 'ready') return null;
  if (book.status === 'failed') return { title: 'Transcribing stopped', sub: book.error, run: false };
  const pct = book.duration ? Math.floor((book.transcribedTo / book.duration) * 100) : 0;
  if (now.phase === 'paused') return { title: 'Transcribing ahead', sub: 'Paused', run: false };
  if (now.phase === 'game') return { title: 'Paused for a game', sub: `${now.note} is running`, run: false };
  if (now.phase === 'setup') return { title: 'Waiting for setup', sub: 'Settings › Setup shows how far it is', run: false };
  if (book.status === 'downloading') return { title: 'Getting the audio', sub: `${Math.floor(book.progress * 100)}%`, run: true };
  if (now.book && now.book !== book.id && ahead) return { title: 'Waiting', sub: `After ${ahead.title}`, run: false };
  if (now.phase === 'loading') return { title: 'Transcribing ahead', sub: 'Starting the engine', run: true };
  const ci = chaps.findIndex((c) => book.transcribedTo >= c.start && book.transcribedTo < c.end);
  const left = (book.duration - book.transcribedTo) / speedOf(book);
  return { title: 'Transcribing ahead', sub: `${chaps.length > 1 && ci >= 0 ? `Chapter ${ci + 1} · ` : ''}${pct}% of the book · about ${span(left)} left`, run: true };
}

export function Rail(p: { book: Book; now: Now; chaps: Chap[]; cur: number; ahead?: Book; onChapter: (i: number) => void }) {
  const { book, chaps } = p;
  const tx = txLine(book, p.now, chaps, p.ahead);
  const paused = p.now.phase === 'paused';
  const pct = book.duration ? (book.transcribedTo / book.duration) * 100 : 0;
  const state = (c: Chap) => (book.transcribedTo >= c.end - 0.5 ? 'done' : book.transcribedTo > c.start ? 'run' : book.status === 'ready' ? 'done' : 'wait');
  return (
    <aside className="rail">
      <div className="rail-head s-k"><span>Chapters</span><span>{String(chaps.length).padStart(2, '0')}</span></div>
      {tx && (
        <div className="tx-card">
          <div className="tx-row">
            {tx.run && !paused ? <span className="mark run"><Arc /></span> : <span className="mark wait"><span className="dot"></span></span>}
            <span className="tx-main"><b>{tx.title}</b><small>{tx.sub}</small></span>
            {p.now.phase === 'game' ? (
              <button className="btn btn-sm tx-anyway" onClick={() => api.startDespiteGame()}>Start anyway</button>
            ) : book.status !== 'failed' && (
              <button className="btn btn-ghost btn-sm btn-icon tx-pause" aria-label={paused ? 'Resume transcribing' : 'Pause transcribing'}
                onClick={() => api.setPaused(!paused)}>
                <Icon n={paused ? 'play' : 'pause'} />
              </button>
            )}
          </div>
          <div className="tx-bar" role="progressbar" aria-label="Book transcribed" aria-valuenow={Math.floor(pct)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: pct + '%' }}></span></div>
        </div>
      )}
      <ol className="chapters thin-scroll">
        {chaps.map((c, i) => {
          const s = state(c);
          return (
            <li key={i}>
              <button className={`chap${i === p.cur ? ' cur' : ''}${s === 'wait' ? ' later' : ''}`} aria-current={i === p.cur ? 'true' : undefined} onClick={() => p.onChapter(i)}>
                <span className="num">{String(i + 1).padStart(2, '0')}</span>
                <span className="chap-name" title={`Starts at ${clock(c.start)}`}>{c.title}</span>
                {/* Transcribed is the normal state, so it shows the length, never a check (a check reads as "already heard"). */}
                {s === 'done' ? <small className="chap-len tnum">{mins(c.end - c.start)}</small> : <Mark s={s} />}
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
