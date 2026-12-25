import { createElement, memo, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { clock } from '../../shared/format';
import { toneOf } from '../../shared/labels';
import { useLook } from '../../shared/look';
import { Icon } from '../../shared/ui';
import type { BookCss } from '../bookCss';
import { fitDropCaps } from '../dropCaps';
import type { Mark } from '../../shared/api';
import type { LineMarks } from '../domain/marks';
import { SaidLabel } from './Lines';
import { noteName, type Draw, type DrawSection, type Piece } from '../domain/page';
import { classes, WORD_TAG } from '../domain/pageCss';
import type { Line, W } from '../domain/shape';
import { T } from '../../text';

type Props = {
  sections: DrawSection[]; css: BookCss; words: W[]; lines: Line[]; drawn: Map<number, LineMarks>;
  /** the book has more than one voice: their words can take their colors */
  many: boolean; voice: (v: number) => [string, string];
  /** address of a picture of the book, '' when the EPUB doesn't have it */
  picture: (path: string) => string;
  /** the page took its final shape (drop caps, fonts): what stands on it may have moved */
  onSettled: () => void;
};
const textOf = (d: Draw): string => (d.k === 'text' ? d.pieces.map((p) => p.text).join('') : d.k === 'el' ? d.kids.map(textOf).join('') : '');
const mkTone = (label: string) => ({ '--mk': toneOf(label) }) as React.CSSProperties;

/** The Book page: the EPUB's own elements and styles, with every heard word in an element of its own (data-i) for the glow. */
export const BookPage = memo(function BookPage({ sections, css, words, lines, drawn, many, voice, picture, onSettled }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const look = useLook();

  // what stands on each word: the highlight over it, and corners and notes before it
  const on = useMemo(() => {
    const over = new Map<number, { m: Mark; end: boolean }>(), before = new Map<number, LineMarks>();
    for (const [li, mk] of drawn) {
      for (const r of mk.runs) if (r.m) for (let i = r.from; i < r.to; i++) over.set(i, { m: r.m, end: r.end && i === r.to - 1 });
      if (mk.folds.length || mk.notes.length) before.set(lines[li].from, mk);
    }
    return { over, before };
  }, [drawn, lines]);

  useLayoutEffect(() => {
    let live = true;
    const fit = () => { if (live && box.current) { fitDropCaps(box.current); onSettled(); } };
    fit();
    document.fonts.ready.then(fit);
    const ro = new ResizeObserver(fit);
    if (box.current) ro.observe(box.current);
    return () => { live = false; ro.disconnect(); };
  }, [sections, css, look.size, look.lh, look.pageLh, look.pageFont, onSettled]);

  // a word cut in two (a drop cap) gets its corner and notes once
  const placed = new Set<number>();
  const before = (p: Piece, key: number): ReactNode => {
    const at = on.before.get(p.word);
    if (!at || placed.has(p.word)) return null;
    placed.add(p.word);
    const L = lines[words[p.word].line], fold = at.folds[0];
    return (
      <span key={`${key}m`} className="mk-at">
        {fold && <button className="mk-fold" data-m={fold.id} style={mkTone(fold.label)} aria-label={T.marks.bookAt(clock(L.t0))} title={T.marks.bookTip}></button>}
        {at.notes.map((m) => <button key={m.id} className="mk-note" data-m={m.id} style={mkTone(m.label)} aria-label={T.marks.noteIs(m.note)}>{m.note}</button>)}
      </span>
    );
  };
  const word = (p: Piece, key: number): ReactNode[] => [before(p, key), createElement(WORD_TAG, { key, class: many ? 'w vc' : 'w', 'data-i': p.word, ...(many && { style: { '--tone': `var(--color-${voice(words[p.word]?.v ?? 0)[1]})` } }) }, p.text)];
  const text = (pieces: Piece[]): ReactNode[] => {
    const out: ReactNode[] = [];
    for (let i = 0; i < pieces.length;) {
      const p = pieces[i], hit = p.word >= 0 ? on.over.get(p.word) : undefined;
      if (!hit) { if (p.word < 0) out.push(p.text); else out.push(...word(p, i)); i++; continue; }
      // the words of one highlight, with the spaces between them
      const run: ReactNode[] = [], start = i;
      let end = false, stop = i;
      // a note is not part of the highlight it stands before
      out.push(before(p, i));
      for (let k = i; k < pieces.length; k++) {
        const o = pieces[k].word >= 0 ? on.over.get(pieces[k].word) : undefined;
        if (pieces[k].word >= 0) { if (o?.m !== hit.m) break; stop = k + 1; end ||= !!o.end && pieces[k + 1]?.word !== pieces[k].word; }
      }
      for (; i < stop; i++) run.push(...(pieces[i].word < 0 ? [pieces[i].text] : word(pieces[i], i)));
      out.push(<mark key={`h${start}`} className="mk-h" data-m={hit.m.id} style={mkTone(hit.m.label)}>{run}{end && (
        <span className="mk-end"><button className="mk-pen" data-m={hit.m.id} aria-label={T.marks.highTip} title={T.marks.highTip}><Icon n="pencil" /></button></span>
      )}</mark>);
    }
    return out;
  };
  const extra = (from: number, to: number) => {
    const ps: Piece[] = [];
    for (let i = from; i < to; i++) { if (i > from) ps.push({ text: ' ', word: -1 }); ps.push({ text: words[i]?.w ?? '', word: i }); }
    return text(ps);
  };
  const draw = (d: Draw, key: number): ReactNode => {
    if (d.k === 'text') return text(d.pieces);
    if (d.k === 'extra') return <p key={d.id} className="bk-said" title={T.read.said}><span className="said-k"><SaidLabel /></span>{extra(d.from, d.to)}</p>;
    const a = d.attrs, props: Record<string, unknown> = { key, ...named(a) };
    // a note's number keeps the book's look, and opens the note as a button does
    if (a.ref !== undefined) {
      const label = noteName(textOf(d));
      Object.assign(props, { 'data-n': a.ref, 'data-label': label, role: 'button', tabIndex: 0, 'aria-label': T.read.note(label), 'aria-expanded': false, 'aria-haspopup': 'dialog' });
    }
    if (d.tag === 'img') {
      const src = picture(String(a.src));
      if (!src) return null;
      return createElement('img', { ...props, src, alt: String(a.alt ?? ''), width: a.width, height: a.height, draggable: false });
    }
    if (d.tag === 'br' || d.tag === 'hr' || d.tag === 'wbr' || d.tag === 'col') return createElement(d.tag, props);
    // the white space between rows and cells is no text there
    const kids = /^(table|thead|tbody|tfoot|tr|colgroup)$/.test(d.tag) ? d.kids.filter((k) => k.k !== 'text' || k.pieces.some((p) => p.text.trim())) : d.kids;
    return createElement(d.tag, props, ...kids.map(draw));
  };
  const named = (a: DrawSection['attrs']) => {
    const cls = [classes(a.class), typeof a.style === 'string' ? css.inline.get(a.style) : ''].filter(Boolean).join(' ');
    return {
      ...(cls && { className: cls }), ...(a.id && { id: `bk-${a.id}` }), ...(a.lang && { lang: a.lang }), ...(a.dir && { dir: a.dir }),
      ...(a.type && { 'data-type': a.type }), ...(a.align && { align: a.align }), ...(a.colspan && { colSpan: a.colspan }), ...(a.rowspan && { rowSpan: a.rowspan }),
      ...(a.start && { start: a.start }), ...(a.value && { value: a.value }), ...(a.hidden && { hidden: true }),
    };
  };
  return (
    <div ref={box} className={`lines bk${look.pageFont !== 'book' ? ' bk-own-font' : ''}${look.pageLh !== 'book' ? ' bk-own-lh' : ''}`} data-font={look.pageFont}>
      {sections.map((s) => {
        const { className, ...rest } = named(s.attrs) as { className?: string };
        return (
          <div key={s.id} className={`bk-page ${css.root(s.sheets)}`}>
            <div className="bk-html"><div className={`bk-body${className ? ` ${className}` : ''}`} {...rest}>{s.kids.map(draw)}</div></div>
          </div>
        );
      })}
    </div>
  );
});
