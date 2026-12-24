import type { Attrs, Doc, PNode } from './domain/page';
import { declare, fontName, selector } from './domain/pageCss';

/** The class that stands for a style written on an element ("style=…"). */
export type Inline = Map<string, string>;
export type BookCss = { sheet: CSSStyleSheet; root: (sheets: number[]) => string; inline: Inline };

/** The book's style sheets, cleaned and kept inside the Book page. The browser reads them, so only what it understood is
 * passed on; nothing is ever loaded but the book's own fonts (`url` gives a saved file's address). */
export function bookCss(doc: Doc, url: (file: string) => string): BookCss {
  const parsed = doc.sheets.map((s) => {
    const sheet = new CSSStyleSheet({ baseURL: `http://book.invalid/${s.dir.split('/').map(encodeURIComponent).join('/')}` });
    try { sheet.replaceSync(s.css.replace(/@import[^;]*;/g, '')); } catch { /* a sheet the browser refuses is left out */ }
    return { dir: s.dir, sheet };
  });
  const fonts = new Set<string>(), faces: string[] = [];
  for (const { dir, sheet } of parsed) {
    for (const r of sheet.cssRules) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      const file = [...r.style.getPropertyValue('src').matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => doc.files[inBook(m[1], dir)]).find(Boolean);
      const family = r.style.getPropertyValue('font-family');
      if (!file || !family) continue;
      fonts.add(family.trim().replace(/^["']|["']$/g, '').toLowerCase());
      const more = ['font-weight', 'font-style', 'unicode-range'].map((p) => [p, r.style.getPropertyValue(p)]).filter(([, v]) => v).map(([p, v]) => `${p}: ${v};`).join(' ');
      faces.push(`@font-face { font-family: "${fontName(family)}"; src: url("${url(file)}"); font-display: block; ${more} }`);
    }
  }

  const body = (style: CSSStyleDeclaration) => {
    const out: string[] = [];
    for (let i = 0; i < style.length; i++) {
      const p = style[i], v = declare(p, style.getPropertyValue(p), fonts);
      if (v !== null) out.push(`${p}: ${v}${style.getPropertyPriority(p) ? ' !important' : ''};`);
    }
    return out.join(' ');
  };
  const rules = (list: CSSRuleList, root: string): string[] => [...list].flatMap((r) => {
    if (r instanceof CSSStyleRule) { const b = body(r.style); return b ? [`${selector(r.selectorText, root)} { ${b} }`] : []; }
    if (r instanceof CSSMediaRule) return matchMedia(r.conditionText).matches ? rules(r.cssRules, root) : [];
    if (r instanceof CSSSupportsRule) return CSS.supports(r.conditionText) ? rules(r.cssRules, root) : [];
    return [];
  });

  // pages with the same sheets share a root class; most books have one or two sets
  const sets = new Map<string, string>();
  const root = (sheets: number[]) => sets.get(sheets.join()) ?? '';
  const css: string[] = [...faces];
  const inline: Inline = new Map();
  const probe = document.createElement('i');
  const styles = (a: 0 | Attrs) => {
    const s = a && a.style;
    if (typeof s !== 'string' || inline.has(s)) return;
    probe.style.cssText = s;
    const b = body(probe.style), name = b ? `bk-i${inline.size}` : '';
    inline.set(s, name);
    // three times the class: a style on the element wins over the sheets, as in a browser
    if (b) css.push(`.bk-page .${name}.${name}.${name}.${name} { ${b} }`);
  };
  const walk = (n: PNode) => { if (typeof n !== 'string') { styles(n[1]); for (let i = 2; i < n.length; i++) walk(n[i] as PNode); } };
  for (const s of doc.sections) {
    const k = s.sheets.join();
    if (!sets.has(k)) {
      sets.set(k, `bk-s${sets.size}`);
      for (const i of s.sheets) css.push(...rules(parsed[i].sheet.cssRules, `.${sets.get(k)}`));
    }
    styles(s.attrs);
    s.kids.forEach(walk);
  }
  const sheet = new CSSStyleSheet();
  // one rule at a time: a rule the browser refuses must not take the rest with it
  for (const r of css) { try { sheet.insertRule(r, sheet.cssRules.length); } catch { /* left out */ } }
  return { sheet, root, inline };
}

/** A sheet's link as a path inside the EPUB. The browser may have made it absolute already. */
function inBook(href: string, dir: string): string {
  try { const u = new URL(href, `http://book.invalid/${dir}`); return u.host === 'book.invalid' ? decodeURIComponent(u.pathname.slice(1)) : ''; } catch { return ''; }
}
