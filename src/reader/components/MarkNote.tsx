import type { CSSProperties } from 'react';
import { toneOf } from '../../shared/labels';
import { Icon } from '../../shared/ui';
import type { Note } from '../domain/marks';
import { T } from '../../text';

/** What stands beside a mark: its note, and where its linked passages are. */
export const MarkNote = ({ n: { m, links } }: { n: Note }) => {
  const note = m.note.trim();
  return (
    <button className={`mk-note${note ? '' : ' just-links'}`} data-m={m.id} style={{ '--mk': toneOf(m.label) } as CSSProperties}
      aria-label={[note && T.marks.noteIs(m.note), links.length > 0 && T.links.to(links.join(', '))].filter(Boolean).join(' ')}>
      {note && m.note}
      {links.map((l) => <span key={l} className="mk-to"><Icon n="link" />{l}</span>)}
    </button>
  );
};
