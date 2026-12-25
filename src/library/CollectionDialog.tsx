import { useEffect, useRef, useState } from 'react';
import { api, type Book } from '../shared/api';
import { plain } from '../shared/errors';
import { T } from '../text';
import { collect, nameFor } from './domain/collections';

/** Puts a book in a collection, one of those there are or a new one; or, with `rename`, gives a collection another name. */
export function CollectionDialog(p: { books: Book[]; book?: Book; rename?: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const names = p.rename ? [] : collect(p.books).collections.map((c) => c.name);
  const [picked, setPicked] = useState(p.book?.collection || names[0] || ''), [typed, setTyped] = useState(p.rename ?? '');
  const [err, setErr] = useState('');
  const fresh = !names.length || picked === '';
  useEffect(() => { const d = ref.current; d?.showModal(); d?.querySelector<HTMLInputElement>('input:checked, input.input')?.focus(); if (p.rename) d?.querySelector<HTMLInputElement>('input.input')?.select(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const name = fresh ? nameFor(typed, p.books, p.rename) : picked;
  const save = async () => {
    if (!name) return;
    const changed = p.rename ? p.books.filter((b) => b.collection === p.rename) : p.book ? [p.book] : [];
    try { for (const b of changed) if (b.collection !== name) await api.updateBook(b.id, { collection: name }); ref.current?.close(); } catch (e) { setErr(plain(e).text); }
  };
  const c = T.collections;
  return (
    <dialog ref={ref} className="dialog col-dlg" aria-labelledby="col-h" onClose={p.onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="dialog-head"><h2 id="col-h">{p.rename ? c.rename : c.put.replace('…', '')}</h2></div>
        <div className="dialog-body">
          {p.book && <p className="muted">{p.book.title}</p>}
          {names.length > 0 && (
            <div className="col-names thin-scroll" role="radiogroup" aria-label={c.h}>
              {names.map((n) => <label key={n} className="check"><input type="radio" name="col" checked={picked === n} onChange={() => setPicked(n)} /> <span>{n}</span></label>)}
              <label className="check"><input type="radio" name="col" checked={picked === ''} onChange={() => { setPicked(''); requestAnimationFrame(() => ref.current?.querySelector<HTMLInputElement>('input.input')?.focus()); }} /> <span>{c.fresh}</span></label>
            </div>
          )}
          {fresh && <input className="input" value={typed} maxLength={60} placeholder={c.example} aria-label={c.name} onChange={(e) => setTyped(e.target.value)} />}
          {err && <p className="set-err" role="alert">{err}</p>}
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={() => ref.current?.close()}>{T.common.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={!name}>{T.common.save}</button>
        </div>
      </form>
    </dialog>
  );
}
