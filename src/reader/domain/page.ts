/** An EPUB's own pages, as src-tauri/src/epub.rs saves them. A text holds \u0001 where a word of the book starts and
 * \u0002 where something that is no word does (an ornament, a printed page's number). */
export type PNode = string | [tag: string, attrs: 0 | Attrs, ...kids: PNode[]];
export type Attrs = Record<string, string | boolean>;
export type Section = { file: string; at: number; n: number; sheets: number[]; attrs: Attrs; kids: PNode[] };
export type Doc = { v: number; words: number; sheets: { dir: string; css: string }[]; sections: Section[]; files: Record<string, string> };
/** Which heard words are the book's: [word here, word of the book, how many in a row]. */
export type Runs = [number, number, number][];

/** Heard word for each word of the book, -1 where the audio skips it. */
export function heardOf(doc: Pick<Doc, 'words'>, runs: Runs): Int32Array {
  const out = new Int32Array(doc.words).fill(-1);
  for (const [a, b, n] of runs) for (let k = 0; k < n; k++) out[b + k] = a + k;
  return out;
}

/** What a text is made of: a word of the book (or a piece of one: a drop cap is cut from its word), or what stands
 * between words. */
export type Piece = { text: string; word: number };

/** Cuts a text into pieces. `at` is the next word of the book, `open` the word a text before this one may have left
 * unfinished (-1 when none). */
export function pieces(text: string, at: number, open: number): { out: Piece[]; at: number; open: number } {
  const out: Piece[] = [];
  const put = (t: string, word: number) => { if (t) out.push({ text: t, word }); };
  for (const part of text.split(/(?=[\u0001\u0002])/)) {
    const mark = part[0];
    if (mark === '\u0001') open = at++;
    else if (mark === '\u0002') open = -1;
    const t = mark === '\u0001' || mark === '\u0002' ? part.slice(1) : part;
    if (open < 0) { put(t, -1); continue; }
    // the space after a word is not the word's: it must not glow, and the line may end there
    const word = t.trimEnd();
    put(word, open);
    put(t.slice(word.length), -1);
  }
  return { out, at, open };
}

/** One element of the page to draw, its words already numbered as heard. */
export type Draw =
  | { k: 'text'; pieces: Piece[] }
  | { k: 'el'; id: string; tag: string; attrs: Attrs; kids: Draw[] }
  /** words heard that the book doesn't have (an intro, a correction) */
  | { k: 'extra'; id: string; from: number; to: number };
export type DrawSection = { id: number; attrs: Attrs; sheets: number[]; kids: Draw[] };

/** Tags that can hold running text next to blocks: what the reader says besides the book goes after one of the others. */
const CROWDED = new Set(['li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'table', 'caption', 'figcaption', 'figure', 'ul', 'ol', 'dl']);
const INLINE = new Set('a abbr acronym b bdi bdo big br cite code data del dfn em font i img ins kbd mark q rb rp rt ruby s samp small span strike strong sub sup time tt u var wbr'.split(' '));

/** A heading the reader never says aloud still stands over its text; more words than this in a row are a part the audio
 * skips (a licence, a list of contents). */
const UNSAID = 40;

/** The part of the book that belongs to the heard words [from, to): whole paragraphs, so one that a part's edge cuts shows
 * in both. Parts the audio skips are left out; an unread heading, pictures and ornaments stay with the paragraph they stand before. */
export function drawPart(doc: Doc, heard: Int32Array, from: number, to: number): DrawSection[] {
  const out: DrawSection[] = [];
  let at = 0, open = -1;
  /** hit: heard in this part; far: heard, but in another one */
  type Flag = { hit: boolean; far: boolean; words: number };

  const walk = (n: PNode, id: string): [Draw, Flag] => {
    if (typeof n === 'string') {
      const r = pieces(n, at, open);
      at = r.at; open = r.open;
      const f: Flag = { hit: false, far: false, words: 0 };
      const ps = r.out.map((p) => {
        if (p.word < 0) return p;
        f.words++;
        const w = heard[p.word];
        if (w >= from && w < to) f.hit = true; else if (w >= 0) f.far = true;
        return { text: p.text, word: w };
      });
      return [{ k: 'text', pieces: ps }, f];
    }
    const [tag, attrs, ...kids] = n;
    const f: Flag = { hit: false, far: false, words: 0 };
    const got = kids.map((k, i) => walk(k, `${id}.${i}`));
    for (const [, g] of got) { f.hit ||= g.hit; f.far ||= g.far; f.words += g.words; }
    // a line of text is kept or left out whole; only a box of paragraphs is thinned
    const box = kids.some((k) => typeof k !== 'string' && !INLINE.has(k[0]));
    return [{ k: 'el', id, tag, attrs: attrs || {}, kids: box ? thin(got) : got.map((g) => g[0]) }, f];
  };
  const thin = (got: [Draw, Flag][]): Draw[] => {
    const res: Draw[] = [];
    // wait: what has no heard word since the last paragraph kept; tail: how much of it, without words, belongs to that one
    let wait: Draw[] = [], unsaid = 0, tail = 0, last = false;
    for (const [d, f] of got) {
      if (f.hit) { res.push(...(unsaid > UNSAID ? [] : wait), d); wait = []; unsaid = tail = 0; last = true; continue; }
      // another part's paragraph ends what waits, however short it is
      if (f.far) { if (last) res.push(...wait.slice(0, tail)); wait = []; unsaid = tail = 0; last = false; continue; }
      wait.push(d);
      if (!f.words && !unsaid) tail = wait.length;
      unsaid += f.words;
      // too much to be a heading: it goes, and what stands after it may still open the next paragraph
      if (unsaid > UNSAID) { if (last) res.push(...wait.slice(0, tail)); wait = []; unsaid = tail = 0; last = false; }
    }
    if (last) res.push(...wait.slice(0, tail));
    return res;
  };

  doc.sections.forEach((s, i) => {
    at = s.at; open = -1;
    if (!s.n) return;
    // most of a book is not this part: skip a page none of whose words are in it
    let hit = false;
    for (let y = s.at; y < s.at + s.n && !hit; y++) hit = heard[y] >= from && heard[y] < to;
    if (!hit) return;
    out.push({ id: i, attrs: s.attrs, sheets: s.sheets, kids: thin(s.kids.map((k, j) => walk(k, `${i}.${j}`))) });
  });

  // every heard word must be on the page, or the glow would be lost: the ones drawn, then the ones the book doesn't have
  const seen = new Set<number>();
  const note = (d: Draw) => { if (d.k === 'text') d.pieces.forEach((p) => { if (p.word >= 0) seen.add(p.word); }); else if (d.k === 'el') d.kids.forEach(note); };
  out.forEach((s) => s.kids.forEach(note));
  const extras: [number, number][] = [];
  for (let w = from; w < to; w++) {
    if (seen.has(w)) continue;
    const l = extras[extras.length - 1];
    if (l && l[1] === w) l[1] = w + 1; else extras.push([w, w + 1]);
  }
  for (const [a, b] of extras) addExtra(out, a, b);
  return out;
}

/** Puts heard words the book lacks after the paragraph that holds the word before them, or at the very start. */
function addExtra(out: DrawSection[], from: number, to: number) {
  const extra: Draw = { k: 'extra', id: `x${from}`, from, to };
  const holds = (d: Draw): boolean => (d.k === 'text' ? from > 0 && d.pieces.some((p) => p.word === from - 1) : d.k === 'el' ? d.kids.some(holds) : d.to === from);
  for (const s of out) {
    let kids = s.kids, i = kids.findIndex(holds);
    if (i < 0) continue;
    for (;;) {
      const d = kids[i];
      const boxed = d.k === 'el' && !CROWDED.has(d.tag) && d.kids.some((k) => k.k === 'el' && !INLINE.has(k.tag));
      const j = boxed ? d.kids.findIndex(holds) : -1;
      if (j < 0 || (d.k === 'el' && d.kids[j].k === 'text')) break;
      kids = (d as { kids: Draw[] }).kids; i = j;
    }
    kids.splice(i + 1, 0, extra);
    return;
  }
  if (out.length) out[0].kids.unshift(extra);
  else out.push({ id: -1, attrs: {}, sheets: [], kids: [extra] });
}

/** Where word `i` is in the printed book: its page's name. */
export function pageAt(pages: [number, string][] | undefined, i: number): string {
  if (!pages?.length) return '';
  let lo = 0, hi = pages.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (pages[m][0] <= i) { k = m; lo = m + 1; } else hi = m - 1; }
  return k < 0 ? '' : pages[k][1];
}

/** The book's last numbered page, or '' (pages after it can have names of their own: "A1", "xii"). */
export const lastPage = (pages: [number, string][] | undefined): string => pages?.findLast(([, name]) => /^\d+$/.test(name))?.[1] ?? '';
