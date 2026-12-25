import { useEffect } from 'react';
import type { Book } from '../../shared/api';
import { hold, useHeld } from '../../shared/linking';
import { short } from '../../shared/format';
import { Icon } from '../../shared/ui';
import { T } from '../../text';

/** While a link is being made: which passage is in hand and what to do next, on every screen until the other end is picked. */
export function LinkBar({ books }: { books: Book[] }) {
  const held = useHeld();
  const book = held && books.find((b) => b.id === held.book), mark = held && book?.marks.find((m) => m.id === held.mark);
  // its mark or book was removed meanwhile (a mark just made is not in the list for a moment)
  useEffect(() => { if (held && !mark) { const t = setTimeout(() => hold(null), 2000); return () => clearTimeout(t); } }, [held, mark]);
  if (!book || !mark) return null;
  return (
    <div className="toast flat ready-toast lib-toast link-bar" role="status">
      <Icon n="link" />
      <div className="toast-body">
        <p className="toast-title">{T.links.hand(short(mark.text), book.title)}</p>
        <p>{T.links.handSub}</p>
      </div>
      <div className="toast-side"><button className="btn btn-sm" onClick={() => hold(null)}>{T.common.cancel}</button></div>
    </div>
  );
}
