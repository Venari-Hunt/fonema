import { useEffect, useRef, useState } from 'react';
import type { Book } from '../shared/api';
import { span } from '../shared/format';
import { useModal } from '../shared/focus';
import { Icon, Radios } from '../shared/ui';
import { T } from '../text';

/** MOCK (2026-12-29): a computer voice for a book without audio. Nothing is made yet; the samples are the owner's.
 * ?aloud = everything here, =get the natural voices still to download, =nogpu a PC without an NVIDIA card. */
const state = new URLSearchParams(location.search).get('aloud');
const has = state !== 'get' && state !== 'nogpu';
const NATURAL: [string, 'man' | 'woman'][] = [['1', 'man'], ['2', 'man'], ['3', 'woman'], ['4', 'woman']];
const WINDOWS: [string, 'man' | 'woman'][] = [['Maria', 'woman'], ['Daniel', 'man']];

export function ReadAloud({ b, onClose }: { b: Book; onClose: () => void }) {
  const dlg = useRef<HTMLDivElement>(null);
  useModal(dlg, onClose);
  const A = T.aloud;
  const nogpu = state === 'nogpu';
  const [voice, setVoice] = useState(nogpu ? 'Maria' : '3');
  const [wait, setWait] = useState(false);
  const [playing, setPlaying] = useState('');
  const sound = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => sound.current?.pause(), []);
  const listen = (id: string) => {
    sound.current?.pause();
    if (playing === id) { setPlaying(''); return; }
    const a = sound.current = new Audio(`/mock-voices/${id}.opus`);
    a.onended = () => setPlaying('');
    a.play().catch(() => setPlaying(''));
    setPlaying(id);
  };
  const natural = !WINDOWS.some(([v]) => v === voice);
  const all = [...(nogpu ? [] : NATURAL), ...WINDOWS].map(([v]) => v);
  const move = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = all[(all.indexOf(voice) + step + all.length) % all.length];
    setVoice(to);
    dlg.current?.querySelector<HTMLElement>(`[data-voice="${to}"]`)?.focus();
  };
  const group = (name: string, say: string, list: [string, 'man' | 'woman'][], off?: boolean) => (
    <div className="vo-set" aria-disabled={off || undefined}>
      <div className="vo-head"><b>{name}</b><span>{say}</span></div>
      {!off && <div className="vo-list">{list.map(([v, who]) => (
        <div key={v} className={`vo-row${v === voice ? ' on' : ''}`}>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={(playing === v ? A.stop : A.hear)(/\d/.test(v) ? `${A[who]} ${v}` : v)} onClick={() => listen(v)}><Icon n={playing === v ? 'pause' : 'play'} /></button>
          <button type="button" role="radio" aria-checked={v === voice} data-voice={v} tabIndex={v === voice ? 0 : -1} className="vo-pick radio-row" onClick={() => setVoice(v)}>
            <span className="list-title">{/\d/.test(v) ? A[who] + (list.filter(([, w]) => w === who).findIndex(([x]) => x === v) ? ' 2' : ' 1') : v}</span><span className="radio-dot"></span>
          </button>
        </div>
      ))}</div>}
    </div>
  );
  const long = b.duration;
  return (
    <>
      <div className="scrim" onClick={onClose}></div>
      <div className="dlg" ref={dlg} tabIndex={-1} role="dialog" aria-label={A.title(b.title)} aria-modal="true">
        <div className="dialog-head"><h2>{A.title(b.title)}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={onClose}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll">
          <p className="muted">{A.sub(span(long))}</p>
          <div className="vo" role="radiogroup" aria-label={A.voice} onKeyDown={move}>
            {group(A.natural, nogpu ? A.noCard : has ? A.takes(span(long / 1.53)) : A.get, NATURAL, nogpu)}
            {group(A.windows, A.quick, WINDOWS)}
          </div>
          {natural && <div className="field"><label>{T.add.when}</label>
            <Radios label={T.add.when} value={wait ? 'all' : 'stream'} onChange={(v) => setWait(v === 'all')} options={[
              ['stream', A.now, has ? A.nowSub : A.nowGet],
              ['all', T.add.whole, A.wholeSub(span(long / 1.53))],
            ]} />
          </div>}
        </div>
        <div className="dialog-foot">
          <button className="btn" onClick={onClose}>{T.common.cancel}</button>
          <button className="btn btn-primary" onClick={onClose}><Icon n={natural && !has ? 'download' : 'volume-2'} /> {natural && !has ? A.goGet : A.go}</button>
        </div>
      </div>
    </>
  );
}
