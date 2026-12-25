import type { RawWord } from '../../shared/api';

/** One word as the reader shows it. */
export type W = { w: string; t: number; e: number; v: number; s: number; nm: boolean; neg: boolean; line: number; said?: true };
/** One line: voice, indent (0-2), words [from, to), start time, whether it shows the voice label. For the Paragraphs
 * layout: whether a paragraph starts at it, and whether that one shows its voice. `said`: what only the audio says, inside a
 * sentence of the book ('in') or on its own ('own'); `saidStart`: the first line of it. */
export type Line = { v: number; ind: number; from: number; to: number; t0: number; label: boolean; para: boolean; paraLabel: boolean; said?: 'in' | 'own'; saidStart?: true };

const NEG = new Set([
  'not', 'never', 'no', 'nor', 'neither', 'none', 'nobody', 'nothing', 'nowhere', 'seldom', 'hardly', 'rarely',
  'barely', 'scarcely', 'without', 'cannot',
  'não', 'nunca', 'jamais', 'nem', 'nenhum', 'nenhuma', 'ninguém', 'nada', 'sem',
]);
/** Words that open a clause: a line may break before them. */
const CLAUSE = new Set([
  'because', 'but', 'although', 'though', 'while', 'whereas', 'unless', 'since', 'which', 'who', 'whom', 'whose',
  'where', 'when', 'if', 'until', 'yet', 'so', 'and', 'or', 'that',
  'porque', 'mas', 'embora', 'enquanto', 'que', 'quando', 'se', 'onde', 'pois', 'porém', 'contudo', 'e', 'ou',
]);
/** Weak openers break only on a longer line. */
const WEAK = new Set(['and', 'or', 'that', 'so', 'e', 'ou', 'que', 'se']);

/** Capitalized mid-sentence but not names: titles and transcripts capitalize these. */
const NOT_NAMES = new Set(['the', 'a', 'an', 'to', 'of', 'in', 'on', 'by', 'and', 'or', 'for', 'with', 'at', 'from', 'one', 'two', 'three', 'four', 'five', 'section', 'sections', 'chapter', 'part', 'book', 'adventure', 'adventures', 'mr', 'mrs', 'miss', 'sir', 'dr', 'o', 'os', 'as', 'um', 'uma', 'de', 'da', 'do', 'capítulo', 'parte']);

const bare = (w: string) => w.replace(/^[“"‘'(\[¿¡—-]+/, '').replace(/[.,;:!?…”"’')\]—-]+$/, '');
const ends = (w: string) => /[.?!…][”"’')\]]*$/.test(w);
const pause = (w: string) => /[,;:—][”"’')\]]*$/.test(w);
const isNeg = (w: string) => { const b = bare(w).toLowerCase(); return NEG.has(b) || /n['’]t$/.test(b); };

/** Whether the sentence starting at word i opens a paragraph `n` words after the last one did. The audio has no
 * paragraphs, so: another voice, another speaker's quote, a long breath, or a paragraph grown too long to find your
 * place in. A voice that changes inside a sentence ("Stop," she said, "now.") doesn't cut it in two. The breath is
 * measured between word starts, because the engine stretches a word's end to the next word. */
function opensPara(raw: RawWord[], i: number, n: number): boolean {
  if (!ends(raw[i - 1][0]) && raw[i][1] - raw[i - 1][2] <= 1.6) return false;
  if (raw[i][3] !== raw[i - 1][3]) return true;
  if (/["”]$/.test(raw[i - 1][0]) && /^["“]/.test(raw[i][0])) return true;
  const breath = raw[i][1] - raw[i - 1][1] - 0.07 * raw[i - 1][0].length;
  return (n >= 25 && breath >= 0.7) || (n >= 70 && breath >= 0.45) || n >= 120;
}

/** The words the audio says and the book's text doesn't hold: those outside `runs`, the book's own of `n` words. */
export function audioOnly(runs: [number, number, number][] | undefined, n: number): [number, number][] {
  const out: [number, number][] = [];
  if (!runs?.length) return out;
  let at = 0;
  for (const [from, , len] of runs) { if (from > at) out.push([at, from]); at = Math.max(at, from + len); }
  if (at < n) out.push([at, n]);
  return out;
}

type State = { n: number; sn: number; sentStart: boolean; lineLen: number; prevEndedPause: boolean; para: number };
export type Shaped = { words: W[]; lines: Line[]; st?: State };

/** Lays the transcript out like code: a sentence per statement, clauses stepped in, one idea per line.
 * Given the last result for the start of the same raw words, it shapes only the words added since (owner, 2026-12-22:
 * reshaping all of Dune's 175k words froze the reader each time a piece landed). Old words and lines stay the same
 * objects, so the part on screen can skip its re-render; only the last line, which may grow, is a new object.
 * `paras`: the words the book's own paragraphs start at, when the book text has them. `said`: see audioOnly. */
export function shape(raw: RawWord[], prev?: Shaped, paras?: Set<number>, said: [number, number][] = []): Shaped {
  // before the book's first paragraph (an audiobook's intro) and in very long ones, breaths open them as without a book
  const firstPara = paras?.size ? Math.min(...paras) : Infinity;
  const resume = !!prev?.st && prev.st.n > 0 && prev.st.n <= raw.length;
  const start = resume ? prev!.st!.n : 0;
  const words: W[] = resume ? prev!.words.slice() : [];
  const lines: Line[] = resume ? prev!.lines.slice() : [];
  // para: the word the open paragraph starts at
  let { sn, sentStart, lineLen, prevEndedPause, para } = resume ? prev!.st! : { sn: 0, sentStart: true, lineLen: 0, prevEndedPause: false, para: 0 };
  let cur: Line | null = null;
  if (resume && lines.length) { cur = { ...lines[lines.length - 1] }; lines[lines.length - 1] = cur; }

  let at = 0;
  while (at < said.length && said[at][1] <= start) at++;
  // whole sentences, or a long stretch, stand on their own; a few words ("to you") stay in the sentence they are said in
  const kind = ([a, b]: [number, number]) => ((!a || ends(raw[a - 1][0])) && (b >= raw.length || ends(raw[b - 1][0])) || b - a >= 12 ? 'own' as const : 'in' as const);

  const open = (i: number, v: number, ind: number, bookPara = false) => {
    if (cur) cur.to = i;
    const prev = cur;
    const label = !prev || prev.v !== v;
    const newPara = !prev || bookPara || (sentStart && (i < firstPara || i - para > 400) && opensPara(raw, i, i - para));
    const paraLabel = newPara && (!prev || raw[para][3] !== v);
    if (newPara) para = i;
    cur = { v, ind, from: i, to: i, t0: raw[i][1], label, para: newPara, paraLabel };
    const s = said[at];
    if (s && s[0] <= i) { cur.said = kind(s); if (s[0] === i) cur.saidStart = true; }
    lines.push(cur);
    lineLen = 0;
  };

  for (let i = start; i < raw.length; i++) {
    const [text, t, e, v] = raw[i];
    const b = bare(text);
    const low = b.toLowerCase();
    const prev = i > 0 ? raw[i - 1] : null;
    const gap = prev ? t - prev[2] : 0;
    const voiceChange = !!cur && cur.v !== v;
    let edge = false, own = false;
    if (at < said.length && said[at][1] === i) { edge = true; own = kind(said[at]) === 'own'; at++; }
    if (at < said.length && said[at][0] === i) { edge = true; own ||= kind(said[at]) === 'own'; }
    const bookPara = own || (i >= firstPara && !!paras?.has(i));
    if (voiceChange || gap > 1.6 || bookPara) {
      if (!sentStart) { sn++; sentStart = true; }
    }
    if (!cur || voiceChange || sentStart || edge) {
      open(i, v, 0, bookPara);
    } else {
      const strong = CLAUSE.has(low) && !WEAK.has(low);
      const breakHere =
        (prevEndedPause && lineLen >= 2) ||
        (strong && lineLen >= 3) ||
        (CLAUSE.has(low) && lineLen >= 5) ||
        lineLen >= 9;
      if (breakHere) {
        const pInd = (cur as Line).ind;
        open(i, v, prevEndedPause ? Math.max(1, pInd) : Math.min(pInd + 1, 2));
        if (prevEndedPause && pInd === 0) (cur as unknown as Line).ind = 1;
      }
    }
    const nm = !sentStart && /^[A-ZÀ-Þ]/.test(b) && b !== 'I' && !/^I['’]/.test(b) && b.length > 1 && !NOT_NAMES.has(low);
    words.push({ w: text, t, e, v, s: sn, nm, neg: isNeg(text), line: lines.length - 1, ...(said[at]?.[0] <= i ? { said: true as const } : null) });
    lineLen++;
    sentStart = false;
    prevEndedPause = pause(text);
    if (ends(text)) { sn++; sentStart = true; prevEndedPause = false; }
  }
  if (cur) (cur as Line).to = raw.length;
  // a name runs on across "Sherlock Holmes": a capitalized word right after a name is part of it, even at a sentence start
  for (let i = Math.max(1, start); i < words.length; i++) {
    const b = bare(words[i].w);
    if (words[i - 1].nm && /^[A-ZÀ-Þ]/.test(b) && !NOT_NAMES.has(b.toLowerCase()) && words[i - 1].line === words[i].line) words[i].nm = true;
  }
  return { words, lines, st: { n: raw.length, sn, sentStart, lineLen, prevEndedPause, para } };
}

/** Index of the last word that started at or before t (binary search), -1 before the first. */
export function wordAt(words: { t: number }[], t: number): number {
  let lo = 0, hi = words.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** The key letter of a word for One word (Spritz-style table by length), past any opening quote. */
export function orp(w: string): number {
  const lead = (w.match(/^[“"(‘']*/) || [''])[0].length;
  const n = w.slice(lead).replace(/[.,!?;:”")’']+$/, '').length;
  return lead + (n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4);
}
