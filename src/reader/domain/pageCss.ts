/** The rules for a book's own style sheet: which parts shape the page, and how they are kept from touching the app. */

/** What a book may set. Its colors and backgrounds give way to the page color, and nothing may leave its place. */
const KEEP = /^(font(-(style|weight|size|variant.*|stretch|kerning|feature-settings))?|font-family|line-height|letter-spacing|word-spacing|text-(align.*|indent|transform|decoration(-line|-style|-thickness)?|underline-offset|combine-upright|emphasis.*)|white-space.*|text-wrap.*|word-break|overflow-wrap|hyphens|tab-size|vertical-align|float|clear|display|margin.*|padding.*|width|height|(min|max)-(width|height)|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-(width|style))?|border-(collapse|spacing)|caption-side|table-layout|empty-cells|list-style-(type|position)|quotes|content|counter-(reset|increment|set)|box-sizing|object-fit|aspect-ratio|initial-letter|ruby-.*|break-inside|direction|unicode-bidi)$/;
const DISPLAY = /^(block|inline|inline-block|none|list-item|table.*|inline-table|flow-root|ruby.*|contents)$/;

/** Absolute lengths follow the reader's text size: at 16 px, a browser's own size, they are what the book wrote. */
const PX: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, rem: 16 };
const NAMED: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 };
export const scaled = (v: string) =>
  v.replace(/("[^"]*"|'[^']*')|(?<![\w.#-])([+-]?(?:\d+\.?\d*|\.\d+))(px|pt|pc|in|cm|mm|q|rem)\b/gi, (m, quoted, n, u) => (quoted ? m : +n === 0 ? '0' : `calc(${+(+n * PX[u.toLowerCase()]).toFixed(4)} * var(--bk-px))`));

/** One declaration as the page uses it, or null when the book may not set it. `fonts`: the families the book brings. */
export function declare(name: string, value: string, fonts: Set<string>): string | null {
  if (!KEEP.test(name) || /url\(|expression|image\(|element\(/i.test(value)) return null;
  if (name === 'display' && !DISPLAY.test(value)) return null;
  if (name === 'font-family') return families(value, fonts);
  if (name === 'font-size' && NAMED[value]) return scaled(`${NAMED[value]}px`);
  return scaled(value);
}

const bare = (f: string) => f.trim().replace(/^["']|["']$/g, '');
/** A book's own font gets a name of its own, so it never stands in for a font of the app or of the PC. */
export const fontName = (f: string) => `bk ${bare(f).toLowerCase()}`;
const families = (v: string, fonts: Set<string>) => v.split(',').map((f) => (fonts.has(bare(f).toLowerCase()) ? `"${fontName(f)}"` : f.trim())).join(', ');

/** The element a word is drawn in: a tag no book has, so a rule for "span" or "p > b" never meets it. */
export const WORD_TAG = 'x-w';

/** A book's selector for its page in the reader: under `root`, with its class and id names marked as the book's. */
export function selector(sel: string, root: string): string {
  const out: string[] = [];
  // strings and brackets are taken whole, so what is in an attribute's value is never read as a class
  for (const part of sel.match(/\[[^\]]*\]|"[^"]*"|'[^']*'|\\.|[.#][\w\u0080-\uffff-]+(?:\\.[\w-]*)*|::?[\w-]+|[\w\u0080-\uffff-]+(?:\|)?|\*\|?|[\s\S]/g) ?? []) {
    if (/^\[/.test(part)) out.push(attribute(part));
    else if (/^[.#]./.test(part)) out.push(part[0] + 'bk-' + part.slice(1));
    else if (/^(html|body|:root)$/i.test(part)) out.push(`.bk-${part.replace(':', '').toLowerCase().replace('root', 'html')}`);
    // the words' own elements don't count as children
    else if (part === ':first-child') out.push(`:nth-child(1 of :not(${WORD_TAG}))`);
    else if (part === ':last-child') out.push(`:nth-last-child(1 of :not(${WORD_TAG}))`);
    else if (part === '*') out.push(`:where(:not(${WORD_TAG}))`);
    else if (/\|$/.test(part)) continue; // a namespace: "html|p", "*|p"
    else out.push(part);
  }
  return splitList(out.join('')).map((s) => `${root} ${s.trim()}`).join(', ');
}

/** "a, b" at the top level only: the comma inside :is(a, b) stays. */
function splitList(s: string): string[] {
  const out = [''];
  let deep = 0;
  for (const c of s) {
    if (c === '(' || c === '[') deep++;
    if (c === ')' || c === ']') deep--;
    if (c === ',' && !deep) out.push(''); else out[out.length - 1] += c;
  }
  return out;
}

function attribute(a: string): string {
  const m = /^\[\s*([\w|:\\-]+)\s*(?:([~|^$*]?=)\s*("[^"]*"|'[^']*'|[^\]\s]+)\s*([is])?)?\s*\]$/i.exec(a);
  if (!m) return '[bk-none]';
  const [, name, op, raw, flag] = m;
  const n = name.toLowerCase().replace('\\:', '|').replace(':', '|');
  if (/^(epub\|type|type)$/.test(n)) return op ? `[data-type${op}${raw}${flag ? ' ' + flag : ''}]` : '[data-type]';
  if (n === 'class' || n === 'id') {
    const v = raw?.replace(/^["']|["']$/g, '');
    if (!op) return `[${n}*="bk-"]`;
    if (op === '*=' || op === '$=') return `[${n}${op}"${v}"]`;
    return op === '=' && n === 'class' ? v!.split(/\s+/).map((c) => `.bk-${c}`).join('') : `[${n}${op === '^=' ? '^=' : op}"bk-${v}"]`;
  }
  return `[${n.replace(/^(xml\||\*\|)/, '')}${op ? `${op}${raw}` : ''}]`;
}

/** A book's class list for the page. */
export const classes = (v: unknown) => (typeof v === 'string' ? v.split(/\s+/).filter(Boolean).map((c) => `bk-${c}`).join(' ') : '');
