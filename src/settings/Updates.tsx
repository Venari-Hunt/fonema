import { useEffect, useState, type ReactNode } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { isPhone } from '../shared/phone';
import { Row, Toggle } from '../shared/ui';
import { checkForUpdate, installUpdate, useUpdates } from '../shared/updates';
import { LANG, T } from '../text';

const time = (ms: number) => ms ? new Date(ms).toLocaleString(LANG === 'pt' ? 'pt-BR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '';

/** Settings › Updates. */
export function Updates(p: { head: ReactNode; auto: boolean; onAuto: (on: boolean) => void }) {
  const u = useUpdates();
  const [version, setVersion] = useState('');
  useEffect(() => { getVersion().then(setVersion); }, []);

  const checked = u.checkedAt ? T.set.up.checked(time(u.checkedAt)) : '';
  const status: Record<string, [string, string]> = {
    idle: [u.note || T.set.up.notYet, checked],
    checking: [T.set.up.checking, ''],
    downloading: [T.set.up.downloading(u.version), ''],
    ready: [T.update.ready(u.version), !isPhone ? T.set.up.readySub : u.ask ? T.phone.update.ask : T.phone.update.seconds],
    installing: [u.note || T.update.installing, isPhone ? T.phone.update.opensAgain : T.set.up.installSub],
    failed: [T.update.failed, T.set.up.failedSub + u.note],
  };
  const [title, sub] = status[u.phase];
  const busy = u.phase === 'checking' || u.phase === 'downloading' || u.phase === 'installing';

  return (
    <>
      {p.head}
      <div className="list">
        <Row title={T.set.up.version} sub={<span className="path">{version}</span>} />
        <Row title={T.set.up.auto[0]} sub={isPhone ? T.phone.update.auto : T.set.up.auto[1]}>
          <Toggle label={T.set.up.auto[0]} on={p.auto} onChange={p.onAuto} />
        </Row>
        <Row title={title} sub={sub}>
          {u.phase === 'ready'
            ? <button className="btn btn-sm btn-primary" onClick={installUpdate}>{T.update.now}</button>
            : <button className="btn btn-sm" disabled={busy} onClick={() => checkForUpdate()}>{u.phase === 'failed' ? T.common.tryAgain : T.set.up.check}</button>}
        </Row>
      </div>
    </>
  );
}
