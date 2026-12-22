import { useEffect, useState } from 'react';
import { api, type UpdateInfo } from '../shared/api';
import { Row, Toggle } from '../shared/ui';

const time = (iso: string) => iso ? new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '';

/** Settings › Updates: what scripts/update.ps1 is doing, read from its state file every 2 s. */
export function Updates(p: { auto: boolean; onAuto: (on: boolean) => void }) {
  const [info, setInfo] = useState<UpdateInfo>();
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => api.updateInfo().then(setInfo).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);
  if (!info) return null;

  const st = info.state;
  const phase = st?.phase ?? 'idle';
  const run = (f: () => Promise<void>) => { setErr(''); f().catch((e) => setErr(String(e))); };
  const checked = st?.checkedAt ? `Checked ${time(st.checkedAt)}` : '';
  const status: Record<string, [string, string]> = {
    idle: [st?.note || 'Not checked yet', checked],
    checking: ['Looking for a new version…', ''],
    waiting: [st?.note || 'Waiting', 'Builds once the PC is free'],
    building: ['Building the new version…', 'A few minutes, on low priority; keep reading'],
    ready: [`Version ${st?.version} is ready`, 'Installs when Fonema closes, or now with Restart'],
    installing: ['Installing…', ''],
    failed: [st?.note || 'The update failed', checked],
  };
  const [title, sub] = status[phase] ?? status.idle;
  const busy = phase === 'checking' || phase === 'building' || phase === 'installing';

  return (
    <>
      <h3 className="sec-h">Updates</h3>
      <div className="list">
        <Row title="Version" sub={<span className="path">{info.version}{info.commit ? ` · ${info.commit}` : ' · built by hand'}</span>} />
        <Row title="Update by itself" sub="Every hour Fonema looks for a new version, builds it, and installs it while the app is closed. Your settings and books stay">
          <Toggle label="Update by itself" on={p.auto} onChange={p.onAuto} />
        </Row>
        <Row title={title} sub={err || sub}>
          {phase === 'ready'
            ? <button className="btn btn-sm btn-primary" onClick={() => run(api.installUpdate)}>Restart to update</button>
            : <button className="btn btn-sm" disabled={busy} onClick={() => run(api.checkUpdate)}>{phase === 'failed' ? 'Try again' : 'Check now'}</button>}
        </Row>
      </div>
    </>
  );
}
