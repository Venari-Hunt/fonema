import { useState } from 'react';
import { plain } from '../shared/errors';
import { phone } from '../shared/phone';
import { Icon } from '../shared/ui';
import { T } from '../text';

/** The phone's first screen: Android keeps a folder shared between apps shut until its own switch is on. */
export function PhoneFiles() {
  const [err, setErr] = useState('');
  return (
    <main className="app stark s-lib-app ph-start">
      <span className="s-logo" aria-hidden="true"><i></i>FONEMA</span>
      <div className="empty-lib">
        <h2>{T.phone.files}</h2>
        <p className="muted">{T.phone.filesSub}</p>
        <p className="muted">{T.phone.filesHow}</p>
        <button className="btn btn-primary" onClick={() => phone.askFiles().catch((e) => setErr(plain(e).text))}><Icon n="folder" c="icon-sm" /> {T.phone.allow}</button>
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
    </main>
  );
}
