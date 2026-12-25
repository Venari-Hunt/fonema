import { useEffect, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { api } from '../shared/api';
import { plain } from '../shared/errors';
import { Icon } from '../shared/ui';
import { DISCORD, issueLink, LOG_LINES, messageText, REPO, type Report } from './domain/message';
import { isPhone } from '../shared/phone';
import { T } from '../text';

// what was typed stays while Fonema is open: someone may leave Help to look at the thing they are describing
let draft = '';

/** Help › Tell us: makes a message to copy or to open as a GitHub issue. Fonema itself never sends it. */
export function Feedback() {
  const [words, setWords] = useState(draft);
  const [log, setLog] = useState<string[] | 'failed' | null>(null);
  const [withLog, setWithLog] = useState(true);
  const [pc, setPc] = useState({ version: '', windows: '', gpu: '' });
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const readLog = () => api.recentLog(LOG_LINES).then((l) => { setLog(l); return l; }, () => { setLog('failed'); return []; });
  useEffect(() => {
    readLog();
    const put = (k: keyof typeof pc) => (v: string) => setPc((cur) => ({ ...cur, [k]: v }));
    getVersion().then(put('version'), () => {});
    api.windowsVersion().then(put('windows'), () => {});
    api.gpu().then(put('gpu'), () => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const lines = Array.isArray(log) ? log : [];
  const add = withLog && lines.length > 0;
  const report = (l: string[]): Report => ({ words, ...pc, log: add ? l : [] });
  const standing = log === 'failed' ? { text: T.help.noLog, bad: true } : log?.length === 0 ? { text: T.help.emptyLog } : { text: T.help.hint };
  const note = said ?? standing;

  const type = (t: string) => { draft = t; setWords(t); setSaid(null); };
  /** The message as it is now (the log may have grown since the page opened), or null when nothing was written. */
  const ready = async () => {
    if (!words.trim()) {
      setSaid({ text: T.help.write, bad: true });
      box.current?.focus();
      return null;
    }
    return report(add ? await readLog() : []);
  };
  const copy = async () => {
    const r = await ready();
    if (!r) return;
    try {
      await navigator.clipboard.writeText(messageText(r));
      setSaid({ text: T.help.copied(DISCORD) });
    } catch { setSaid({ text: T.help.noCopy, bad: true }); }
  };
  const github = async () => {
    const r = await ready();
    if (!r) return;
    const to = issueLink(r);
    try {
      if (to.paste) await navigator.clipboard.writeText(messageText(r));
      await api.openLink(to.url);
      setSaid({
        text: to.paste ? T.help.ghPaste
          : to.lines < r.log.length ? T.help.ghCut(to.lines)
            : T.help.ghAll,
      });
    } catch { setSaid({ text: T.help.noBrowser(`${REPO.replace('https://', '')}/issues`), bad: true }); }
  };
  const openLogs = () => api.openLogsFolder().catch((e) => setSaid({ text: plain(e).text, bad: true }));

  return (
    <div className="hp-tell">
      <label className="hp-q" htmlFor="fb">{T.help.question}</label>
      <textarea className="input" id="fb" ref={box} value={words} aria-describedby="fb-note" placeholder={T.help.placeholder} onChange={(e) => type(e.target.value)} />
      <details className="hp-msg">
        <summary className="hp-sum"><span>{T.help.whole}</span><Icon n="chevron-down" c="icon-sm" /></summary>
        <pre tabIndex={0} aria-label={T.help.wholeName}>{messageText(report(lines))}</pre>
      </details>
      <div className="hp-acts">
        <label className="check"><input type="checkbox" checked={add} disabled={!lines.length} onChange={(e) => { setWithLog(e.target.checked); setSaid(null); }} /> {T.help.addLog(LOG_LINES)}</label>
        {!isPhone && <button className="btn btn-ghost btn-sm" onClick={openLogs}><Icon n="folder" c="icon-sm" /> {T.help.openLogs}</button>}
        <button className="btn btn-sm" onClick={copy}><Icon n="copy" c="icon-sm" /> {T.help.copy}</button>
        <button className="btn btn-sm" onClick={github}><Icon n="external-link" c="icon-sm" /> {T.help.github}</button>
      </div>
      <p className="hp-note">{T.help.noAccount[0]}<b>{DISCORD}</b>{T.help.noAccount[1]}</p>
      <p className={`hp-note${note.bad ? ' bad' : ''}`} id="fb-note" role="status">{note.text}</p>
    </div>
  );
}
