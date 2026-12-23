import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { api } from '../shared/api';
import { plain } from '../shared/errors';
import { Icon } from '../shared/ui';
import { MODELS, PARTS, type Credit } from './domain/credits';
import { REPO } from './domain/message';

const built = new Date(`${__BUILT__}T12:00`).toLocaleDateString('en-US', { dateStyle: 'medium' });

/** Help › About: version, license, and who made what Fonema is built on. */
export function About() {
  const [version, setVersion] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { getVersion().then(setVersion, () => {}); }, []);
  const go = (url: string) => api.openLink(url).then(() => setErr(''), (e) => setErr(plain(e).text));

  const table = (caption: string, head: [string, string, string], rows: Credit[]) => (
    <table className="hp-cred">
      <caption className="hp-sr">{caption}</caption>
      <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((c) => <tr key={c.name}><th scope="row"><Out url={c.url} go={go}>{c.name}</Out></th><td>{c.use}</td><td>{c.license}</td></tr>)}</tbody>
    </table>
  );
  return (
    <>
      <div className="hp-about">
        <div className="s-read"><span className="s-k">Version</span><span className="s-k">Built</span><span className="s-k">License</span><span></span><b>{version}</b><b>{built}</b><b>FSL 1.1</b><span></span></div>
        <p>Made by Venari. Free to read, use, change and share, except to make a competing product. Each version turns Apache 2.0 two years after it comes out.</p>
        <div className="hp-acts">
          <button className="btn btn-sm" onClick={() => go(REPO)}><Icon n="external-link" c="icon-sm" /> Source on GitHub</button>
          <button className="btn btn-sm" onClick={() => go(`${REPO}/blob/master/LICENSE.md`)}><Icon n="file-text" c="icon-sm" /> License</button>
        </div>
        {err && <p className="hp-note bad" role="alert">{err}</p>}
      </div>
      {table('The models that hear the words and the voices', ['Model', 'What it does here', 'Credit and license'], MODELS)}
      <details className="hp-all">
        <summary className="hp-sum"><span>Everything else Fonema is built on</span><Icon n="chevron-down" c="icon-sm" /></summary>
        {table('Libraries and tools', ['Part', 'What it does here', 'License'], PARTS)}
      </details>
    </>
  );
}

/** A link that opens in the browser. Left to itself it would load the site inside Fonema's own window. */
function Out(p: { url: string; go: (url: string) => void; children: ReactNode }) {
  const open = (e: MouseEvent) => { e.preventDefault(); if (e.button < 2) p.go(p.url); };
  return <a className="hp-link" href={p.url} title={p.url} onClick={open} onAuxClick={open}>{p.children}</a>;
}
