import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Mark } from '../../shared/api';
import { useReturnFocus } from '../../shared/focus';
import { clock } from '../../shared/format';
import { addLabel, editLabel, nameOf, toneOf, useLabels, type Label } from '../../shared/labels';
import { hexOf } from '../../shared/palette';
import { Menu } from '../../shared/Menu';
import { Icon } from '../../shared/ui';
import { foundAt, listMarks, NO_FILTER, type Filter, type Group, type Kind } from '../domain/markList';
import type { Box } from './MarkBar';

const KINDS: [Kind, string][] = [['all', 'All'], ['highlight', 'Highlights'], ['note', 'Notes'], ['bookmark', 'Bookmarks']];
const tone = (id: string) => ({ '--mk': toneOf(id) }) as React.CSSProperties;

/** What the find box matched, lit inside the text. */
function Lit({ s, find }: { s: string; find: string }) {
  const at = foundAt(s, find);
  return at ? <>{s.slice(0, at[0])}<mark>{s.slice(at[0], at[1])}</mark>{s.slice(at[1])}</> : <>{s}</>;
}

type Props = {
  marks: Mark[];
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
    <aside className="mk-panel" aria-label="Marks" ref={ref}>
      {p.labels ? <LabelEditor {...p} /> : <MarkList {...p} f={f} setF={setF} />}
    </aside>
  );
}

function MarkList({ marks, sections, onLabels, onGo, onEdit, onBookmark, onExport, onClose, f, setF }: Props & { f: Filter; setF: (f: Filter) => void }) {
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
        <h2>Marks</h2>
        <button className="btn btn-ghost btn-sm" onClick={() => onLabels(true)}><Icon n="tag" c="icon-sm" /> Labels</button>
        <button className="btn btn-ghost btn-sm btn-icon" aria-label="Close" onClick={onClose}><Icon n="x" /></button>
      </div>
      {marks.length > 0 && (
        <div className="mk-tools">
          <label className="s-find">
            <Icon n="search" c="icon-sm" />
            <input ref={field} placeholder="Words, notes or a label" aria-label="Find in marks" value={f.find} onChange={(e) => setF({ ...f, find: e.target.value })} />
          </label>
          <div className="segmented" role="group" aria-label="Kind">
            {KINDS.map(([k, n]) => <button key={k} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{n}</button>)}
          </div>
          {chips.length > 0 && (
            <div className="chips" role="group" aria-label="Labels">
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
            <b>No marks in this book yet</b>
            <p>Select words on the page and pick a color.</p>
            <p>While listening, press <kbd className="kbd">H</kbd> or hold the MARK key to highlight the sentence you hear. A tap on MARK bookmarks the line.</p>
          </div>
        ) : !groups.length ? (
          <div className="mk-empty">
            <b>Nothing matches</b>
            <p>Try fewer words, or show every mark.</p>
            <button className="btn btn-sm" onClick={() => { setF(NO_FILTER); field.current?.focus(); }}>Show all marks</button>
          </div>
        ) : groups.map((g, i) => (
          <section key={i} aria-label={g.title}>
            <h3 className="s-k">{g.title}</h3>
            {g.marks.map((m) => (
              <div key={m.id} className={`mk-row${m.kind === 'bookmark' ? ' fold' : ''}`} style={tone(m.label)}>
                <button className="mk-go" onClick={() => onGo(m)}>
                  <span className="mk-q"><Lit s={m.text} find={f.find} /></span>
                  {m.note.trim() && <span className="mk-n"><Icon n="pencil" /><span><Lit s={m.note} find={f.find} /></span></span>}
                  <span className="mk-m">{clock(m.t0)} · {m.kind === 'bookmark' && 'Bookmark · '}<Lit s={name(m)} find={f.find} /></span>
                </button>
                <button className="btn btn-ghost btn-sm btn-icon" aria-label={`Change this ${m.kind === 'bookmark' ? 'bookmark' : 'highlight'}`} onClick={(e) => onEdit(m, e.currentTarget.getBoundingClientRect())}><Icon n="pencil" c="icon-sm" /></button>
              </div>
            ))}
          </section>
        ))}
      </div>
      <div className="mk-foot"><button className="btn btn-sm" disabled={!onBookmark} onClick={() => onBookmark?.()}><Icon n="bookmark" c="icon-sm" /> Bookmark this line</button>
        <button className="btn btn-ghost btn-sm btn-icon mk-out" aria-label="Export these marks" title="Export these marks" aria-haspopup="menu" aria-expanded={!!menu} disabled={!groups.length}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}><Icon n="download" /></button>
        {menu && <Menu x={menu.x} y={menu.y} alignRight onClose={closeMenu} label="Export these marks" items={[
          { icon: 'copy', label: 'Copy as Markdown', onClick: () => onExport(groups, 'copy') },
          { icon: 'download', label: 'Save as Markdown…', onClick: () => onExport(groups, 'file') },
        ]} />}
      </div>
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
        <button className="btn btn-ghost btn-sm btn-icon" aria-label="Back to the marks" onClick={() => onLabels(false)}><Icon n="arrow-left" /></button>
        <h2>Labels</h2>
        <button className="btn btn-ghost btn-sm btn-icon" aria-label="Close" onClick={onClose}><Icon n="x" /></button>
      </div>
      <div className="mk-list thin-scroll">
        <div className="mk-edit" ref={box}>
          <p>Give a color your own meaning. Removing a label keeps its marks, without a label.</p>
          {list.map((l) => (
            <div key={l.id} className="mk-lab" style={tone(l.id)}>
              <label className="mk-well"><i></i><input type="color" aria-label={`Color of ${nameOf(l)}`} value={hexOf(l.color)} onChange={(e) => editLabel(l.id, { color: e.target.value })} /></label>
              <input className="input" data-n={l.id} value={l.name} maxLength={40} placeholder={`${nameOf({ ...l, name: '' })}, no name yet`} aria-label={`Name of ${nameOf(l)}`} onChange={(e) => editLabel(l.id, { name: e.target.value })} />
              <button className="btn btn-ghost btn-sm btn-icon" aria-label={`Remove ${nameOf(l)}`} onClick={() => onRemoveLabel(l)}><Icon n="trash-2" c="icon-sm" /></button>
            </div>
          ))}
        </div>
      </div>
      <div className="mk-foot"><button className="btn btn-sm" onClick={() => setNext(addLabel().id)}><Icon n="plus" c="icon-sm" /> New label</button></div>
    </>
  );
}
