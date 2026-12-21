import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { COLORS } from '../../first/FirstOpen';
import { api, type Book } from '../../shared/api';
import { voiceName } from '../../shared/format';
import { Icon } from '../../shared/ui';

/**
 * Rename and recolor one voice right where its name shows (owner, 2026-12-21: "edit the voices naming and colors by
 * clicking icons"). Opens at the clicked name; Enter or a click outside saves, Esc cancels.
 */
export function VoiceEdit(p: { book: Book; v: number; x: number; y: number; onClose: () => void }) {
  const voice = p.book.voices[p.v];
  const [name, setName] = useState(voice?.name ?? '');
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const save = useRef<(color?: string) => void>(() => {});
  save.current = (color?: string) => {
    if (!voice) return;
    const voices = p.book.voices.map((x, k) => (k === p.v ? { ...x, name: name.trim(), color: color ?? x.color } : x));
    api.updateBook(p.book.id, { voices });
  };
  const { onClose } = p;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, m = 8;
    const top = p.y + 8 + h > window.innerHeight - m ? Math.max(m, p.y - h - 8) : p.y + 8;
    setPos({ left: Math.min(Math.max(m, p.x - 16), window.innerWidth - w - m), top });
  }, [p.x, p.y]);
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
    <div ref={ref} className="menu floating voice-edit" role="dialog" aria-label={`Edit ${voiceName(voice.name, p.v)}`}
      style={pos ?? { left: p.x, top: p.y, visibility: 'hidden' }} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <label className="ve-k" htmlFor="ve-name">Name</label>
      <input id="ve-name" className="input" value={name} placeholder={voiceName('', p.v)} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { save.current(); onClose(); } }} />
      <span className="ve-k">Color</span>
      <div className="ve-colors" role="group" aria-label="Color">
        {COLORS.map(([k, n]) => (
          <button key={k} className="btn btn-ghost btn-sm btn-icon" aria-label={n} aria-pressed={voice.color === k} title={n}
            onClick={() => save.current(k)}>
            <span className="vdot big" style={{ '--tone': `var(--color-${k})` } as React.CSSProperties}></span>
          </button>
        ))}
      </div>
      <p className="ve-foot muted"><Icon n="info" c="icon-sm" /> Merge voices in Settings › Speakers</p>
    </div>
  );
}
