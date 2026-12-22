import { useEffect, useState } from 'react';
import { coverUrl, type Book } from './api';

const tone = (b: Book) => `var(--color-${b.tone || 'info'})`;
const seen = new Map<string, string>();

/** The cover's own color, lifted so a faint wash of it still shows on black. Read once per image. */
function colorOf(img: HTMLImageElement): string {
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return '';
  g.drawImage(img, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data;
  let r = 0, gr = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    // colorful, lit pixels lead: a black or gray margin would wash everything gray
    const w = mx < 40 ? 0 : ((mx - mn) / mx) ** 2 * (mx / 255) + 0.02;
    r += d[i] * w; gr += d[i + 1] * w; b += d[i + 2] * w; n += w;
  }
  if (!n) return '';
  const k = 255 / Math.max(r / n, gr / n, b / n, 1);
  return `rgb(${Math.round((r / n) * k)} ${Math.round((gr / n) * k)} ${Math.round((b / n) * k)})`;
}

/** The book's color: read from its cover image, else its generated cover's tone. */
export function useBookColor(dir: string, b: Book | undefined): string {
  const url = b ? coverUrl(dir, b) : '';
  const [c, setC] = useState(() => seen.get(url) ?? '');
  useEffect(() => {
    if (!url) { setC(''); return; }
    if (seen.has(url)) { setC(seen.get(url)!); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      let v = '';
      try { v = colorOf(img); } catch { /* a cover served without CORS taints the canvas: keep the tone */ }
      seen.set(url, v);
      setC(v);
    };
    img.src = url;
  }, [url]);
  return !b ? 'var(--color-accent)' : c || tone(b);
}

const shortAuthor = (a: string) => a.split(/\s+/).filter(Boolean).pop() ?? '';

/** The cover image, or a generated one (tone, mark, title, author) for books without one. */
export function Cover({ b, dir, className = '' }: { b: Book; dir: string; className?: string }) {
  const url = coverUrl(dir, b);
  if (url) return <img className={`cover ${className}`} src={url} alt="" draggable={false} />;
  return (
    <span className={`gen ${className}`} style={{ '--tone': tone(b) } as React.CSSProperties} aria-hidden="true">
      <i></i><span>{b.title.replace(/^[\d\s.\-–—:]+(?=\p{L})/u, '')}</span><span>{shortAuthor(b.author)}</span>
    </span>
  );
}
