import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { COLORS } from '../../first/FirstOpen';
import { api, type Book } from '../../shared/api';
import { voiceName } from '../../shared/format';
import { plain } from '../../shared/errors';
import { useReturnFocus } from '../../shared/focus';
import { Icon } from '../../shared/ui';
import { T } from '../../text';

/**
 * Rename and recolor one voice right where its name shows (owner, 2026-12-21: "edit the voices naming and colors by
 * clicking icons"). Opens at the clicked name; Enter or a click outside saves, Esc cancels.
 */
export function VoiceEdit(p: { book: Book; v: number; x: number; y: number; names: { name: string; n: number }[]; onClose: () => void }) {
  const voice = p.book.voices[p.v];
  const { onClose } = p;
  useReturnFocus();
  const [name, setName] = useState(voice?.name ?? '');
  // voices that sound like this one: likely the same reader, split by the voice detection
  const [alike, setAlike] = useState<[number, number, number][]>([]);
  const [err, setErr] = useState('');
  const [asked, setAsked] = useState(0);
  useEffect(() => { api.alikeVoices(p.book.id).then((a) => setAlike(a.filter(([x, y]) => x === p.v || y === p.v)), () => {}); }, [p.book.id, p.v, asked]);
  const act = (f: () => Promise<unknown>, close = true) => f().then(() => (close ? onClose() : setAsked((n) => n + 1)), (e) => setErr(plain(e).text));
  const nameOf = (i: number) => voiceName(p.book.voices[i]?.name ?? '', i);
  const others = p.book.voices.map((x, i) => [x, i] as const)
    .filter(([x, i]) => i !== p.v && x.mergedInto === null && x.secs > 0 && !alike.some(([a, b]) => a === i || b === i)).map(([, i]) => i);
  const mergedHere = p.book.voices.map((x, i) => [x, i] as const).filter(([x]) => x.mergedInto === p.v).map(([, i]) => i);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const save = useRef<(color?: string) => void>(() => {});
  save.current = (color?: string) => {
    if (!voice) return;
    const voices = p.book.voices.map((x, k) => (k === p.v ? { ...x, name: name.trim(), color: color ?? x.color } : x));
    api.updateBook(p.book.id, { voices });
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, m = 8;
    const top = p.y + 8 + h > window.innerHeight - m ? Math.max(m, p.y - h - 8) : p.y + 8;
    setPos({ left: Math.min(Math.max(m, p.x - 16), window.innerWidth - w - m), top });
  }, [p.x, p.y, alike.length, err]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { save.current(); onClose(); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [onClose]);
  const placed = pos !== null;
  useEffect(() => { if (placed) { const inp = ref.current?.querySelector('input'); inp?.focus(); inp?.select(); } }, [placed]);
  if (!voice) return null;
  return (
    <div ref={ref} className="menu floating voice-edit" role="dialog" aria-label={T.voice.edit(voiceName(voice.name, p.v))}
      style={pos ?? { left: p.x, top: p.y, visibility: 'hidden' }} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <label className="ve-k" htmlFor="ve-name">{T.voice.name}</label>
      <input id="ve-name" className="input" value={name} placeholder={voiceName('', p.v)} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { save.current(); onClose(); } }} />
      {p.names.length > 0 && (
        <div className="ve-names" role="group" aria-label={T.voice.namesText}>
          <span className="ve-k">{T.voice.calls}</span>
          <div className="ve-chips">
            {p.names.map((x) => (
              <button key={x.name} className="btn btn-sm" onClick={() => setName(x.name)} title={T.voice.saidBy(x.name, x.n)}>
                <Icon n="sparkles" c="icon-sm" />{x.name}<span className="muted tnum">{x.n}×</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <span className="ve-k">{T.voice.color}</span>
      <div className="ve-colors" role="group" aria-label={T.voice.color}>
        {COLORS.map((k) => (
          <button key={k} className="btn btn-ghost btn-sm btn-icon" aria-label={T.look.voices[k]} aria-pressed={voice.color === k} title={T.look.voices[k]}
            onClick={() => save.current(k)}>
            <span className="vdot big" style={{ '--tone': `var(--color-${k})` } as React.CSSProperties}></span>
          </button>
        ))}
      </div>
      {alike.map(([a, b, like]) => {
        const other = a === p.v ? b : a;
        const into = a === p.v ? b : p.v, from = a === p.v ? p.v : a;
        return (
          <div className="ve-alike" key={other}>
            <span><Icon n="user" c="icon-sm" /> {T.voice.sounds} <b>{nameOf(other)}</b> <span className="muted tnum">{T.voice.alike(Math.round(like * 100))}</span></span>
            <span className="ve-acts">
              <button className="btn btn-sm" onClick={() => act(() => api.mergeVoices(p.book.id, from, into))}>
                {T.voice.same}
              </button>
              <button className="btn btn-ghost btn-sm" title={T.voice.never} onClick={() => act(() => api.notAlike(p.book.id, p.v, other), false)}>
                {T.voice.different}
              </button>
            </span>
          </div>
        );
      })}
      {others.length > 0 && (
        <div className="ve-alike" role="group" aria-label={T.voice.sameAs}>
          <span className="ve-k">{T.voice.sameAs}</span>
          <div className="ve-chips">
            {others.map((i) => (
              <button key={i} className="btn btn-sm" title={T.voice.goes(nameOf(i))}
                onClick={() => act(() => api.mergeVoices(p.book.id, p.v, i))}>
                <span className="vdot" style={{ '--tone': `var(--color-${p.book.voices[i].color})` } as React.CSSProperties}></span>{nameOf(i)}
              </button>
            ))}
          </div>
        </div>
      )}
      {mergedHere.length > 0 && (
        <div className="ve-alike" role="group" aria-label={T.voice.merged}>
          <span className="ve-k">{T.voice.merged}</span>
          {mergedHere.map((i) => (
            <span key={i} className="ve-merged">
              <span>{nameOf(i)}</span>
              <button className="btn btn-ghost btn-sm" title={T.voice.split}
                onClick={() => act(() => api.splitVoice(p.book.id, i))}>
                {T.voice.apart}
              </button>
            </span>
          ))}
        </div>
      )}
      {err && <p className="ve-foot" role="alert"><Icon n="info" c="icon-sm" /> {err}</p>}
    </div>
  );
}
