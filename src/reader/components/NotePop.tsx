import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../shared/ui';
import { noteName, noteOf, type Doc, type Rich } from '../domain/page';
import { T } from '../../text';

export type OpenNote = { n: number; label: string; /** the number it was opened from */ el: HTMLElement; byKey: boolean };
type Props = OpenNote & {
  /** null: the book's file can't be read any more */
  doc: Doc | null;
  picture: (path: string) => string;
  /** a number inside the note opens that note here */
  onOpen: (n: number, label: string, byKey: boolean) => void;
  onClose: () => void;
};

/** A note of the book beside its number (approved mock: proto/mock-notes.src.html). */
export function NotePop({ n, label, el, byKey, doc, picture, onOpen, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const paras = useMemo(() => (doc ? noteOf(doc, n) : []), [doc, n]);

  useLayoutEffect(() => {
    const p = ref.current, cell = el.closest('.reader-cell')?.getBoundingClientRect();
    if (!p || !cell) return;
    const place = () => {
      p.style.maxHeight = '';
      // a number that a line's end cuts in two has two boxes: the note stands by the first
      const r = el.getClientRects()[0] ?? el.getBoundingClientRect(), h = p.offsetHeight;
      const foot = (document.querySelector('.player')?.getBoundingClientRect().top ?? window.innerHeight) - 8;
      // never over the player, nor over the window's own buttons
      const under = foot - (r.bottom + 16), top = cell.top + 8, over = r.top - 12 - top, below = h <= under || under >= over;
      setPos({
        left: Math.max(cell.left + 16, Math.min(r.left + r.width / 2 - p.offsetWidth / 2, cell.right - p.offsetWidth - 16)),
        top: below ? r.bottom + 16 : Math.max(top, r.top - 12 - h),
        ...(h > Math.max(under, over) && { maxHeight: below ? under : over }),
      });
    };
    place();
    // a picture of the note that loads makes it taller
    const imgs = [...p.querySelectorAll('img')];
    imgs.forEach((x) => x.addEventListener('load', place));
    return () => imgs.forEach((x) => x.removeEventListener('load', place));
  }, [n, el, doc]);
  const placed = pos !== null;
  useEffect(() => {
    if (!placed) return;
    body.current?.scrollTo({ top: 0 });
    // opened by a key: the arrows scroll the note
    if (byKey) body.current?.focus({ preventScroll: true });
  }, [placed, n, byKey]);

  const draw = (x: Rich, k: number): ReactNode => {
    if (typeof x === 'string') return x;
    if ('ref' in x) return <button key={k} className="fn" aria-label={T.read.note(noteName(x.label))} onClick={(e) => onOpen(x.ref, noteName(x.label), e.detail === 0)}>{noteName(x.label)}</button>;
    if ('src' in x) { const src = picture(x.src); return src ? <img key={k} src={src} alt={x.alt} draggable={false} /> : x.alt; }
    return createElement(x.tag, { key: k }, ...x.kids.map(draw));
  };
  return (
    <div ref={ref} className="fn-pop" role="dialog" aria-label={T.read.note(label)} style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
      <div className="fn-head">{T.read.note(label)}<button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} title={T.read.closeEsc} onClick={onClose}><Icon n="x" c="icon-sm" /></button></div>
      <div ref={body} className="fn-body thin-scroll" tabIndex={0} role="region" aria-label={T.read.noteText(label)}>
        {paras.length ? paras.map((p, i) => <p key={i}>{p.map(draw)}</p>) : <p>{T.read.noteEmpty}</p>}
      </div>
    </div>
  );
}
