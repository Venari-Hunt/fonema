import { useState, type KeyboardEvent } from 'react';
import type { SpokenVoice } from '../shared/api';
import { Icon } from '../shared/ui';
import { T } from '../text';
import { useSound } from './useSound';

type List = { voices: SpokenVoice[]; value: string; onPick: (id: string) => void; onRename: (id: string, name: string) => void; onRemove: (id: string) => void; onTune: (v: SpokenVoice) => void };

/** The voices to pick from, each with its own play button; the arrow keys move the choice, as in Radios (shared/ui.tsx). */
export function VoiceList({ voices, value, onPick, onRename, onRemove, onTune }: List) {
  const A = T.aloud;
  const { playing, toggle, stop } = useSound();
  const [naming, setNaming] = useState('');
  const move = (e: KeyboardEvent<HTMLElement>) => {
    const step = ['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = voices[(voices.findIndex((v) => v.id === value) + step + voices.length) % voices.length].id;
    onPick(to);
    e.currentTarget.closest('.vo-list')?.querySelector<HTMLElement>(`[data-voice="${to}"]`)?.focus();
  };
  const about = (v: SpokenVoice) => (v.note ? A.note[v.note] : [v.given ? '' : A.own, v.lang && A.langs[v.lang], v.style && A.tune.styles[v.style][0]].filter(Boolean).join(' · '));
  return (
    <div className="vo-list" role="radiogroup" aria-label={A.voice}>
      {voices.map((v) => (
        <div key={v.id} className="vo-row">
          {naming === v.id ? (
            <input className="input" autoFocus defaultValue={v.name} maxLength={60} aria-label={A.nameOf(v.name)} onFocus={(e) => e.target.select()}
              onBlur={(e) => { setNaming(''); if (e.target.value.trim() && e.target.value !== v.name) onRename(v.id, e.target.value); }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value = v.name; e.currentTarget.blur(); } }} />
          ) : (
            <button type="button" role="radio" aria-checked={v.id === value} data-voice={v.id} tabIndex={v.id === value ? 0 : -1} className="vo-pick radio-row" onClick={() => onPick(v.id)} onKeyDown={move}>
              <span className="radio-dot"></span><span><span className="list-title">{v.name}</span><small className={v.note ? 'vo-warn' : undefined}>{about(v)}</small></span>
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={A.tune.of(v.name)} title={A.tune.of(v.name)} onClick={() => { stop(); onTune(v); }}><Icon n="sliders-horizontal" c="icon-sm" /></button>
          {!v.given && <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={A.rename(v.name)} title={A.rename(v.name)} onClick={() => setNaming(v.id)}><Icon n="pencil" c="icon-sm" /></button>}
          {!v.given && <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={A.remove(v.name)} title={A.remove(v.name)} onClick={() => { stop(); onRemove(v.id); }}><Icon n="trash-2" c="icon-sm" /></button>}
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={(playing === v.id ? A.stop : A.hear)(v.name)} onClick={() => toggle(v)}><Icon n={playing === v.id ? 'pause' : 'play'} /></button>
        </div>
      ))}
    </div>
  );
}
