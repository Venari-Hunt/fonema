import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { Mark, RawWord } from '../../shared/api';
import { getLabels, nameOf, setLast, toneOf, useLabels } from '../../shared/labels';
import { Icon, Segmented } from '../../shared/ui';
import { T } from '../../text';
import { boxOf, drawing, pathOf, pin, type Pt } from '../domain/ink';
import { inkUnder, NIB, pageOrigin, wordsNear, type Ink } from '../inkDom';

export type InkChange = { was: Mark | null; now: Mark | null };
type Props = {
  page: RefObject<HTMLElement | null>;
  raw: RawWord[];
  /** the words of the line a word is in, as [from, to) */
  lineOf: (i: number) => [number, number];
  inks: Ink[];
  save: (changes: InkChange[]) => void;
  onClose: () => void;
};
/** Strokes made one after the other and close together are one drawing: the letters of a note, a ring and its arrow. */
const PAUSE = 2500, CLOSE = 2;
/** The eraser's reach, px (also its cursor in ink.css). */
const RUB = 8;

/** Drawing on the page: the pen, the eraser and their bar. While it is there the page takes no clicks and stands still. */
export function InkPen({ page, raw, lineOf, inks, save, onClose }: Props) {
  const { list, last } = useLabels();
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [past, setPast] = useState<InkChange[][]>([]), [undone, setUndone] = useState<InkChange[][]>([]);
  const line = useRef<SVGPathElement>(null);

  const add = (c: InkChange[]) => { setPast((p) => [...p, c]); setUndone([]); };
  const undo = () => { const c = past.at(-1); if (!c) return; setPast(past.slice(0, -1)); setUndone([...undone, c]); save(c.map(({ was, now }) => ({ was: now, now: was })).reverse()); };
  const redo = () => { const c = undone.at(-1); if (!c) return; setUndone(undone.slice(0, -1)); setPast([...past, c]); save(c); };

  const live = useRef({ inks, tool, raw, lineOf, save, add, undo, redo, onClose });
  live.current = { inks, tool, raw, lineOf, save, add, undo, redo, onClose };

  useEffect(() => {
    const p = page.current;
    if (!p) return;
    let pts: Pt[] = [], down: { id: number; rub: boolean; touch: boolean; at: Pt } | null = null, em = 20;
    /** the drawing the next stroke may go on with */
    let open: { id: string; at: number; box: ReturnType<typeof boxOf> } | null = null;
    /** what one sweep of the eraser took */
    let rubbed: InkChange[] = [];
    const clear = () => { pts = []; line.current?.setAttribute('d', ''); };
    const rub = (a: Pt, b: Pt) => {
      const hit = inkUnder(p, a, b, RUB).flatMap(({ id, strokes }): InkChange[] => {
        const ink = live.current.inks.find((x) => x.m.id === id);
        if (!ink) return [];
        const left = ink.strokes.filter((_, k) => !strokes.includes(k));
        return [{ was: ink.m, now: left.length ? drawing(live.current.raw, live.current.lineOf, left, ink.m.label, ink.m) : null }];
      });
      if (!hit.length) return;
      // on the page before the next move: what is gone must not be found again
      flushSync(() => live.current.save(hit));
      for (const c of hit) { const same = rubbed.find((x) => x.was!.id === c.was!.id); if (same) same.now = c.now; else rubbed.push(c); }
    };
    const start = (e: PointerEvent) => {
      // the scroll bar is part of the page too
      if (down || e.clientX > p.getBoundingClientRect().left + p.clientWidth || (e.button !== 0 && e.button !== 5)) return;
      e.preventDefault();
      p.setPointerCapture(e.pointerId);
      down = { id: e.pointerId, rub: live.current.tool === 'eraser' || e.button === 5, touch: e.pointerType === 'touch', at: [e.clientX, e.clientY] };
      if (down.touch) return;
      if (down.rub) { rubbed = []; rub(down.at, down.at); return; }
      em = parseFloat(getComputedStyle(p.querySelector('.lines') ?? p).fontSize);
      line.current?.setAttribute('stroke-width', String(em * NIB));
      go(e);
    };
    const go = (e: PointerEvent) => {
      const o = pageOrigin(p), all = e.getCoalescedEvents?.() ?? [];
      for (const x of all.length ? all : [e]) {
        const q: Pt = [x.clientX + o.x, x.clientY + o.y], was = pts[pts.length - 1];
        if (!was || Math.hypot(q[0] - was[0], q[1] - was[1]) >= 1) pts.push(q);
      }
      line.current?.setAttribute('d', pathOf(pts, em * 0.3));
    };
    const move = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      const at: Pt = [e.clientX, e.clientY];
      // a finger moves the page: the hand rests on it while the pen writes
      if (down.touch) p.scrollTop -= at[1] - down.at[1]; else if (down.rub) rub(down.at, at); else go(e);
      down.at = at;
    };
    const end = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      const { rub: rubs, touch } = down;
      down = null;
      if (touch) return;
      const now = live.current;
      if (rubs) { if (rubbed.length) now.add(rubbed); rubbed = []; return; }
      const box = boxOf(pts), far = CLOSE * em, label = getLabels().last;
      const with_ = open && performance.now() - open.at < PAUSE && box.l < open.box.r + far && box.r > open.box.l - far && box.t < open.box.b + far && box.b > open.box.t - far
        ? now.inks.find((x) => x.m.id === open!.id && x.m.label === label) : undefined;
      const { spots, col } = wordsNear(p, pts), s = pin(pts, spots, col, with_?.strokes.at(-1));
      if (s) {
        const m = drawing(now.raw, now.lineOf, [...(with_?.strokes ?? []), s], label, with_?.m);
        const c = [{ was: with_?.m ?? null, now: m }];
        now.save(c);
        now.add(c);
        const u = with_ && open ? open.box : box;
        open = { id: m.id, at: performance.now(), box: { l: Math.min(u.l, box.l), r: Math.max(u.r, box.r), t: Math.min(u.t, box.t), b: Math.max(u.b, box.b) } };
      }
      clear();
    };
    const drop = () => { if (down?.rub && rubbed.length) live.current.add(rubbed); down = null; rubbed = []; clear(); };
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input:not([type="range"]), textarea, select, [aria-modal="true"], .menu, .look')) return;
      const k = e.key.toLowerCase(), l = /^[1-9]$/.test(k) && !e.ctrlKey ? getLabels().list[+k - 1] : undefined;
      if (e.key === 'Escape') { if (document.querySelector('.menu, .mk-bar, .look')) return; e.stopPropagation(); live.current.onClose(); }
      else if (e.ctrlKey && k === 'z') { e.preventDefault(); if (e.shiftKey) live.current.redo(); else live.current.undo(); }
      else if (e.ctrlKey && k === 'y') { e.preventDefault(); live.current.redo(); }
      else if (l) { e.preventDefault(); setLast(l.id); setTool('pen'); }
      else if (k === 'e' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) setTool((t) => (t === 'pen' ? 'eraser' : 'pen'));
    };
    p.addEventListener('pointerdown', start);
    p.addEventListener('pointermove', move);
    p.addEventListener('pointerup', end);
    p.addEventListener('pointercancel', drop);
    window.addEventListener('keydown', key, true);
    return () => {
      p.removeEventListener('pointerdown', start);
      p.removeEventListener('pointermove', move);
      p.removeEventListener('pointerup', end);
      p.removeEventListener('pointercancel', drop);
      window.removeEventListener('keydown', key, true);
    };
  }, [page]);

  // on the page itself, so its text takes no clicks and shows the tool in hand (ink.css)
  useLayoutEffect(() => {
    const p = page.current;
    if (!p) return;
    p.dataset.ink = tool;
    return () => { delete p.dataset.ink; };
  }, [page, tool]);

  return (
    <>
      {page.current && createPortal(<svg className="ink-live" aria-hidden="true" style={{ '--mk': toneOf(last) } as React.CSSProperties}><path ref={line} /></svg>, page.current)}
      <div className="ink-bar" role="toolbar" aria-label={T.ink.bar}>
        <div className="mk-dots" role="group" aria-label={T.marks.label}>
          {list.map((l) => (
            <button key={l.id} className="mk-dot" style={{ '--mk': toneOf(l.id) } as React.CSSProperties} aria-label={nameOf(l)} title={nameOf(l)} aria-pressed={tool === 'pen' && last === l.id} onClick={() => { setLast(l.id); setTool('pen'); }}><i></i></button>
          ))}
        </div>
        <Segmented label={T.ink.tool} value={tool} options={[['pen', <><Icon n="pen" c="icon-sm" /> {T.ink.pen}</>], ['eraser', <><Icon n="eraser" c="icon-sm" /> {T.ink.eraser}</>]]} onChange={setTool} />
        <button className="btn btn-ghost btn-sm" disabled={!past.length} onClick={undo} title={T.ink.undoKey}>{T.common.undo}</button>
        <button className="btn btn-sm" onClick={onClose} title={T.ink.doneKey}><Icon n="check" c="icon-sm" /> {T.ink.done}</button>
      </div>
    </>
  );
}
