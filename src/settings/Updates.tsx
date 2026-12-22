import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { Row, Toggle } from '../shared/ui';
import { checkForUpdate, installUpdate, useUpdates } from '../shared/updates';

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
    ready: [`Version ${u.version} is ready`, 'Installs at the next start, or now with Restart'],
    installing: ['Installing…', 'Fonema closes and opens again'],
    failed: ['The update failed', u.note],
  };
  const [title, sub] = status[u.phase];
  const busy = u.phase === 'checking' || u.phase === 'downloading' || u.phase === 'installing';

  return (
    <>
      <h3 className="sec-h">Updates</h3>
      <div className="list">
        <Row title="Version" sub={<span className="path">{version}</span>} />
        <Row title="Update by itself" sub="New versions install when Fonema starts; one that comes out while it is open waits for Restart. Your settings and books stay">
          <Toggle label="Update by itself" on={p.auto} onChange={p.onAuto} />
        </Row>
        <Row title={title} sub={sub}>
          {u.phase === 'ready'
            ? <button className="btn btn-sm btn-primary" onClick={installUpdate}>Restart to update</button>
            : <button className="btn btn-sm" disabled={busy} onClick={() => checkForUpdate(false)}>{u.phase === 'failed' ? 'Try again' : 'Check now'}</button>}
        </Row>
      </div>
    </>
  );
}
