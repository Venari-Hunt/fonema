import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BOOK_FILES } from './files';
import { useReturnFocus } from './focus';
import { Icon } from './ui';
import { T } from '../text';

/** on: one choice of a few, ticked or not; group: a heading over those that follow */
export type MenuItem = { icon: string; label: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean; on?: boolean } | { group: string } | 'sep';

/**
 * A floating menu: the right-click menu (at the pointer) and the More buttons (under the button, right-aligned).
 * Kept inside the window; Esc, a click outside, scrolling or resizing closes it.
 */
export function Menu(p: { x: number; y: number; items: MenuItem[]; onClose: () => void; alignRight?: boolean; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const { onClose } = p;
  useReturnFocus();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, m = 8;
    let left = p.alignRight ? p.x - w : p.x;
    let top = p.y;
    if (top + h > window.innerHeight - m) top = Math.max(m, (p.alignRight ? p.y - 44 : p.y) - h);
    left = Math.min(Math.max(m, left), window.innerWidth - w - m);
    setPos({ left, top });
  }, [p.x, p.y, p.alignRight]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab') { e.preventDefault(); onClose(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', onClose);
    // a long menu scrolls
    const wheel = (e: WheelEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('wheel', wheel, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('wheel', wheel);
    };
  }, [onClose]);
  const placed = pos !== null;
  useEffect(() => { if (placed) ref.current?.querySelector<HTMLButtonElement>('.menu-item:not(:disabled)')?.focus(); }, [placed]);
  return (
    <div ref={ref} className="menu floating" role="menu" aria-label={p.label}
      style={pos ? { left: pos.left, top: pos.top } : { left: p.x, top: p.y, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}>
      {p.items.map((it, i) => it === 'sep' ? <hr key={i} /> : 'group' in it ? <p key={i} className="menu-group">{it.group}</p> : (
        <button key={i} className={`menu-item${it.danger ? ' danger' : ''}`} role={it.on === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={it.on} disabled={it.disabled}
          onClick={() => { onClose(); it.onClick(); }}>
          <Icon n={it.icon} c="icon-sm" /><span className="menu-label">{it.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Opens the book's text file picker; the transcript's words are then matched to it. */
export async function pickBookText(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const f = await open({ multiple: false, filters: [{ name: T.library.bookText, extensions: BOOK_FILES }] });
  return typeof f === 'string' ? f : null;
}
