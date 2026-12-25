import { useEffect, useRef, useState } from 'react';
import { findPage, lastPage, pageRange, type Pages } from '../domain/page';
import { Icon } from '../../shared/ui';

/** The printed page you are on, in the side panel. A click on it takes a page to go to (approved mock: proto/mock-page.src.html). */
export function PageNo({ page, pages, est, onGo }: { page: string; pages: Pages; est: boolean; onGo: (k: number, typed: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const row = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), number = useRef<HTMLButtonElement>(null);
  const editing = typed !== null, last = lastPage(pages);

  useEffect(() => {
    if (!editing) return;
    field.current?.focus();
    field.current?.select();
    const away = (e: PointerEvent) => { if (!row.current?.contains(e.target as Node)) setTyped(null); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [editing]);

  const cancel = () => { setTyped(null); requestAnimationFrame(() => number.current?.focus()); };
  const go = () => {
    const name = (typed ?? '').trim(), k = findPage(pages, name);
    if (k < 0) { setBad(true); field.current?.focus(); field.current?.select(); return; }
    if (pages[k][1] === page) { cancel(); return; }
    setTyped(null);
    onGo(k, name);
  };

  if (!editing) {
    return (
      <div className="s-page-row">
        <button ref={number} className="s-page-no" title="Go to a page" aria-label={`${est ? 'About page' : 'Page'} ${page || 'unknown'}${last && ` of ${last}`}. Go to a page`} onClick={() => { setBad(false); setTyped(page); }}>
          {page || '–'}{last && <span> / {last}</span>}<Icon n="pencil" c="icon-sm" />
        </button>
      </div>
    );
  }
  return (
    <div ref={row} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setTyped(null); }}
      // Esc closes only this, not the Marks panel too
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } }}>
      <form className="s-page-row" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <input ref={field} className="s-page-in" aria-label="Go to page" autoComplete="off" spellCheck={false} value={typed} aria-invalid={bad || undefined} aria-describedby={bad ? 'page-say' : undefined}
          onChange={(e) => { setTyped(e.target.value); setBad(false); }} />
        {last && <span className="of">/ {last}</span>}
        <button className="btn btn-sm">Go</button>
      </form>
      {bad && <p className="s-page-say" id="page-say" role="alert"><Icon n="triangle-alert" c="icon-sm" /><span>This book has pages {pageRange(pages).join(' to ')}.</span></p>}
    </div>
  );
}
