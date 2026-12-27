import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Mark } from '../../shared/api';
import { useReturnFocus } from '../../shared/focus';
import { nameOf, toneOf, useLabels } from '../../shared/labels';
import { Icon } from '../../shared/ui';
import { short } from '../../shared/format';
import { isPhone } from '../../shared/phone';
import { whereIn } from '../../shared/where';
import { keyOf, type End } from '../domain/links';
import { T } from '../../text';

export type Box = { left: number; top: number; bottom: number; width: number };
type Props = {
  /** where the words, or the mark, are on screen */
  at: () => Box;
  /** the mark being changed; none = the bar is over selected words and makes one */
  mark?: Mark;
  /** no audio to play it from */
  silent?: boolean;
  focusNote?: boolean;
  onLabel: (id: string) => void;
  /** a new label for these words, named in the Marks panel */
  onNew: () => void;
  onNote: (note: string) => void;
  onAct: (what: 'note' | 'bookmark' | 'copy' | 'play' | 'remove' | 'link' | 'unhold' | 'meaning') => void;
  onClose: () => void;
  /** the words, when the dictionary can be asked about them */
  meaning?: string;
  /** the passages it is linked to */
  links?: End[];
  onOpen?: (to: End) => void;
  onUnlink?: (to: End) => void;
  /** the words of the passage in hand, waiting for this one; own = this mark is the one in hand */
  held?: { text: string; own: boolean };
};

/** The bar over selected words, and over a mark being changed (approved mock: proto/mock-marks.src.html). On the phone it comes from
 * below, without what is the PC's to do there: new labels and links. */
export function MarkBar({ at, mark, silent, focusNote, onLabel, onNew, onNote, onAct, onClose, meaning, links = [], onOpen, onUnlink, held }: Props) {
  const { list, last } = useLabels();
  const ref = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [over, setOver] = useState<number | 'new'>(-1);
  const [note, setNote] = useState(mark?.note ?? '');
  useReturnFocus();

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = at(), h = el.offsetHeight, up = r.top - h - 8;
    setPos({
      left: Math.max(16, Math.min(r.left + r.width / 2 - 160, window.innerWidth - 336)),
      top: Math.max(8, up > 116 ? up : Math.min(r.bottom + 8, window.innerHeight - h - 16)),
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const placed = pos !== null;
  useEffect(() => {
    if (!placed) return;
    // opened by a key (Enter on a pencil, a corner or a note): the keys go on in the bar
    const byKey = document.activeElement?.matches(':focus-visible') && document.activeElement !== document.body && !document.activeElement.matches('.page-r');
    if (focusNote) field.current?.focus(); else if (mark && byKey) ref.current?.querySelector<HTMLElement>('.mk-dot')?.focus();
  }, [placed]); // eslint-disable-line react-hooks/exhaustive-deps

  // typing saves by itself, and what is still waiting is saved as the bar goes
  const wait = useRef<{ note: string; id: ReturnType<typeof setTimeout> } | null>(null);
  const send = useRef(onNote);
  send.current = onNote;
  const flush = () => { const w = wait.current; if (w) { clearTimeout(w.id); wait.current = null; send.current(w.note); } };
  useEffect(() => flush, []); // eslint-disable-line react-hooks/exhaustive-deps
  const type = (v: string) => {
    setNote(v);
    if (wait.current) clearTimeout(wait.current.id);
    wait.current = { note: v, id: setTimeout(flush, 400) };
  };
  const act = (what: Parameters<Props['onAct']>[0]) => {
    if (what === 'remove' && wait.current) { clearTimeout(wait.current.id); wait.current = null; }
    onAct(what);
  };

  const now = list.findIndex((l) => l.id === (mark ? mark.label : last)), shown = over === 'new' ? -1 : over >= 0 ? over : now;
  return (
    <div ref={ref} className="mk-bar" role="dialog" aria-label={mark ? T.marks.barMark : T.marks.barWords} style={isPhone ? undefined : pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
      <div className="mk-dots" role="group" aria-label={T.marks.label}>
        {list.map((l, i) => (
          <button key={l.id} className="mk-dot" style={{ '--mk': toneOf(l.id) } as React.CSSProperties} aria-label={nameOf(l)} aria-pressed={mark ? mark.label === l.id : undefined}
            onMouseEnter={() => setOver(i)} onMouseLeave={() => setOver(-1)} onFocus={() => setOver(i)} onBlur={() => setOver(-1)}
            onClick={() => { flush(); onLabel(l.id); }}><i></i></button>
        ))}
        {!isPhone && <button className="mk-dot" aria-label={T.marks.newLabel} onMouseEnter={() => setOver('new')} onMouseLeave={() => setOver(-1)} onFocus={() => setOver('new')} onBlur={() => setOver(-1)} onClick={() => { flush(); onNew(); }}><Icon n="plus" /></button>}
        {isPhone && <button className="btn btn-ghost btn-icon mk-shut" aria-label={T.common.close} onClick={onClose}><Icon n="x" /></button>}
      </div>
      <p className="mk-say"><b>{over === 'new' ? T.marks.newLabel : nameOf(list[shown])}</b><span>{!isPhone && shown >= 0 && shown < 9 ? T.marks.key(shown + 1) : ''}</span></p>
      {mark && <textarea ref={field} className="input" aria-label={T.marks.note} placeholder={T.marks.write} value={note} onChange={(e) => type(e.target.value)} />}
      <div className="mk-acts">
        {mark ? (
          <>
            {!silent && <button className="btn btn-ghost btn-sm" onClick={() => act('play')}><Icon n="play" c="icon-sm" /> {T.marks.play}</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => act('copy')}><Icon n="copy" c="icon-sm" /> {T.marks.copy}</button>
            <button className="btn btn-danger btn-sm" onClick={() => act('remove')}><Icon n="trash-2" c="icon-sm" /> {T.common.remove}</button>
          </>
        ) : (
          <>
            <button className="btn btn-ghost btn-sm" onClick={() => act('note')}><Icon n="pencil" c="icon-sm" /> {T.marks.note}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => act('bookmark')}><Icon n="bookmark" c="icon-sm" /> {T.marks.bookmark}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => act('copy')}><Icon n="copy" c="icon-sm" /> {T.marks.copy}</button>
          </>
        )}
      </div>
      {(!isPhone || meaning || links.length > 0) && <div className="mk-links">
        {meaning && <button className="btn btn-ghost btn-sm" onClick={() => act('meaning')}><Icon n="book-open-text" c="icon-sm" /> <span>{T.meaning.of(short(meaning, 28))}</span></button>}
        {links.length > 0 && (
          <ul className="thin-scroll" aria-label={T.links.list}>
            {links.map((l) => (
              <li key={keyOf(l)}>
                <button className="mk-to-go" title={mark && T.links.go(l.book.title, whereIn(l.book, l.mark.t0))} onClick={() => onOpen?.(l)}><b>“{l.mark.text}”</b><small>{l.book.title} · {whereIn(l.book, l.mark.t0)}</small></button>
                {!isPhone && <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.links.drop} title={T.links.drop} onClick={() => onUnlink?.(l)}><Icon n="x" c="icon-sm" /></button>}
              </li>
            ))}
          </ul>
        )}
        {!isPhone && <button className={`btn btn-sm ${held && !held.own ? 'btn-primary' : 'btn-ghost'}`} onClick={() => act(held?.own ? 'unhold' : 'link')}><Icon n={held?.own ? 'x' : 'link'} c="icon-sm" /> <span>{held?.own ? T.links.stop : held ? T.links.here(short(held.text, 24)) : T.links.link}</span></button>}
      </div>}
    </div>
  );
}
