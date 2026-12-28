import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Mark } from '../../shared/api';
import { useReturnFocus } from '../../shared/focus';
import { whereIn } from '../../shared/where';
import { addLabel, editLabel, nameOf, toneOf, useLabels, type Label } from '../../shared/labels';
import { hexOf } from '../../shared/palette';
import { Lit } from '../../shared/Lit';
import { Menu } from '../../shared/Menu';
import { isPhone } from '../../shared/phone';
import { Icon } from '../../shared/ui';
import { kindOf, listMarks, NO_FILTER, type Filter, type Group, type Kind } from '../domain/markList';
import { keyOf, type End } from '../domain/links';
import type { Box } from './MarkBar';
import { T } from '../../text';

const KINDS = (): [Kind, string][] => [['all', T.marks.all], ['highlight', T.marks.highlights], ['note', T.marks.notes], ['bookmark', T.marks.bookmarks]];
const tone = (id: string) => ({ '--mk': toneOf(id) }) as React.CSSProperties;

type Props = {
  marks: Mark[];
  /** a time in this book, as people name the place */
  say: (t: number) => string;
  linksOf: (m: Mark) => End[];
  onOpen: (to: End) => void;
  sections: { title: string; start: number }[];
  /** the label editor instead of the marks; `fresh` = the label just made, whose name is next */
  labels: boolean;
  fresh?: string;
  onLabels: (on: boolean) => void;
  onGo: (m: Mark) => void;
  onEdit: (m: Mark, at: Box) => void;
  /** null while there is no line to bookmark */
  onBookmark: (() => void) | null;
  onRemoveLabel: (l: Label) => void;
  /** the marks shown, as Markdown: to the clipboard or a file */
  onExport: (groups: Group[], to: 'copy' | 'file') => void;
  onClose: () => void;
};

/** Every mark of the book: find, filter, jump, change; and the reader's labels (approved mock: proto/mock-marks.src.html). */
export function MarksPanel(p: Props) {
  const ref = useRef<HTMLElement>(null);
  const [f, setF] = useState<Filter>(NO_FILTER);
  useReturnFocus();
  // opened by a key: the keys go on in the panel
  useEffect(() => {
    if (!p.fresh && document.activeElement?.matches('button:focus-visible')) (ref.current?.querySelector<HTMLElement>('input') ?? ref.current?.querySelector<HTMLElement>('button'))?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <aside className="mk-panel" aria-label={T.marks.h} ref={ref}>
      {p.labels ? <LabelEditor {...p} /> : <MarkList {...p} f={f} setF={setF} />}
    </aside>
  );
}

function MarkList({ marks, say, linksOf, onOpen, sections, onLabels, onGo, onEdit, onBookmark, onExport, onClose, f, setF }: Props & { f: Filter; setF: (f: Filter) => void }) {
  const { list } = useLabels();
  const field = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const { groups, chips } = useMemo(() => listMarks(marks, list, sections, f), [marks, list, sections, f]);
  const name = (m: Mark) => nameOf(list.find((l) => l.id === m.label));
  const toggle = (id: string) => { const only = new Set(f.only); if (!only.delete(id)) only.add(id); setF({ ...f, only }); };
  return (
    <>
      <div className="mk-head">
        <h2>{T.marks.h}</h2>
        {!isPhone && <button className="btn btn-ghost btn-sm" onClick={() => onLabels(true)}><Icon n="tag" c="icon-sm" /> {T.marks.labels}</button>}
        <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={onClose}><Icon n="x" /></button>
      </div>
      {marks.length > 0 && (
        <div className="mk-tools">
          <label className="s-find">
            <Icon n="search" c="icon-sm" />
            <input ref={field} placeholder={T.marks.find} aria-label={T.marks.findLong} value={f.find} onChange={(e) => setF({ ...f, find: e.target.value })} />
          </label>
          <div className="tabs" role="group" aria-label={T.marks.kind}>
            {KINDS().map(([k, n]) => <button key={k} className="tab" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{n}</button>)}
            {/* only in a book with drawings, and a picture where the panel is narrow: four words fill the row */}
            {marks.some((m) => m.kind === 'ink') && <button className="tab mk-inks" aria-label={T.marks.inks} title={T.marks.inks} aria-pressed={f.kind === 'ink'} onClick={() => setF({ ...f, kind: 'ink' })}><Icon n="pen" c="icon-sm" /><span>{T.marks.inks}</span></button>}
          </div>
          {chips.length > 0 && (
            <div className="chips" role="group" aria-label={T.marks.labels}>
              {chips.map(({ label, count }) => (
                <button key={label.id} className="chip" style={tone(label.id)} aria-pressed={f.only.has(label.id)} onClick={() => toggle(label.id)}><i></i><span className="mk-cut">{nameOf(label)}</span> <small>{count}</small></button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="mk-list thin-scroll">
        {!marks.length ? (
          <div className="mk-empty">
            <b>{T.marks.none}</b>
            {isPhone ? <p>{T.phone.noMarks}</p> : <><p>{T.marks.none1}</p>
            <p>{T.marks.none2[0]}<kbd className="kbd">H</kbd>{T.marks.none2[1]}</p></>}
          </div>
        ) : !groups.length ? (
          <div className="mk-empty">
            <b>{T.marks.noMatch}</b>
            <p>{T.marks.noMatchSub}</p>
            <button className="btn btn-sm" onClick={() => { setF(NO_FILTER); field.current?.focus(); }}>{T.marks.showAll}</button>
          </div>
        ) : groups.map((g, i) => (
          <section key={i} aria-label={g.title}>
            <h3 className="s-k">{g.title}</h3>
            {g.marks.map((m) => (
              <div key={m.id} className={`mk-row${m.kind === 'bookmark' ? ' fold' : ''}`} style={tone(m.label)}>
                <button className="mk-go" onClick={() => onGo(m)}>
                  <span className="mk-q"><Lit s={m.text} find={f.find} /></span>
                  {m.note.trim() && <span className="mk-n"><Icon n="pencil" /><span><Lit s={m.note} find={f.find} /></span></span>}
                  <span className="mk-m">{say(m.t0)} · {kindOf(m) && `${kindOf(m)} · `}<Lit s={name(m)} find={f.find} /></span>
                </button>
                <button className="btn btn-ghost btn-sm btn-icon" aria-label={m.kind === 'bookmark' ? T.marks.bookTip : m.kind === 'ink' ? T.marks.inkTip : T.marks.highTip} onClick={(e) => onEdit(m, e.currentTarget.getBoundingClientRect())}><Icon n="pencil" c="icon-sm" /></button>
                {linksOf(m).map((l) => <button key={keyOf(l)} className="mk-l" title={T.links.go(l.book.title, whereIn(l.book, l.mark.t0))} onClick={() => onOpen(l)}><Icon n="link" /><span>{l.book.title} · “{l.mark.text}”</span></button>)}
              </div>
            ))}
          </section>
        ))}
      </div>
      {!isPhone && <div className="mk-foot"><button className="btn btn-sm" disabled={!onBookmark} onClick={() => onBookmark?.()}><Icon n="bookmark" c="icon-sm" /> {T.marks.line}</button>
        <button className="btn btn-ghost btn-sm btn-icon mk-out" aria-label={T.marks.export} title={T.marks.export} aria-haspopup="menu" aria-expanded={!!menu} disabled={!groups.length}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}><Icon n="download" /></button>
        {menu && <Menu x={menu.x} y={menu.y} alignRight onClose={closeMenu} label={T.marks.export} items={[
          { icon: 'copy', label: T.marks.md, onClick: () => onExport(groups, 'copy') },
          { icon: 'download', label: T.marks.mdFile, onClick: () => onExport(groups, 'file') },
        ]} />}
      </div>}
    </>
  );
}

function LabelEditor({ fresh, onLabels, onRemoveLabel, onClose }: Props) {
  const { list } = useLabels();
  const box = useRef<HTMLDivElement>(null);
  const [next, setNext] = useState(fresh ?? '');
  useEffect(() => { if (fresh) setNext(fresh); }, [fresh]);
  // a new label's name is the next thing to type
  useEffect(() => { if (next) box.current?.querySelector<HTMLElement>(`[data-n="${next}"]`)?.focus(); }, [next]);
  return (
    <>
      <div className="mk-head">
        <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.marks.back} onClick={() => onLabels(false)}><Icon n="arrow-left" /></button>
        <h2>{T.marks.labels}</h2>
        <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={onClose}><Icon n="x" /></button>
      </div>
      <div className="mk-list thin-scroll">
        <div className="mk-edit" ref={box}>
          <p>{T.marks.labelsSub}</p>
          {list.map((l) => (
            <div key={l.id} className="mk-lab" style={tone(l.id)}>
              <label className="mk-well"><i></i><input type="color" aria-label={T.marks.colorOf(nameOf(l))} value={hexOf(l.color)} onChange={(e) => editLabel(l.id, { color: e.target.value })} /></label>
              <input className="input" data-n={l.id} value={l.name} maxLength={40} placeholder={T.marks.noName(nameOf({ ...l, name: '' }))} aria-label={T.marks.nameOf(nameOf(l))} onChange={(e) => editLabel(l.id, { name: e.target.value })} />
              <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.marks.remove(nameOf(l))} onClick={() => onRemoveLabel(l)}><Icon n="trash-2" c="icon-sm" /></button>
            </div>
          ))}
        </div>
      </div>
      <div className="mk-foot"><button className="btn btn-sm" onClick={() => setNext(addLabel().id)}><Icon n="plus" c="icon-sm" /> {T.marks.newLabel}</button></div>
    </>
  );
}
