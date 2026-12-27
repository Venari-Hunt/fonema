import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

/** Where a small window of the reader stands beside what it was opened from: under it, or over it when there is more room,
 * inside the text's column and never over the player. `again` = whatever changes its size; `last` = where a passage ends. */
export function usePopPlace(ref: RefObject<HTMLElement | null>, el: HTMLElement, again: unknown[], last = el): CSSProperties | null {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const p = ref.current, cell = el.closest('.reader-cell')?.getBoundingClientRect();
    if (!p || !cell) return;
    const place = () => {
      // measured without its limit, which goes back by hand: React writes no style that is the same as before
      const limit = p.style.maxHeight;
      p.style.maxHeight = '';
      // a number that a line's end cuts in two has two boxes: the note stands by the first
      const r = el.getClientRects()[0] ?? el.getBoundingClientRect(), h = p.offsetHeight;
      p.style.maxHeight = limit;
      const end = last === el ? r.bottom : last.getBoundingClientRect().bottom;
      const foot = (document.querySelector('.player')?.getBoundingClientRect().top ?? window.innerHeight) - 8;
      // never over the player, nor over the window's own buttons
      const under = foot - (end + 16), top = cell.top + 8, over = r.top - 12 - top, below = h <= under || under >= over;
      setPos({
        left: Math.max(cell.left + 16, Math.min(r.left + r.width / 2 - p.offsetWidth / 2, cell.right - p.offsetWidth - 16)),
        top: below ? end + 16 : Math.max(top, r.top - 12 - h),
        ...(h > Math.max(under, over) && { maxHeight: below ? under : over }),
      });
    };
    place();
    // a picture of the note that loads makes it taller
    const imgs = [...p.querySelectorAll('img')];
    imgs.forEach((x) => x.addEventListener('load', place));
    return () => imgs.forEach((x) => x.removeEventListener('load', place));
  }, [el, ...again]); // eslint-disable-line react-hooks/exhaustive-deps
  return pos;
}
