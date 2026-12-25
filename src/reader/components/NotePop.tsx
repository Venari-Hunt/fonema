import { createElement, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Icon } from '../../shared/ui';
import { noteName, noteOf, type Doc, type Rich } from '../domain/page';
import { T } from '../../text';
import { usePopPlace } from '../popPlace';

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
  const paras = useMemo(() => (doc ? noteOf(doc, n) : []), [doc, n]);
  const pos = usePopPlace(ref, el, [n, doc]);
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
