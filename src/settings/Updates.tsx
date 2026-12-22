import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { Row, Toggle } from '../shared/ui';
import { checkForUpdate, installUpdate, setAuto, useUpdates } from '../shared/updates';

const time = (ms: number) => ms ? new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '';

/** Settings › Updates. */
export function Updates(p: { auto: boolean; onAuto: (on: boolean) => void }) {
  const u = useUpdates();
  const [version, setVersion] = useState('');
  useEffect(() => { getVersion().then(setVersion); }, []);

  const checked = u.checkedAt ? `Checked ${time(u.checkedAt)}` : '';
  const status: Record<string, [string, string]> = {
    idle: [u.note || 'Not checked yet', checked],
    checking: ['Looking for a new version…', ''],
    downloading: [`Downloading ${u.version}…`, ''],
    ready: [`Version ${u.version} is ready`, 'Takes a few seconds; Fonema opens again right where you are'],
    installing: [u.note || 'Installing…', 'Fonema closes and opens again right where you are'],
    failed: ['The update didn’t install', `Nothing changed; your place is kept. ${u.note}`],
  };
  const [title, sub] = status[u.phase];
  const busy = u.phase === 'checking' || u.phase === 'downloading' || u.phase === 'installing';

  return (
    <>
      <h3 className="sec-h">Updates</h3>
      <div className="list">
        <Row title="Version" sub={<span className="path">{version}</span>} />
        <Row title="Update by itself" sub="Looks every hour. A new version installs by itself only outside the reader with nothing playing, after 10 s you can stop with Later, and Fonema opens again right where you were">
          <Toggle label="Update by itself" on={p.auto} onChange={(on) => { setAuto(on); p.onAuto(on); }} />
        </Row>
        <Row title={title} sub={sub}>
          {u.phase === 'ready'
            ? <button className="btn btn-sm btn-primary" onClick={installUpdate}>Update now</button>
            : <button className="btn btn-sm" disabled={busy} onClick={() => checkForUpdate()}>{u.phase === 'failed' ? 'Try again' : 'Check now'}</button>}
        </Row>
      </div>
    </>
  );
}
