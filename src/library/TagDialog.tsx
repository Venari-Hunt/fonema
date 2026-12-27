import { useEffect, useRef, useState } from 'react';
import { api, type Book } from '../shared/api';
import { plain } from '../shared/errors';
import { T } from '../text';
import { same, tagsOf, withTyped } from './domain/order';

/** A book's tags: those in use anywhere to tick, and new ones, with a comma between them. */
export function TagDialog({ books, book, onClose }: { books: Book[]; book: Book; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [all] = useState(() => tagsOf(books));
  const [on, setOn] = useState(() => all.filter((t) => book.tags?.some((x) => same(x, t))));
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { const d = ref.current; d?.showModal(); d?.querySelector<HTMLInputElement>('input.input')?.focus(); }, []);
  const save = () => { api.updateBook(book.id, { tags: withTyped(on, typed, all) }).then(() => ref.current?.close(), (e) => setErr(plain(e).text)); };
  const o = T.order;
  return (
    <dialog ref={ref} className="dialog tag-dlg" aria-labelledby="tag-h" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="dialog-head"><h2 id="tag-h">{o.tags}</h2></div>
        <div className="dialog-body">
          <p className="muted">{book.title}</p>
          {all.length > 0 && <div className="tag-list thin-scroll" role="group" aria-label={o.tags}>
            {all.map((t) => <label key={t} className="check"><input type="checkbox" checked={on.includes(t)} onChange={() => setOn(on.includes(t) ? on.filter((x) => x !== t) : [...on, t])} /> <span>{t}</span></label>)}
          </div>}
          <input className="input" value={typed} maxLength={200} placeholder={o.fresh} aria-label={o.fresh} onChange={(e) => setTyped(e.target.value)} />
          {err && <p className="set-err" role="alert">{err}</p>}
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={() => ref.current?.close()}>{T.common.cancel}</button>
          <button type="submit" className="btn btn-primary">{T.common.save}</button>
        </div>
      </form>
    </dialog>
  );
}
