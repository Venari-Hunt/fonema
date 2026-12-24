import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { api, type SetupStatus } from './api';
import { plain } from './errors';
import { Arc, Icon, Row } from './ui';
import { useYtdlp } from './ytdlp';

/** What Fonema gets by itself on a new PC (docs/setup.md, src-tauri/src/setup.rs). */
type Part = 'ytdlp' | 'ffmpeg' | 'engine' | 'models';
type Step = { part: Part; state: 'working' | 'done' | 'failed' | 'skipped'; note: string };

const PARTS: [Part, string, string][] = [
  ['ytdlp', 'yt-dlp', 'Gets the audio from YouTube and other links · about 62 MB with Deno, which it needs'],
  ['ffmpeg', 'FFmpeg', 'Reads and cuts the audio · about 100 MB'],
  ['engine', 'Transcription engine', 'Turns speech into timed words on the graphics card · about 2.1 GB'],
  ['models', 'Voice models', 'Words and speakers, downloaded once · about 4.8 GB'],
];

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
  if (!s.gpu && (part === 'engine' || part === 'models')) return { part, state: 'skipped', note: 'Transcribing needs an NVIDIA graphics card, and this PC has none' };
  return { part, state: s.running ? 'working' : 'failed', note: s.running ? '' : 'Not on this PC yet' };
}

/** Every part with its name and state now, for the intro's footer. */
export const setupParts = (s: SetupStatus, st: Partial<Record<Part, Step>>) => PARTS.map(([part, title]) => ({ title, ...stateOf(part, s, st[part]) }));

const LEAD = { working: <Arc sm />, done: <Icon n="circle-check" />, failed: <Icon n="circle-alert" />, skipped: <Icon n="minus" /> };

/** One row per part: its state, size and the reason when it failed. */
export function SetupList(p: { repair?: boolean; retry?: boolean }) {
  const { status: s, steps: st } = useSetup();
  const yt = useYtdlp();
  if (!s) return <Row title="Looking at this PC…" lead={<Arc sm />} />;
  const missing = !setupDone(s);
  return (
    <>
      {PARTS.map(([part, title, what]) => {
        const x = stateOf(part, s, st[part]);
        // yt-dlp must stay current: YouTube changes often and old copies stop working
        const update = p.repair && part === 'ytdlp' && s.ytdlp;
        return (
          <Row key={part} lead={<span className={`setup-lead is-${x.state}`}>{LEAD[x.state]}</span>} title={title}
            sub={update ? (yt.err || (yt.busy ? 'Downloading the latest yt-dlp…' : `Version ${yt.tool?.version} · update it when YouTube links stop working`)) : x.note || what}>
            {update && <button className="btn btn-sm" disabled={yt.busy} onClick={yt.get}><Icon n="refresh-cw" c="icon-sm" /> Update</button>}
            {p.retry && x.state === 'failed' && <button className="btn btn-sm" disabled={s.running} onClick={() => runSetup()}><Icon n="refresh-cw" c="icon-sm" /> Try again</button>}
          </Row>
        );
      })}
      {p.repair && (
        <Row title={s.running ? 'Setting up…' : missing ? 'Some parts are missing' : 'Everything is here'} sub={s.running ? 'You can keep using Fonema' : missing ? 'Fonema gets them by itself' : 'Repair downloads anything that went missing'}>
          <button className={`btn btn-sm${missing ? ' btn-primary' : ''}`} disabled={s.running} onClick={() => runSetup()}><Icon n={missing ? 'download' : 'refresh-cw'} c="icon-sm" /> {missing ? 'Get them' : 'Repair'}</button>
        </Row>
      )}
    </>
  );
}
