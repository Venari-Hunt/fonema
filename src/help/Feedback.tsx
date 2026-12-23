import { useEffect, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { api } from '../shared/api';
import { Icon } from '../shared/ui';
import { DISCORD, issueLink, LOG_LINES, messageText, REPO, type Report } from './domain/message';

const HINT = 'Nothing is sent by itself. The log has no book titles or Windows user name. What you post on GitHub is public.';
const EMPTY = 'The log is empty so far, so the message goes without it.';
const NO_LOG = 'Couldn’t read the log, so the message goes without it. Open logs shows the folder.';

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
  const standing = log === 'failed' ? { text: NO_LOG, bad: true } : log?.length === 0 ? { text: EMPTY } : { text: HINT };
  const note = said ?? standing;

  const type = (t: string) => { draft = t; setWords(t); setSaid(null); };
  /** The message as it is now (the log may have grown since the page opened), or null when nothing was written. */
  const ready = async () => {
    if (!words.trim()) {
      setSaid({ text: 'Write a line first, so we know what to look at.', bad: true });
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
      setSaid({ text: `Copied. Paste it in a Discord message to ${DISCORD}, or anywhere else.` });
    } catch { setSaid({ text: 'Couldn’t copy it. Open “See the whole message”, select the text and press Ctrl C.', bad: true }); }
  };
  const github = async () => {
    const r = await ready();
    if (!r) return;
    const to = issueLink(r);
    try {
      if (to.paste) await navigator.clipboard.writeText(messageText(r));
      await api.openLink(to.url);
      setSaid({
        text: to.paste ? 'Your browser opens a new GitHub issue. The message is too long to fill in, so it is copied: paste it there, then press Submit.'
          : to.lines < r.log.length ? `Your browser opens a new GitHub issue with your words and the newest ${to.lines} log lines, all a link can hold. You press Submit there.`
            : 'Your browser opens a new GitHub issue with the message filled in. You press Submit there.',
      });
    } catch { setSaid({ text: `Couldn’t open your browser. Copy the message and paste it at ${REPO.replace('https://', '')}/issues`, bad: true }); }
  };
  const openLogs = () => api.openLogsFolder().catch((e) => setSaid({ text: String(e), bad: true }));

  return (
    <div className="hp-tell">
      <label className="hp-q" htmlFor="fb">What went wrong, or what would make Fonema better?</label>
      <textarea className="input" id="fb" ref={box} value={words} aria-describedby="fb-note" placeholder="What you did, what happened, what you expected" onChange={(e) => type(e.target.value)} />
      <details className="hp-msg">
        <summary className="hp-sum"><span>See the whole message</span><Icon n="chevron-down" c="icon-sm" /></summary>
        <pre tabIndex={0} aria-label="The whole message">{messageText(report(lines))}</pre>
      </details>
      <div className="hp-acts">
        <label className="check"><input type="checkbox" checked={add} disabled={!lines.length} onChange={(e) => { setWithLog(e.target.checked); setSaid(null); }} /> Add the last {LOG_LINES} log lines</label>
        <button className="btn btn-ghost btn-sm" onClick={openLogs}><Icon n="folder" c="icon-sm" /> Open logs</button>
        <button className="btn btn-sm" onClick={copy}><Icon n="copy" c="icon-sm" /> Copy message</button>
        <button className="btn btn-sm" onClick={github}><Icon n="external-link" c="icon-sm" /> Open on GitHub</button>
      </div>
      <p className="hp-note">No GitHub account? Copy the message and send it to <b>{DISCORD}</b> on Discord.</p>
      <p className={`hp-note${note.bad ? ' bad' : ''}`} id="fb-note" role="status">{note.text}</p>
    </div>
  );
}
