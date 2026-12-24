/** A book sizes its drop cap for its own font and spacing, so with ours the letter would hang between two lines. This keeps
 * how many lines the book wanted, then sizes and places the letter: top on the first line's capitals, foot on the last
 * line's baseline (owner, 2026-12-23, mock epub-look). */
const cx = document.createElement('canvas').getContext('2d')!;
const metrics = (s: CSSStyleDeclaration, px: number) => {
  cx.font = `${s.fontStyle} ${s.fontWeight} ${px}px ${s.fontFamily}`;
  const m = cx.measureText('H');
  return { cap: m.actualBoundingBoxAscent, up: m.fontBoundingBoxAscent, down: m.fontBoundingBoxDescent };
};
const SET = ['font-size', 'line-height', 'margin-top', 'margin-bottom', 'margin-right', 'height', 'padding-top', 'padding-bottom'];

export function fitDropCaps(root: HTMLElement) {
  const caps: HTMLElement[] = [];
  for (const p of root.querySelectorAll<HTMLElement>('.bk-body :is(p, div, h1, h2, h3, h4, h5, h6, blockquote, li)')) {
    // only the element that holds the paragraph's first word can be its drop cap
    const w = p.querySelector('.w');
    if (!w || w.closest('p, div, h1, h2, h3, h4, h5, h6, blockquote, li') !== p) continue;
    for (let e = w.parentElement; e && e !== p; e = e.parentElement) if (e.dataset.cap || getComputedStyle(e).float === 'left') { caps.push(e); break; }
  }
  // clear them all, measure them all, then write: one layout, not one for each
  caps.forEach((e) => { SET.forEach((k) => e.style.removeProperty(k)); delete e.dataset.cap; });
  const fits = caps.map((e) => {
    const p = getComputedStyle(e.parentElement!), s = getComputedStyle(e);
    const base = parseFloat(p.fontSize), size = parseFloat(s.fontSize);
    if (size < base * 1.5 || (e.textContent ?? '').trim().length > 3) return null;
    const b = metrics(p, base), normal = b.up + b.down, lh = parseFloat(p.lineHeight) || normal;
    const n = Math.max(2, Math.round(1 + (metrics(s, size).cap - b.cap) / normal));
    const px = (100 * ((n - 1) * lh + b.cap)) / metrics(s, 100).cap, f = metrics(s, px);
    const want = (n - 1) * lh + (lh - normal) / 2 + b.up, got = (n * lh - f.up - f.down) / 2 + f.up, top = want - got;
    // the text beside it starts where the book had it, or its lines would break elsewhere
    const side = parseFloat(s.marginRight) + e.getBoundingClientRect().width * (1 - px / size);
    return { 'font-size': `${px}px`, 'line-height': `${n * lh}px`, 'margin-top': `${top}px`, 'margin-bottom': `${-top}px`, 'margin-right': `${side}px`, height: 'auto', 'padding-top': '0', 'padding-bottom': '0' };
  });
  caps.forEach((e, i) => { const f = fits[i]; if (!f) return; e.dataset.cap = '1'; for (const [k, v] of Object.entries(f)) e.style.setProperty(k, v, 'important'); });
}
