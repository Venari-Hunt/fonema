import { useEffect, useState, type ReactNode } from 'react';
import { api, type Book, type BookPatch } from '../shared/api';
import { plain } from '../shared/errors';
import { Icon } from '../shared/ui';
import { T } from '../text';
import { half } from './domain/dates';
import { byKey } from './domain/diary';

/** The part of star i that `grade` (in halves) fills. */
const Fill = ({ grade, i }: { grade: number; i: number }) => (grade - i * 2 >= 1 ? <Icon n="star" c={grade - i * 2 >= 2 ? 'on' : 'on half'} /> : null);

/** Stars given, in halves (1 to 10). */
export const Stars = ({ grade }: { grade: number }) => (
  <span className="stars" role="img" aria-label={T.diary.ofFive(half(grade))}>
    {[0, 1, 2, 3, 4].map((i) => <span key={i}><Icon n="star" c="off" /><Fill grade={grade} i={i} /></span>)}
  </span>
);

/** Stars to set: the left half of one is a half, a click on the same takes them off; also by the arrows and by 0 to 5. */
export function StarKeys({ label, grade, onGrade, onOver }: { label: string; grade: number; onGrade: (grade: number) => void; /** what the mouse is on, null when it leaves */ onOver?: (grade: number | null) => void }) {
  const [over, setOver] = useState<number | null>(null);
  const see = (n: number | null) => { setOver(n); onOver?.(n); };
  const at = (e: React.MouseEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); return Math.max(1, Math.min(10, Math.ceil(((e.clientX - r.left) / r.width) * 10))); };
  return (
    <div className="rate-keys" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={5} aria-valuenow={grade / 2} aria-valuetext={grade ? T.diary.stars(half(grade), grade === 2) : T.diary.noStars}
      onPointerMove={(e) => see(at(e))} onPointerLeave={() => see(null)} onClick={(e) => { onGrade(at(e) === grade ? 0 : at(e)); see(null); }}
      onKeyDown={(e) => {
        const to = e.ctrlKey || e.altKey || e.metaKey ? null : byKey(e.key, grade);
        if (to === null) return;
        e.preventDefault();
        // the page behind has keys of its own (reader/engine.ts scrolls with the arrows)
        e.stopPropagation();
        onGrade(to);
      }}>
      {[0, 1, 2, 3, 4].map((i) => <span key={i}><Icon n="star" c="off" /><Fill grade={over ?? grade} i={i} /></span>)}
    </div>
  );
}

export const Like = ({ on, onLike }: { on: boolean; onLike: (on: boolean) => void }) => (
  <button type="button" className="like" aria-pressed={on} aria-label={T.diary.like} title={T.diary.like} onClick={() => onLike(!on)}><Icon n="heart" /></button>
);

/** A book's stars and heart, set right where they show. */
export function Yours({ book, onErr }: { book: Book; onErr: (text: string) => void }) {
  // what was set shows at once, until the book comes back with it
  const [mine, setMine] = useState<Pick<BookPatch, 'grade' | 'liked'>>({});
  useEffect(() => setMine({}), [book]);
  const set = (patch: Pick<BookPatch, 'grade' | 'liked'>) => { setMine((m) => ({ ...m, ...patch })); api.updateBook(book.id, patch).catch((e) => { setMine({}); onErr(plain(e).text); }); };
  return (
    <div className="rate">
      <StarKeys label={T.diary.yourStars} grade={mine.grade ?? book.grade ?? 0} onGrade={(grade) => set({ grade })} />
      <Like on={mine.liked ?? !!book.liked} onLike={(liked) => set({ liked })} />
    </div>
  );
}

/** The button that opens the review window (ReviewDialog.tsx). */
export const ReviewKey = ({ onClick, children = T.diary.log }: { onClick: () => void; children?: ReactNode }) => <button className="btn btn-sm" onClick={onClick}><Icon n="pen" c="icon-sm" /> {children}</button>;
