import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { api } from '../shared/api';
import { plain } from '../shared/errors';
import { Icon } from '../shared/ui';
import { MODELS, PARTS, type Credit } from './domain/credits';
import { REPO } from './domain/message';
import { LANG, T } from '../text';

const built = () => new Date(`${__BUILT__}T12:00`).toLocaleDateString(LANG === 'pt' ? 'pt-BR' : 'en-US', { dateStyle: 'medium' });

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
      <tbody>{rows.map((c) => <tr key={c.name}><th scope="row"><Out url={c.url} go={go}>{c.name}</Out></th><td>{T.help.uses[c.use]}</td><td>{c.license}</td></tr>)}</tbody>
    </table>
  );
  return (
    <>
      <div className="hp-about">
        <div className="s-read"><span className="s-k">{T.help.version}</span><span className="s-k">{T.help.built}</span><span className="s-k">{T.help.license}</span><span></span><b>{version}</b><b>{built()}</b><b>FSL 1.1</b><span></span></div>
        <p>{T.help.made}</p>
        <div className="hp-acts">
          <button className="btn btn-sm" onClick={() => go(REPO)}><Icon n="external-link" c="icon-sm" /> {T.help.source}</button>
          <button className="btn btn-sm" onClick={() => go(`${REPO}/blob/master/LICENSE.md`)}><Icon n="file-text" c="icon-sm" /> {T.help.license}</button>
        </div>
        {err && <p className="hp-note bad" role="alert">{err}</p>}
      </div>
      {table(T.help.modelsCap, [T.help.model, T.help.does, T.help.credit], MODELS)}
      <details className="hp-all">
        <summary className="hp-sum"><span>{T.help.rest}</span><Icon n="chevron-down" c="icon-sm" /></summary>
        {table(T.help.tools, [T.help.part, T.help.does, T.help.license], PARTS)}
      </details>
    </>
  );
}

/** A link that opens in the browser. Left to itself it would load the site inside Fonema's own window. */
function Out(p: { url: string; go: (url: string) => void; children: ReactNode }) {
  const open = (e: MouseEvent) => { e.preventDefault(); if (e.button < 2) p.go(p.url); };
  return <a className="hp-link" href={p.url} title={p.url} onClick={open} onAuxClick={open}>{p.children}</a>;
}
