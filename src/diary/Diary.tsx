import { useMemo, useState } from 'react';
import type { Book } from '../shared/api';
import { Cover } from '../shared/cover';
import { Icon, Segmented } from '../shared/ui';
import { T } from '../text';
import { dayName, half, monthName } from './domain/dates';
import { bars, dayOf, linesOf, yearOf, type Line } from './domain/diary';
import { Stars } from './Stars';

const EditKey = ({ line, onEdit }: { line: Line; onEdit: (line: Line) => void }) => {
  const name = line.entry.text ? T.diary.yourReview : T.diary.edit;
  return <button className="btn btn-ghost btn-sm btn-icon" aria-label={`${name}: ${line.book.title}`} title={name} onClick={() => onEdit(line)}><Icon n={line.entry.text ? 'file-text' : 'pencil'} /></button>;
};

/** The days books were finished on and what was said about them (approved mock: proto/mock-review.src.html). */
export function Diary({ books, dir, onEdit }: { books: Book[]; dir: string; onEdit: (line: Line) => void }) {
  const [show, setShow] = useState<'days' | 'reviews'>('days');
  const all = useMemo(() => linesOf(books), [books]);
  const c = T.diary;
  const lines = show === 'days' ? all : all.filter((l) => l.entry.text);
  const n = bars(books), top = Math.max(...n) || 1;
  const year = dayOf(Date.now() / 1000).slice(0, 4), sum = yearOf(all, year);
  const day = (l: Line, i: number) => {
    const { book: b, entry: e } = l, on = dayOf(e.on), same = i > 0 && dayOf(lines[i - 1].entry.on).slice(0, 7) === on.slice(0, 7);
    return (
      <div key={`${b.id} ${e.id}`} className={`d-row${same ? ' same' : ''}`}>
        <span className="mon s-k">{!same && <>{monthName(e.on)} <br />{on.slice(0, 4)}</>}</span>
        <div className="d-in">
          <time className="d-day" dateTime={on}>{on.slice(8)}</time>
          <Cover b={b} dir={dir} />
          <span className="d-t"><b title={b.title}>{b.title}</b><small>{b.author || b.site}{!e.done && <>{(b.author || b.site) && ' · '}<span className="d-at">{c.at(e.at)}</span></>}</small></span>
          <span>{e.grade > 0 && <Stars grade={e.grade} />}</span>
          <span title={b.liked ? c.like : undefined}>{b.liked && <Icon n="heart" c="liked" />}</span>
          <span title={e.again ? c.beforeK : undefined}>{e.again && <Icon n="refresh-cw" />}</span>
          <EditKey line={l} onEdit={onEdit} />
        </div>
      </div>
    );
  };
  const review = (l: Line) => {
    const { book: b, entry: e } = l;
    return (
      <article key={`${b.id} ${e.id}`} className="d-rev">
        <Cover b={b} dir={dir} />
        <div>
          <h2>{b.title}<small>{b.author || b.site}</small></h2>
          <div className="what">{e.grade > 0 && <Stars grade={e.grade} />}{b.liked && <Icon n="heart" c="liked" />}<span>{e.done ? (e.again ? c.readAgain : T.order.done) : c.whileAt(e.at)} · {dayName(e.on)}</span></div>
          <p>{e.text}</p>
        </div>
        <button className="btn btn-ghost btn-sm btn-icon" aria-label={`${c.edit}: ${b.title}`} title={c.edit} onClick={() => onEdit(l)}><Icon n="pencil" /></button>
      </article>
    );
  };
  return (
    <div className="s-lib s-diary-wrap thin-scroll">
      <section className="s-diary">
        <div>
          <div className="d-head"><h1>{c.name}</h1><Segmented tabs="bare" label={c.shown} value={show} onChange={setShow} options={[['days', c.days], ['reviews', c.reviews]]} /></div>
          {lines.length ? lines.map(show === 'days' ? day : review) : <div className="d-none"><p>{show === 'days' ? c.noDays : c.noReviews}</p></div>}
        </div>
        <div className="d-side">
          <div>
            <span className="s-k">{c.yourStars}</span>
            <div className="d-bars" role="img" aria-label={c.barsAre(n.flatMap((x, i) => (x ? [c.bar(half(i + 1), i === 1, x)] : [])).join('; '))}>{n.map((x, i) => <span key={i} title={c.bar(half(i + 1), i === 1, x)}><i style={{ height: `${(x / top) * 100}%` }}></i></span>)}</div>
            <div className="d-ends" aria-hidden="true"><Stars grade={1} /><Stars grade={10} /></div>
          </div>
          <div><span className="s-k">{year}</span><dl><dt>{c.booksDone}</dt><dd>{sum.done}</dd><dt>{c.beforeK}</dt><dd>{sum.again}</dd><dt>{c.reviews}</dt><dd>{sum.reviews}</dd></dl></div>
        </div>
      </section>
    </div>
  );
}
