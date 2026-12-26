import { useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { convertFileSrc } from '@tauri-apps/api/core';
import { api, type Book } from '../shared/api';
import { plain } from '../shared/errors';
import { Cover } from '../shared/cover';
import { Icon } from '../shared/ui';
import { T } from '../text';

/** A book's title, author and cover. What is changed here stays when a book text is matched later (src-tauri/src/details.rs). */
export function EditDialog({ book, dir, onClose }: { book: Book; dir: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(book.title), [author, setAuthor] = useState(book.author);
  /** undefined: as it is; '': the book's own again; else a picture picked now */
  const [picture, setPicture] = useState<string>();
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { const d = ref.current; d?.showModal(); d?.querySelector<HTMLInputElement>('input.input')?.select(); }, []);
  const c = T.details;
  const own = picture || (picture === undefined && book.edited?.includes('cover'));
  const pick = async () => {
    const f = await open({ multiple: false, filters: [{ name: c.pictures, extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
    if (typeof f === 'string') { setPicture(f); setErr(''); }
  };
  const save = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try { await api.editDetails(book.id, title, author, picture); ref.current?.close(); } catch (e) { setErr(plain(e).text); setBusy(false); }
  };
  return (
    <dialog ref={ref} className="dialog det-dlg" aria-labelledby="det-h" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="dialog-head"><h2 id="det-h">{c.h}</h2></div>
        <div className="dialog-body det-body">
          {picture ? <img className="det-cover" src={convertFileSrc(picture)} alt="" onError={() => setErr(c.badPicture)} />
            : <Cover b={{ ...book, title, author, cover: picture === '' ? '' : book.cover }} dir={dir} className="det-cover" />}
          <div className="det-fields">
            <div className="field"><label htmlFor="det-t">{c.title}</label><input id="det-t" className="input" value={title} maxLength={200} required onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="field"><label htmlFor="det-a">{c.author}</label><input id="det-a" className="input" value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} /></div>
            <div className="det-pick">
              <button type="button" className="btn btn-sm" onClick={pick}><Icon n="upload" c="icon-sm" /> {c.pick}</button>
              {own && <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setPicture(book.edited?.includes('cover') ? '' : undefined); setErr(''); }}><Icon n="undo-2" c="icon-sm" /> {c.back}</button>}
            </div>
            {picture === '' && <p className="muted det-say">{c.backSub}</p>}
            {err && <p className="set-err" role="alert">{err}</p>}
          </div>
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={() => ref.current?.close()}>{T.common.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={!title.trim() || busy}>{T.common.save}</button>
        </div>
      </form>
    </dialog>
  );
}
