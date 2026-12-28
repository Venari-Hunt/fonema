import { useEffect, useRef, useState } from 'react';
import { api, type Book, type DiaryEntry } from '../shared/api';
import { Cover } from '../shared/cover';
import { plain } from '../shared/errors';
import { Icon, Segmented } from '../shared/ui';
import { T } from '../text';
import { half } from './domain/dates';
import { bareEnd, dayOf, momentOf, placeOf } from './domain/diary';
import { Like, StarKeys } from './Stars';

// words typed in a window that Esc or the phone's Back closed: they are there when it opens again
const drafts = new Map<string, string>();

/** Letterboxd's "I watched…" for a book: finished on a day, or still reading; everything in it is optional.
 *  `entry`: a line to change; without it, a new one, or the one its end got by itself. `at`: where the reader is now (seconds). */
export function ReviewDialog({ book, dir, entry, at, onClose }: { book: Book; dir: string; entry?: DiaryEntry; at?: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  // as it was when the window opened: the place goes on moving behind it
  const [x] = useState(() => entry ?? bareEnd(book));
  const [today] = useState(() => dayOf(Date.now() / 1000));
  const [place] = useState(() => x?.at || placeOf(book, at ?? book.position));
  const [done, setDone] = useState(x ? x.done : !!book.finished);
  const [day, setDay] = useState(x ? dayOf(x.on) : today);
  const [again, setAgain] = useState(x ? x.again : !!book.diary?.some((e) => e.done));
  const draft = `${book.id} ${entry?.id ?? 'new'}`;
  const [text, setText] = useState(drafts.get(draft) ?? x?.text ?? '');
  const type = (t: string) => { drafts.set(draft, t); setText(t); };
  const [grade, setGrade] = useState((x ? x.grade : book.grade) ?? 0);
  const [liked, setLiked] = useState(!!book.liked);
  const [over, setOver] = useState<number | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { const d = ref.current; d?.showModal(); const t = d?.querySelector('textarea'); t?.focus(); t?.setSelectionRange(t.value.length, t.value.length); }, []);
  const c = T.diary;
  /** something was said on this line before: it can be taken back */
  const said = entry && (entry.text || entry.grade) ? entry : undefined;
  const close = () => { drafts.delete(draft); ref.current?.close(); };
  const send = (patch: Parameters<typeof api.updateBook>[1]) => { if (busy) return; setBusy(true); api.updateBook(book.id, patch).then(close, (e) => { setErr(plain(e).text); setBusy(false); }); };
  const save = () => send({ liked, entry: { id: x?.id ?? 0, on: done ? momentOf(day, today, x?.on) : x?.on ?? 0, done, at: done ? 0 : place, again: done && again, grade, text: text.trim() } });
  const shown = over ?? grade;
  return (
    <dialog ref={ref} className="dialog rev-dlg" aria-modal="true" aria-labelledby="rev-h" onClose={onClose} onContextMenu={(e) => e.stopPropagation()}
      // the reader's own keys (Space plays, B is Read from bed) wait behind it
      onKeyDown={(e) => { if (e.key !== 'F11') e.stopPropagation(); }}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="dialog-head"><h2 id="rev-h">{said ? c.editH : c.h}</h2></div>
        <div className="dialog-body rev-body">
          <Cover b={book} dir={dir} className="det-cover" />
          <div className="rev-main">
            <b>{book.title}</b>
            <Segmented block label={c.howFar} value={done ? 'done' : 'reading'} onChange={(v) => setDone(v === 'done')} options={[['reading', c.reading], ['done', T.order.done]]} />
            <div className="rev-when">
              {done ? <>
                <label>{c.on} <input className="input" type="date" required value={day} max={today} onChange={(e) => setDay(e.target.value)} /></label>
                <label className="check"><input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} /> <span>{c.before}</span></label>
              </> : <span className="muted">{c.goesAt(place)}</span>}
            </div>
            <textarea className="input thin-scroll" placeholder={c.add} aria-label={c.review} value={text} onChange={(e) => type(e.target.value)} />
            <div className="rate">
              <StarKeys label={c.yourStars} grade={grade} onGrade={setGrade} onOver={setOver} />
              <output>{shown ? half(shown, true) : ''}</output><span className="grow"></span>
              <Like on={liked} onLike={setLiked} />
            </div>
            {err && <p className="set-err" role="alert">{err}</p>}
          </div>
        </div>
        <div className="dialog-foot">
          <span className="foot-say">{said ? <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => send({ dropEntry: said.id })}><Icon n="trash-2" c="icon-sm" /> {T.common.remove}</button> : c.onlyHere}</span>
          <button type="button" className="btn" onClick={close}>{T.common.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{T.common.save}</button>
        </div>
      </form>
    </dialog>
  );
}
