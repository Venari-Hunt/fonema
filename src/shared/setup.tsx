import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { api, type SetupStatus } from './api';
import { fromRust } from '../text/rust';
import { plain } from './errors';
import { Arc, Icon, Row } from './ui';
import { useYtdlp } from './ytdlp';
import { T } from '../text';

/** What Fonema gets by itself on a new PC (docs/setup.md, src-tauri/src/setup.rs). */
type Part = 'ytdlp' | 'ffmpeg' | 'engine' | 'models';
type Step = { part: Part; state: 'working' | 'done' | 'failed' | 'skipped'; note: string };

const PARTS: Part[] = ['ytdlp', 'ffmpeg', 'engine', 'models'];

let status: SetupStatus | null = null;
let pending: Promise<SetupStatus | null> | null = null;
let steps: Partial<Record<Part, Step>> = {};
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

/** Every part setup can get on this PC is here. Without an NVIDIA card the engine and models can't be. */
export const setupDone = (s: SetupStatus) => s.ytdlp && s.ffmpeg && (!s.gpu || (s.engine && s.models));

listen<Step>('setup', (e) => { steps = { ...steps, [e.payload.part]: e.payload }; tell(); });

export async function refreshSetup() {
  const s = await api.setupStatus();
  // a check taken before a run started must not say the run stopped
  status = pending ? { ...s, running: true } : s;
  tell();
  return status;
}

/** Gets every missing part; safe to call twice (the second call waits for the first). */
export async function runSetup() {
  if (pending) return pending;
  steps = {};
  status = status && { ...status, running: true };
  tell();
  pending = api.runSetup().catch(() => null);
  const done = await pending;
  pending = null;
  if (done) { status = done; tell(); return status; }
  return refreshSetup();
}

export function useSetup() {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    subs.add(f);
    if (!status) refreshSetup();
    return () => { subs.delete(f); };
  }, []);
  return { status, steps };
}

function stateOf(part: Part, s: SetupStatus, step?: Step): Step {
  if (step) return step.state === 'failed' ? { ...step, note: plain(step.note).text } : step;
  if (s[part]) return { part, state: 'done', note: '' };
  if (!s.gpu && (part === 'engine' || part === 'models')) return { part, state: 'skipped', note: T.setup.noCard };
  return { part, state: s.running ? 'working' : 'failed', note: s.running ? '' : T.setup.notYet };
}

/** Every part with its name and state now, for the intro's footer. */
export const setupParts = (s: SetupStatus, st: Partial<Record<Part, Step>>) => PARTS.map((part) => ({ title: T.setup.parts[part][0], ...stateOf(part, s, st[part]) }));

const LEAD = { working: <Arc sm />, done: <Icon n="circle-check" />, failed: <Icon n="circle-alert" />, skipped: <Icon n="minus" /> };

/** One row per part: its state, size and the reason when it failed. */
export function SetupList(p: { repair?: boolean; retry?: boolean }) {
  const { status: s, steps: st } = useSetup();
  const yt = useYtdlp();
  if (!s) return <Row title={T.setup.looking} lead={<Arc sm />} />;
  const missing = !setupDone(s);
  return (
    <>
      {PARTS.map((part) => {
        const [title, what] = T.setup.parts[part];
        const x = stateOf(part, s, st[part]);
        // yt-dlp must stay current: YouTube changes often and old copies stop working
        const update = p.repair && part === 'ytdlp' && s.ytdlp;
        return (
          <Row key={part} lead={<span className={`setup-lead is-${x.state}`}>{LEAD[x.state]}</span>} title={title}
            sub={update ? (yt.err || (yt.busy ? T.setup.ytBusy : T.setup.ytVersion(yt.tool?.version ?? ''))) : fromRust(x.note) || what}>
            {update && <button className="btn btn-sm" disabled={yt.busy} onClick={yt.get}><Icon n="refresh-cw" c="icon-sm" /> {T.setup.update}</button>}
            {p.retry && x.state === 'failed' && <button className="btn btn-sm" disabled={s.running} onClick={() => runSetup()}><Icon n="refresh-cw" c="icon-sm" /> {T.common.tryAgain}</button>}
          </Row>
        );
      })}
      {p.repair && (
        <Row title={s.running ? T.setup.running : missing ? T.setup.missing : T.setup.all} sub={s.running ? T.setup.runningSub : missing ? T.setup.missingSub : T.setup.allSub}>
          <button className={`btn btn-sm${missing ? ' btn-primary' : ''}`} disabled={s.running} onClick={() => runSetup()}><Icon n={missing ? 'download' : 'refresh-cw'} c="icon-sm" /> {missing ? T.setup.get : T.setup.repair}</button>
        </Row>
      )}
    </>
  );
}
