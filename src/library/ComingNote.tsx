import { useState } from 'react';
import { api, type Book } from '../shared/api';
import { plain } from '../shared/errors';
import { retryBook } from '../shared/FailNote';
import { Icon } from '../shared/ui';
import { T } from '../text';
import { unfit } from './domain/coming';

/** Why the audio added to a book without any is not in it, and what can be done; nothing while it is on its way. */
export function ComingNote({ b, row }: { b: Book; row?: boolean }) {
  const [err, setErr] = useState('');
  const apart = unfit(b);
  if (!apart && b.status !== 'failed') return null;
  const why = plain(apart ? b.textNote : b.error);
  const go = (f: () => Promise<unknown>) => () => { setErr(''); f().catch((e) => setErr(plain(e).text)); };
  return (
    <div className={`fail-note${row ? ' row' : ''}`} role="status" title={why.detail || undefined}>
      {!row && <Icon n="triangle-alert" />}
      <span className="grow">{!row && <b>{T.library.unfitK}</b>}<small>{why.text}</small></span>
      <span className="fail-go">
        {apart ? <button className="btn btn-sm" onClick={go(() => api.keepApart(b.id))}>{T.library.apart}</button>
          : <button className="btn btn-sm" onClick={go(() => retryBook(b.id))}><Icon n="refresh-cw" c="icon-sm" /> {T.common.tryAgain}</button>}
        <button className="btn btn-sm" onClick={go(() => api.removeBook(b.id))}>{T.library.audioDrop}</button>
      </span>
      {err && <span className="retry-err" role="alert">{err}</span>}
    </div>
  );
}
