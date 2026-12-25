import { useState } from 'react';
import { api, type Book } from './api';
import { plain } from './errors';
import { Icon } from './ui';
import { T } from '../text';

/** Puts a failed book back in the queue; it goes on from the last finished piece. */
export const retryBook = (id: string) => api.updateBook(id, { retry: true });

export function Retry({ id }: { id: string }) {
  const [err, setErr] = useState('');
  return (
    <>
      <button className="btn btn-sm retry" onClick={() => { setErr(''); retryBook(id).catch((e) => setErr(plain(e).text)); }}><Icon n="refresh-cw" c="icon-sm" /> {T.common.tryAgain}</button>
      {err && <span className="retry-err" role="alert">{err}</span>}
    </>
  );
}

/** Why a book stopped and Try again, on the library's big book or under its row in the list. */
export function FailNote({ b, row }: { b: Book; row?: boolean }) {
  const why = plain(b.error);
  return (
    <div className={`fail-note${row ? ' row' : ''}`} role="status" title={why.detail || undefined}>
      {!row && <Icon n="triangle-alert" />}
      <span className="grow">{!row && <b>{b.audio ? T.fail.stopped : T.fail.noAudio}</b>}<small>{why.text}</small></span>
      <Retry id={b.id} />
    </div>
  );
}
