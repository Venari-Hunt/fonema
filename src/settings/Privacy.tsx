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

const FILTER = [{ name: 'Fonema settings', extensions: ['json'] }];
const why = (e: unknown) => plain(e).text;
const books = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`;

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
      const f = await save({ defaultPath: 'fonema-settings.json', filters: FILTER });
      if (!f) return;
      await api.saveText(f, exportText(p.settings, getLook(), getLabels(), new Date()));
      setBefore(null);
      say(`Saved to ${f}`);
    } catch (e) { say('', why(e)); }
  };
  const importFile = async () => {
    try {
      const f = await open({ multiple: false, filters: FILTER });
      if (typeof f !== 'string') return;
      const t = readTransfer(await api.importSettings(f));
      setBefore(transferOf(p.settings, getLook(), getLabels()));
      put({ ...t, labels: t.labels && joinLabels(getLabels(), t.labels) });
      say('Imported. Every setting in the file is on now');
    } catch (e) { say('', why(e)); }
  };
  const undo = () => { put(before!); setBefore(null); say('Your settings are back as they were'); };

  return (
    <>
      <h3 className="sec-h">Privacy and your data</h3>
      <div className="list">
        <div className="set-prose">
          <p><b>On this PC.</b> Your books, their words, voices, marks, notes and places are in <span className="path">{info?.booksDir ?? p.settings.booksDir}</span>. Your settings are in <span className="path">{info?.settingsDir ?? '…'}</span>. The transcription engine and voice models Fonema downloaded are in <span className="path">{info?.engineDir ?? '…'}</span>, with a small log of what Fonema did, for bug reports (no book titles or links in it). Transcribing happens here, on your graphics card.</p>
          <p><b>Online.</b> Fonema has no account and no tracking, and never uploads your books. It goes online only to download: the links you add (audio files and podcasts directly, other links through yt-dlp), new versions of Fonema (GitHub), and the parts it sets up (GitHub, gyan.dev, PyPI and Hugging Face). When you look for a podcast by its name, or paste an Apple Podcasts link, that name or link’s number goes to Apple’s podcast list, and nothing else does. With YouTube login on, yt-dlp reads your browser’s login on this PC and uses it only with the site that asks for it. Help › Tell us sends nothing: you copy the message, or open it on GitHub in your browser.</p>
        </div>
        <Row title="Settings file" sub={<span role="status">{note || 'Your look, choices and labels for marks, for a backup or another PC. Folders and the YouTube login stay out'}</span>}>
          {before && <button className="btn btn-ghost btn-sm" onClick={undo}><Icon n="undo-2" c="icon-sm" /> Undo import</button>}
          <button className="btn btn-sm" onClick={importFile}><Icon n="upload" c="icon-sm" /> Import…</button>
          <button className="btn btn-sm" onClick={exportFile}><Icon n="download" c="icon-sm" /> Export…</button>
        </Row>
        <Row title="Delete all my data" sub={info?.books ? `${books(info.books)} (${size(info.bookBytes)}) and every setting, to the Recycle Bin` : 'Every book and setting, to the Recycle Bin'}>
          <button className="btn btn-danger btn-sm" onClick={() => setAsking(true)}><Icon n="trash-2" c="icon-sm" /> Delete…</button>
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
      <div className="dialog-head"><h2 id="del-all-h">Delete all your data?</h2></div>
      <div className="dialog-body del-all">
        <p>These go to the Recycle Bin:</p>
        <ul>
          <li><b>{n ? `${books(n)} (${size(p.info!.bookBytes)})` : 'Every book'}</b>: audio, book text, transcript, voice names, sync fixes, bookmarks, highlights, notes and your place</li>
          <li><b>Your settings</b>: look, reading, sleep timer and YouTube login choice go back to the defaults</li>
          <li><b>The log</b> for bug reports</li>
        </ul>
        <p>You can restore books from the bin. If they don’t fit in it, or are on a USB or network drive, Windows deletes them for good.</p>
        <p className="muted">The transcription engine, the voice models and your folder choices stay: nothing in them is about you.</p>
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
      <div className="dialog-foot">
        <button className="btn" autoFocus disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>
        <button className="btn btn-danger" disabled={busy} onClick={remove}><Icon n="trash-2" c="icon-sm" /> {busy ? 'Deleting…' : 'Delete all my data'}</button>
      </div>
    </dialog>
  );
}
