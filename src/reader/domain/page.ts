/** An EPUB's own pages, as src-tauri/src/epub.rs saves them. A text holds \u0001 where a word of the book starts and
 * \u0002 where something that is no word does (an ornament, a printed page's number, a note's number). An element can say
 * `ref` (a note's number in the text: which note), `frame` (what the book put around one), `note` (a paragraph of that
 * note) and `back` (the note's own number, or its arrow back). */
export type PNode = string | [tag: string, attrs: 0 | Attrs, ...kids: PNode[]];
export type Attrs = Record<string, string | boolean | number>;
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
 * in both. Parts the audio skips are left out; an unread heading, pictures and ornaments stay with the paragraph they stand before.
 * Notes are not on the page (their numbers open them); one that is read aloud stands after the paragraph it is heard in. */
export function drawPart(doc: Doc, heard: Int32Array, from: number, to: number): DrawSection[] {
  const out: DrawSection[] = [];
  let at = 0, open = -1;
  /** hit: heard in this part; far: heard, but in another one */
  type Flag = { hit: boolean; far: boolean; words: number };
  /** notes heard in this part, with the first word of theirs in it */
  const told: { from: number; d: Draw }[] = [];

  /** null: a note, or a box of nothing but notes */
  const walk = (n: PNode, id: string): [Draw | null, Flag] => {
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
    const was = open, got = kids.map((k, i) => walk(k, `${id}.${i}`));
    // a note's number stands inside its word: in "word¹." the dot is the word's
    if (attrs && (attrs.ref !== undefined || attrs.frame)) open = was;
    for (const [, g] of got) { f.hit ||= g.hit; f.far ||= g.far; f.words += g.words; }
    if (attrs && attrs.note !== undefined) {
      const d = alone({ k: 'el', id, tag, attrs, kids: got.flatMap((g) => g[0] ?? []) });
      if (f.hit) told.push({ from: Math.min(...wordsOf(d).filter((w) => w >= from && w < to)), d });
      return [null, { hit: false, far: false, words: 0 }];
    }
    if (got.some((g) => !g[0]) && !f.hit && !f.far) return [null, { hit: false, far: false, words: 0 }];
    // a line of text is kept or left out whole; only a box of paragraphs is thinned
    const box = kids.some((k) => typeof k !== 'string' && !INLINE.has(k[0]));
    return [{ k: 'el', id, tag, attrs: attrs || {}, kids: box ? thin(got) : got.flatMap((g) => g[0] ?? []) }, f];
  };
  const thin = (got: [Draw | null, Flag][]): Draw[] => {
    const res: Draw[] = [];
    // wait: what has no heard word since the last paragraph kept; tail: how much of it, without words, belongs to that one
    let wait: Draw[] = [], unsaid = 0, tail = 0, last = false;
    for (const [d, f] of got) {
      if (!d) {
        // the rule a book draws over its notes goes with them
        while (wait.length && isRule(wait[wait.length - 1])) wait.pop();
        tail = Math.min(tail, wait.length);
        continue;
      }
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
    const kids = thin(s.kids.map((k, j) => walk(k, `${i}.${j}`)));
    if (kids.length) out.push({ id: i, attrs: s.attrs, sheets: s.sheets, kids });
  });

  // every heard word must be on the page, or the glow would be lost: the ones drawn, then the notes and the ones the book
  // doesn't have
  const seen = new Set([...out.flatMap((s) => s.kids), ...told.map((x) => x.d)].flatMap(wordsOf));
  const extras: [number, number][] = [];
  for (let w = from; w < to; w++) {
    if (seen.has(w)) continue;
    const l = extras[extras.length - 1];
    if (l && l[1] === w) l[1] = w + 1; else extras.push([w, w + 1]);
  }
  const added = new Set<Draw>();
  const add = [...told, ...extras.map(([a, b]) => ({ from: a, d: { k: 'extra', id: `x${a}`, from: a, to: b } as Draw }))];
  for (const { from, d } of add.sort((x, y) => x.from - y.from)) { put(out, from, d, added); added.add(d); }
  return out;
}

const wordsOf = (d: Draw): number[] => (d.k === 'text' ? d.pieces.flatMap((p) => (p.word >= 0 ? p.word : [])) : d.k === 'el' ? d.kids.flatMap(wordsOf) : []);
const isRule = (d: Draw): boolean => (d.k === 'text' ? !d.pieces.some((p) => p.text.trim()) : d.k === 'el' && d.tag === 'hr');

/** A note taken out of its list, table or line stands as a paragraph of its own. */
function alone(d: Draw & { k: 'el' }): Draw {
  const cells = d.tag === 'tr' ? d.kids.map((k): Draw => (k.k === 'el' ? { ...k, tag: 'span' } : k)) : d.kids;
  return { ...d, tag: CROWDED.has(d.tag) || INLINE.has(d.tag) ? 'div' : d.tag, kids: cells };
}

/** Puts what is heard from word `from` on, and has no place in the text, after the paragraph that holds the word before it, or
 * at the very start. `added`: what was put this way before. */
function put(out: DrawSection[], from: number, extra: Draw, added: Set<Draw>) {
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
    // a second note of one paragraph goes after the first
    while (i + 1 < kids.length && added.has(kids[i + 1])) i++;
    kids.splice(i + 1, 0, extra);
    return;
  }
  if (out.length) out[0].kids.unshift(extra);
  else out.push({ id: -1, attrs: {}, sheets: [], kids: [extra] });
}

/** The printed book's pages: the word each starts at, and its name. */
export type Pages = [number, string][];

/** Where word `i` is in the printed book: its page's name. */
export function pageAt(pages: Pages | undefined, i: number): string {
  if (!pages?.length) return '';
  let lo = 0, hi = pages.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (pages[m][0] <= i) { k = m; lo = m + 1; } else hi = m - 1; }
  return k < 0 ? '' : pages[k][1];
}

/** The book's last numbered page, or '' (pages after it can have names of their own: "A1", "xii"). */
export const lastPage = (pages: Pages | undefined): string => pages?.findLast(([, name]) => NUMBER.test(name))?.[1] ?? '';
const NUMBER = /^\d+$/;

/** The names of the first and last page you can go to: the numbered ones when the book has any. */
export function pageRange(pages: Pages): [string, string] {
  const last = lastPage(pages);
  return last ? [pages.find(([, name]) => NUMBER.test(name))![1], last] : [pages[0]?.[1] ?? '', pages[pages.length - 1]?.[1] ?? ''];
}

/** Which page a typed name means, or -1. A number between the first and last page that has nothing in the audio (a blank page, a
 * plate) means the nearest one before it. */
export function findPage(pages: Pages, typed: string): number {
  const name = typed.trim().toLowerCase();
  const same = pages.findIndex((p) => p[1].toLowerCase() === name);
  if (same >= 0 || !NUMBER.test(name)) return same;
  const n = +name, [first, last] = pageRange(pages);
  if (!NUMBER.test(last) || n < +first || n > +last) return -1;
  let best = -1;
  pages.forEach(([, p], k) => { if (NUMBER.test(p) && +p <= n && (best < 0 || +p > +pages[best][1])) best = k; });
  return best;
}

/** What a note's popup shows of a paragraph: text, an element of a line, a picture, or the number of another note. */
export type Rich = string | { tag: string; kids: Rich[] } | { src: string; alt: string } | { ref: number; label: string };

/** Elements of a line that mean something without the book's own styles. */
const TELLS = new Set('b bdi bdo br cite code del dfn em i ins kbd q s samp small strong sub sup u var'.split(' '));
const plainText = (n: PNode): string => (typeof n === 'string' ? n.replace(/[\u0001\u0002]/g, '') : (n.slice(2) as PNode[]).map(plainText).join(''));

/** A note's number as its name: "[1]" and "Note 1" are note 1. */
export const noteName = (label: string) => label.trim().replace(/^(foot|end)?note\s+(?=\S)/i, '').replace(/^[[(]\s*(.+?)\s*[\])]$/, '$1');

/** Note `k` as paragraphs, without its own number and its way back. */
export function noteOf(doc: Doc, k: number): Rich[][] {
  const out: Rich[][] = [];
  let own = '';
  const end = () => { if (out[out.length - 1]?.length !== 0) out.push([]); };
  const add = (to: Rich[], x: Rich) => {
    const l = to.length - 1;
    if (typeof x !== 'string') to.push(x);
    else if (typeof to[l] === 'string') to[l] = (to[l] + x).replace(/\s+/g, ' ');
    else if (x) to.push(x.replace(/\s+/g, ' '));
  };
  /** `line`: the element of a line the text is in; none = the paragraph itself */
  const walk = (n: PNode, line?: Rich[]) => {
    const to = line ?? out[out.length - 1];
    if (typeof n === 'string') { add(to, plainText(n)); return; }
    const [tag, a, ...kids] = n;
    if (a && a.back) { own ||= noteName(plainText(n)); return; }
    if (a && String(a.type ?? '').includes('pagebreak')) return;
    if (a && a.ref !== undefined) { add(to, { ref: Number(a.ref), label: plainText(n).trim() }); return; }
    if (tag === 'img') { add(to, { src: String((a && a.src) || ''), alt: String((a && a.alt) || '') }); return; }
    if (tag === 'hr') { if (!line) end(); return; }
    // the number of a note is raised by our own style
    if (INLINE.has(tag) && TELLS.has(tag) && !(a && a.frame)) {
      const inside: Rich[] = [];
      kids.forEach((x) => walk(x, inside));
      if (inside.length || tag === 'br') add(to, { tag, kids: inside });
      return;
    }
    if (INLINE.has(tag)) { kids.forEach((x) => walk(x, line)); return; }
    // the cells of a row stand in one line
    if (tag === 'td' || tag === 'th') { kids.forEach((x) => walk(x, line ?? out[out.length - 1])); add(line ?? out[out.length - 1], ' '); return; }
    if (!line) end();
    kids.forEach((x) => walk(x, line));
    if (!line) end();
  };
  const find = (n: PNode) => {
    if (typeof n === 'string') return;
    if (n[1] && n[1].note === k) { end(); walk(n); end(); return; }
    for (let i = 2; i < n.length; i++) find(n[i] as PNode);
  };
  doc.sections.forEach((s) => s.kids.forEach(find));

  const blank = (x: Rich): boolean => (typeof x === 'string' ? !x.trim() : 'kids' in x && x.kids.every(blank));
  const paras = out.filter((p) => !p.every(blank));
  const first = paras[0];
  if (first) {
    // what is left of the note's own number: "[1] Text", "1. Text" without its link
    const label = own || numberOf(doc, k);
    let t = typeof first[0] === 'string' ? first[0].trimStart() : '';
    if (own) t = t.replace(/^(\[\s*\]|\(\s*\))/, '').replace(/^[\s.:)\]]+/, '');
    else if (label && t.startsWith(label)) t = t.slice(label.length).match(/^[\s.:)\]]+(.*)$/s)?.[1] ?? t;
    if (typeof first[0] === 'string') { if (t) first[0] = t; else first.shift(); }
  }
  for (const p of paras) {
    const l = p.length - 1, t = p[l];
    if (typeof t === 'string') { if (t.trim()) p[l] = t.trimEnd(); else p.pop(); }
  }
  return paras;
}

/** The number that opens note `k` in the text. */
function numberOf(doc: Doc, k: number): string {
  const find = (n: PNode): string => {
    if (typeof n === 'string') return '';
    if (n[1] && n[1].ref === k) return noteName(plainText(n));
    for (let i = 2; i < n.length; i++) { const r = find(n[i] as PNode); if (r) return r; }
    return '';
  };
  for (const s of doc.sections) for (const x of s.kids) { const r = find(x); if (r) return r; }
  return '';
}
