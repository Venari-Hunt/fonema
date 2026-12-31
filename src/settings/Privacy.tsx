import { useEffect, useRef, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { api, type DataInfo, type Settings } from '../shared/api';
import { size } from '../shared/format';
import { flushLook, getLook, patchLook, LOOK_DEFAULTS } from '../shared/look';
import { getLabels, joinLabels, setLabels } from '../shared/labels';
import { setAuto } from '../shared/updates';
import { plain } from '../shared/errors';
import { Icon, Row } from '../shared/ui';
import { exportText, readTransfer, transferOf, type Transfer } from './domain/transfer';
import { T } from '../text';

const FILTER = () => [{ name: T.set.data.file, extensions: ['json'] }];
const why = (e: unknown) => plain(e).text;

/** Settings › Privacy: what is kept and what goes online, settings to and from a file, and deleting all of it. */
export function Privacy(p: { settings: Settings; set: (patch: Partial<Settings>) => void; onDeleted: (s: Settings) => void }) {
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [before, setBefore] = useState<Transfer | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => { api.dataInfo().then(setInfo, () => {}); }, [p.settings.booksDir]);

  const put = (t: Transfer) => { patchLook(t.look); p.set(t.set); if (t.labels) setLabels(t.labels); };
  const say = (ok: string, bad = '') => { setNote(ok); setErr(bad); };
  const exportFile = async () => {
    try {
      const f = await save({ defaultPath: 'fonema-settings.json', filters: FILTER() });
      if (!f) return;
      await api.saveText(f, exportText(p.settings, getLook(), getLabels(), new Date()));
      setBefore(null);
      say(T.set.data.saved(f));
    } catch (e) { say('', why(e)); }
  };
  const importFile = async () => {
    try {
      const f = await open({ multiple: false, filters: FILTER() });
      if (typeof f !== 'string') return;
      const t = readTransfer(await api.importSettings(f));
      setBefore(transferOf(p.settings, getLook(), getLabels()));
      put({ ...t, labels: t.labels && joinLabels(getLabels(), t.labels) });
      say(T.set.data.imported);
    } catch (e) { say('', why(e)); }
  };
  const undo = () => { put(before!); setBefore(null); say(T.set.data.undone); };

  return (
    <>
      <h3 className="sec-h">{T.set.data.h}</h3>
      <div className="list">
        <div className="set-prose">
          <p><b>{T.set.data.here[0]}</b>{T.set.data.here[1]}<span className="path">{info?.booksDir ?? p.settings.booksDir}</span>{T.set.data.here[2]}<span className="path">{info?.settingsDir ?? '…'}</span>{T.set.data.here[3]}<span className="path">{info?.engineDir ?? '…'}</span>{T.set.data.here[4]}</p>
          <p><b>{T.set.data.online[0]}</b>{T.set.data.online[1]}</p>
        </div>
        <Row title={T.set.data.settings[0]} sub={<span role="status">{note || T.set.data.settings[1]}</span>}>
          {before && <button className="btn btn-ghost btn-sm" onClick={undo}><Icon n="undo-2" c="icon-sm" /> {T.set.data.undoImport}</button>}
          <button className="btn btn-sm" onClick={importFile}><Icon n="upload" c="icon-sm" /> {T.set.data.import}</button>
          <button className="btn btn-sm" onClick={exportFile}><Icon n="download" c="icon-sm" /> {T.set.data.export}</button>
        </Row>
        <Row title={T.set.data.all} sub={info?.books ? T.set.data.allSize(T.set.data.books(info.books), size(info.bookBytes)) : T.set.data.allSub}>
          <button className="btn btn-danger btn-sm" onClick={() => setAsking(true)}><Icon n="trash-2" c="icon-sm" /> {T.set.data.delete}</button>
        </Row>
      </div>
      {err && <p className="set-err" role="alert">{err}</p>}
      {asking && <DeleteDialog info={info} onClose={() => setAsking(false)} onDeleted={p.onDeleted} />}
    </>
  );
}

function DeleteDialog(p: { info: DataInfo | null; onClose: () => void; onDeleted: (s: Settings) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  const remove = async () => {
    setBusy(true);
    try {
      // a look change still waiting to be saved would come back after the delete
      await flushLook();
      const s = await api.deleteAllData();
      localStorage.clear(); // folded collections, by name
      patchLook(LOOK_DEFAULTS);
      setAuto(s.autoUpdate);
      p.onDeleted(s);
    } catch (e) {
      setErr(why(e));
      setBusy(false);
    }
  };
  const n = p.info?.books ?? 0;
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="del-all-h" onClose={p.onClose} onCancel={(e) => { if (busy) e.preventDefault(); }}
      onClick={(e) => { if (e.target === ref.current && !busy) ref.current.close(); }}>
      <div className="dialog-head"><h2 id="del-all-h">{T.set.data.q}</h2></div>
      <div className="dialog-body del-all">
        <p>{T.set.data.go}</p>
        <ul>
          <li><b>{n ? `${T.set.data.books(n)} (${size(p.info!.bookBytes)})` : T.set.data.everyBook}</b>{T.set.data.bookParts}</li>
          <li><b>{T.set.data.voices[0]}</b>{T.set.data.voices[1]}</li>
          <li><b>{T.set.data.your[0]}</b>{T.set.data.your[1]}</li>
          <li><b>{T.set.data.log[0]}</b>{T.set.data.log[1]}</li>
        </ul>
        <p>{T.set.data.restore}</p>
        <p className="muted">{T.set.data.stays}</p>
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
      <div className="dialog-foot">
        <button className="btn" autoFocus disabled={busy} onClick={() => ref.current?.close()}>{T.common.cancel}</button>
        <button className="btn btn-danger" disabled={busy} onClick={remove}><Icon n="trash-2" c="icon-sm" /> {busy ? T.set.data.deleting : T.set.data.all}</button>
      </div>
    </dialog>
  );
}
