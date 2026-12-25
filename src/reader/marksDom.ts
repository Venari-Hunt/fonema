import type { Box } from './components/MarkBar';

/** The words of the page the browser's selection touches, as [from, to), and where they are on screen. */
export function selectedWords(page: HTMLElement): { from: number; to: number; at: Box } | null {
  const s = getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!r.intersectsNode(page)) return null;
  const hit = [...page.querySelectorAll<HTMLElement>('.lines .w[data-i]')].filter((el) => {
    if (!el.firstChild || !r.intersectsNode(el)) return false;
    // a selection that only reaches a word's edge (three clicks stop at the next line's start) doesn't hold it
    const w = document.createRange();
    w.selectNodeContents(el.firstChild);
    return r.compareBoundaryPoints(Range.START_TO_END, w) > 0 && r.compareBoundaryPoints(Range.END_TO_START, w) < 0;
  });
  if (!hit.length) return null;
  const rs = [hit[0], hit[hit.length - 1]].map((e) => e.getBoundingClientRect());
  const all = r.getBoundingClientRect();
  return { from: +hit[0].dataset.i!, to: +hit[hit.length - 1].dataset.i! + 1, at: { left: all.left, width: all.width, top: rs[0].top, bottom: rs[1].bottom } };
}

/** Room a note needs beside the text. */
const NOTE = 200;

/** Notes go in the margin when there is room for one, also with the Marks panel open, so they never change place when it
 * opens; else between the lines. Margin notes that would overlap, or cover a drawing there, move down. */
export function placeNotes(page: HTMLElement) {
  const col = page.querySelector<HTMLElement>('.col');
  if (!col) return;
  const room = (page.clientWidth - col.offsetWidth) / 2 + 24 - 8 - (window.innerWidth > 1560 ? 120 : 80);
  const margin = room >= NOTE;
  page.classList.toggle('has-margin', margin);
  let block: Element | null = null, bottom = -Infinity, ink: DOMRect[] = [];
  page.querySelectorAll<HTMLElement>('.mk-note').forEach((n) => {
    n.style.removeProperty('--push');
    if (!margin) return;
    const blk = n.closest('.blk, .bk-body');
    if (blk !== block) { block = blk; bottom = -Infinity; ink = [...(blk?.querySelectorAll('svg.ink path:last-child') ?? [])].map((x) => x.getBoundingClientRect()).sort((a, b) => a.top - b.top); }
    // on the Book page a note stands from the page's edge itself, not from its line's
    const t = n.offsetTop + (blk?.matches('.bk-body') ? 0 : n.parentElement?.offsetTop ?? 0), own = n.getBoundingClientRect();
    let push = Math.max(0, bottom + 8 - t);
    for (const r of ink) if (r.right > own.left && r.left < own.right && r.bottom > own.top + push && r.top < own.bottom + push) push = r.bottom + 8 - own.top;
    if (push) n.style.setProperty('--push', `${push}px`);
    bottom = t + push + n.offsetHeight;
  });
}
