/**
 * Pairs the sentences of two editions of one text: a translation and the original, or two editions in one language
 * (docs/editions.md). Nothing is known of either language. Sentence lengths and the words both texts share (names, numbers,
 * words of common root) give a first pairing; the words that keep turning up in paired sentences then become a small
 * dictionary of this very translation, and the pairing is done again with it.
 */

/** The words [from, to) of a text; `para`: a paragraph starts here. */
export type Sentence = { from: number; to: number; para: boolean };
/** Sentences [a, a + an) of one text say what [b, b + bn) of the other do. an or bn is 0 where one has nothing for it. */
export type Pair = [a: number, an: number, b: number, bn: number];

const ENDS = /[.!?…][)\]"'’”»*]*$|[.!?…]["'’”»)\]]*[—–-]+$/;
/** Words with a dot that end no sentence, in the languages books here come in. */
const SHORT = /^[("'“‘«]*(?:mr|mrs|ms|dr|dra|sr|sra|srta|st|sta|sto|d|dna|prof|gen|col|capt|cap|lt|sgt|rev|hon|esq|jr|no|vol|pp?|m|mm|mme|mlle|etc|vs|cf|ex|exmo|v|s|[a-z])\.$/i;
const MOST = 60;

/** Sentences of a text, from its words as printed. A very long one is cut at a semicolon or colon. */
export function sentencesOf(words: string[], paras: ReadonlySet<number>): Sentence[] {
  const out: Sentence[] = [];
  let from = 0;
  const cut = (to: number) => { if (to > from) out.push({ from, to, para: from === 0 || paras.has(from) }); from = to; };
  for (let i = 0; i < words.length; i++) {
    if (paras.has(i)) cut(i);
    const w = words[i], next = words[i + 1];
    if (ENDS.test(w) && !SHORT.test(w) && !(next && /^[a-zà-ÿ]/.test(next) && !/[.!?…]$/.test(w))) cut(i + 1);
    else if (i - from >= MOST && /[;:]$/.test(w)) cut(i + 1);
  }
  cut(words.length);
  return out;
}

/** A word as compared across languages: no accents, no case, its first letters ("philosophia", "philosophy"). */
const stem = (w: string) => {
  const x = w.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  return x.length < 3 && !/\d/.test(x) ? '' : x.slice(0, 6);
};

type Side = { sents: Sentence[]; len: Float64Array; /** the word numbers of each sentence, each once */ ids: Int32Array[]; count: Int32Array };
function sideOf(words: string[], sents: Sentence[], idOf: Map<string, number>): Side {
  const len = new Float64Array(sents.length), ids = sents.map((s, k) => {
    const set = new Set<number>();
    let n = 0;
    for (let i = s.from; i < s.to; i++) {
      n += words[i].length + 1;
      const x = stem(words[i]);
      if (!x) continue;
      let id = idOf.get(x);
      if (id === undefined) idOf.set(x, id = idOf.size);
      set.add(id);
    }
    len[k] = n;
    return Int32Array.from(set);
  });
  return { sents, len, ids, count: new Int32Array(0) };
}
const countOf = (s: Side, n: number) => { const c = new Int32Array(n); for (const ids of s.ids) for (const id of ids) c[id]++; return c; };

/** About this many characters go together when the two texts are first laid beside each other. */
const BLOCK = 2500;
type Route = { a: Int32Array; b: Int32Array; /** blocks [of A, of B] that tell the same, in order */ path: [number, number][] };

/** Where the two texts run together, roughly: blocks of a page or so with the same rarer words, in the same order. One text may
 * have more before, after or between: a foreword, a second volume, a book heard only in part. */
function routeOf(A: Side, B: Side, n: number): Route {
  const cut = (s: Side) => { const at = [0]; let len = 0; s.len.forEach((x, k) => { len += x; if (len >= BLOCK && k + 1 < s.len.length) { at.push(k + 1); len = 0; } }); at.push(s.len.length); return Int32Array.from(at); };
  const a = cut(A), b = cut(B), na = a.length - 1, nb = b.length - 1;
  const inBlocks = (s: Side, at: Int32Array) => { const m: number[][] = Array.from({ length: n }, () => []); for (let k = 0; k + 1 < at.length; k++) for (let i = at[k]; i < at[k + 1]; i++) for (const id of s.ids[i]) if (m[id].at(-1) !== k) m[id].push(k); return m; };
  const xa = inBlocks(A, a), xb = inBlocks(B, b), like = new Float32Array(na * nb), wa = new Float32Array(na), wb = new Float32Array(nb);
  for (let id = 0; id < n; id++) {
    const p = xa[id], q = xb[id];
    if (!p.length || !q.length || p.length > na / 3 + 1 || q.length > nb / 3 + 1) continue;
    const w = Math.log(1 + na / p.length) * Math.log(1 + nb / q.length);
    for (const i of p) { wa[i] += w; for (const j of q) like[i * nb + j] += w; }
    for (const j of q) wb[j] += w;
  }
  let sum = 0;
  for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) sum += like[i * nb + j] /= Math.sqrt(wa[i] * wb[j]) + 1e-6;
  // two pages taken at random are this much alike; only more than that says something
  const mean = sum / (na * nb), dev = Math.sqrt(like.reduce((s, x) => s + (x - mean) ** 2, 0) / (na * nb)) || 1;
  const score = new Float32Array((na + 1) * (nb + 1)), from = new Uint8Array(score.length), W = nb + 1;
  let top = 0;
  for (let i = 1; i <= na; i++) for (let j = 1; j <= nb; j++) {
    const c = i * W + j, z = Math.min(4, (like[(i - 1) * nb + j - 1] - mean) / dev) - 0.8;
    const d = score[c - W - 1] + z, u = score[c - W] + Math.min(z, 0.5) - 0.3, l = score[c - 1] + Math.min(z, 0.5) - 0.3, best = Math.max(0, d, u, l);
    score[c] = best; from[c] = best === 0 ? 0 : best === d ? 1 : best === u ? 2 : 3;
    if (best > score[top]) top = c;
  }
  const path: [number, number][] = [];
  for (let c = top; from[c]; c -= from[c] === 1 ? W + 1 : from[c] === 2 ? W : 1) path.push([Math.floor(c / W) - 1, (c % W) - 1]);
  return { a, b, path: path.reverse() };
}

/** The band of the other text each sentence is looked for in: around the route, and all that lies before and after it. */
function bandOf(A: Side, B: Side, { a, b, path }: Route) {
  const na = A.sents.length, nb = B.sents.length, lo = new Int32Array(na + 1).fill(nb), hi = new Int32Array(na + 1).fill(0), W = 30;
  if (!path.length) path = [[0, 0], [a.length - 2, b.length - 2]];
  const put = (from: number, to: number, l: number, h: number) => { for (let i = Math.max(0, from); i <= Math.min(na, to); i++) { lo[i] = Math.min(lo[i], Math.max(0, l)); hi[i] = Math.max(hi[i], Math.min(nb, h)); } };
  for (let k = 0; k < path.length; k++) {
    const [i, j] = path[k], [i1, j1] = path[k + 1] ?? path[k];
    put(a[i] - 20, a[i1 + 1] + 20, b[j] - W, b[j1 + 1] + W);
  }
  const [i0, j0] = path[0], [i1, j1] = path[path.length - 1];
  // the stretch before the first page they share, and after the last: beside each other as far as they go
  for (let i = 0; i < a[i0]; i++) put(i, i, b[j0] - (a[i0] - i) * 2 - W, b[j0] + W);
  for (let i = a[i1 + 1]; i <= na; i++) put(i, i, b[j1 + 1] - W, b[j1 + 1] + (i - a[i1 + 1]) * 2 + W);
  // no way may close: each row goes on from the one before
  lo[0] = 0; hi[na] = nb;
  for (let i = 1; i <= na; i++) { hi[i] = Math.max(hi[i], i === na ? nb : 0); }
  for (let i = na - 1; i >= 0; i--) lo[i] = Math.min(lo[i], lo[i + 1]);
  for (let i = 1; i <= na; i++) hi[i] = Math.max(hi[i], hi[i - 1]);
  return { lo, hi };
}

/** How much longer the other text is where the two run together. */
function ratioOf(A: Side, B: Side, { a, b, path }: Route) {
  if (path.length < 3) return B.len.reduce((s, x) => s + x, 0) / Math.max(1, A.len.reduce((s, x) => s + x, 0));
  const [i0, j0] = path[0], [i1, j1] = path[path.length - 1];
  const sum = (s: Side, from: number, to: number) => { let n = 0; for (let k = from; k < to; k++) n += s.len[k]; return n; };
  return Math.min(2.5, Math.max(0.4, sum(B, b[j0], b[j1 + 1]) / sum(A, a[i0], a[i1 + 1])));
}

/** How many sentences of each side a pair may have, and what each shape costs: one to one is the usual. */
const SHAPES: [number, number, number][] = [[1, 1, 0], [1, 2, 2.6], [2, 1, 2.6], [2, 2, 4.4], [1, 3, 4.6], [3, 1, 4.6], [1, 4, 6.4], [4, 1, 6.4]];
const OPEN = 5.5, MORE = 1.6, SAME = 11;

/** -ln of the chance that lengths this far apart still say the same (Gale and Church, 1993). */
function apart(la: number, lb: number, ratio: number) {
  const z = Math.abs(lb - la * ratio) / Math.sqrt(6.8 * ((la + lb / ratio) / 2)), t = 1 / (1 + 0.2316419 * z);
  const tail = 0.3989423 * Math.exp((-z * z) / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return Math.min(9, -Math.log(Math.max(1e-12, 2 * tail)));
}

/** Words of one text that stand for a word of the other: [their number, how surely 0-1]. */
type Means = Map<number, [number, number][]>;

/** The cheapest way through both texts. */
function walk(A: Side, B: Side, band: { lo: Int32Array; hi: Int32Array }, means: Means | null, n: number, ratio: number): Pair[] {
  const na = A.sents.length, nb = B.sents.length, { lo, hi } = band;
  const at = new Float64Array(na + 2);
  for (let i = 0; i <= na; i++) at[i + 1] = at[i] + (hi[i] - lo[i] + 1);
  const size = at[na + 1], cell = (i: number, j: number) => at[i] + j - lo[i], inside = (i: number, j: number) => i >= 0 && j >= lo[i] && j <= hi[i];
  // words in common of each two sentences: rarer ones say more
  const same = new Float32Array(size), w = new Float32Array(n), rare = (c: number) => (c > 0 ? 1 / Math.log2(2 + c) : 1);
  const weightB = (() => { const x = new Float32Array(nb); B.ids.forEach((ids, j) => ids.forEach((id) => { x[j] += rare(B.count[id]); })); return x; })();
  const weightA = (() => { const x = new Float32Array(na); A.ids.forEach((ids, i) => ids.forEach((id) => { x[i] += rare(A.count[id]); })); return x; })();
  for (let i = 0; i < na; i++) {
    const set: number[] = [], put = (id: number, v: number) => { if (!w[id]) set.push(id); if (v > w[id]) w[id] = v; };
    for (const id of A.ids[i]) { if (B.count[id]) put(id, means ? Math.max(0.2, means.get(id)?.find((m) => m[0] === id)?.[1] ?? 0.2) : 0.8); for (const [m, v] of means?.get(id) ?? []) put(m, v); }
    for (let j = lo[i]; j < Math.min(nb, hi[i] + 1); j++) { let s = 0; for (const id of B.ids[j]) if (w[id]) s += w[id] * rare(B.count[id]); same[cell(i, j)] = s; }
    for (const id of set) w[id] = 0;
  }
  // three ways to stand at a cell: after a pair, inside a stretch only A has, inside one only B has
  const cost = [0, 1, 2].map(() => new Float32Array(size).fill(1e9)), from = [0, 1, 2].map(() => new Uint8Array(size));
  cost[0][cell(0, 0)] = 0;
  const best = (c: number) => { const [x, y, z] = [cost[0][c], cost[1][c], cost[2][c]]; return x <= y && x <= z ? 0 : y <= z ? 1 : 2; };
  for (let i = 0; i <= na; i++) {
    for (let j = lo[i]; j <= hi[i]; j++) {
      const c = cell(i, j);
      if (i > 0 && inside(i - 1, j)) { const p = cell(i - 1, j), k = best(p), a = cost[1][p] + MORE, b = cost[k][p] + OPEN; if (a <= b) { cost[1][c] = a; from[1][c] = 1; } else { cost[1][c] = b; from[1][c] = k; } }
      if (j > lo[i]) { const p = c - 1, k = best(p), a = cost[2][p] + MORE, b = cost[k][p] + OPEN; if (a <= b) { cost[2][c] = a; from[2][c] = 2; } else { cost[2][c] = b; from[2][c] = k; } }
      for (let s = 0; s < SHAPES.length; s++) {
        const [x, y, price] = SHAPES[s], i0 = i - x, j0 = j - y;
        if (!inside(i0, j0)) continue;
        const p = cell(i0, j0), k = best(p);
        if (cost[k][p] >= 1e9) continue;
        let la = 0, lb = 0, wa = 0, wb = 0, both = 0;
        for (let u = i0; u < i; u++) { la += A.len[u]; wa += weightA[u]; for (let v = j0; v < j; v++) if (inside(u, v)) both += same[cell(u, v)]; }
        for (let v = j0; v < j; v++) { lb += B.len[v]; wb += weightB[v]; }
        const share = Math.min(1, (2 * both) / (wa + wb + 0.6)), pa = A.sents[i0].para, pb = B.sents[j0].para;
        const total = cost[k][p] + price + apart(la, lb, ratio) - SAME * share * Math.min(1, 0.35 + (wa + wb) / 6) + (pa && pb ? -0.8 : pa !== pb ? 0.4 : 0);
        if (total < cost[0][c]) { cost[0][c] = total; from[0][c] = 3 * s + k; }
      }
    }
  }
  const out: Pair[] = [];
  let i = na, j = nb, k = best(cell(na, nb));
  while (i > 0 || j > 0) {
    const f = from[k][cell(i, j)];
    if (k === 0) { const [x, y] = SHAPES[Math.floor(f / 3)]; i -= x; j -= y; out.push([i, x, j, y]); k = f % 3; } else if (k === 1) { i--; out.push([i, 1, j, 0]); k = f; } else { j--; out.push([i, 0, j, 1]); k = f; }
  }
  return out.reverse();
}

/** What the pairs so far say about words: two that are nearly always paired mean each other. */
function learn(A: Side, B: Side, pairs: Pair[], n: number): Means {
  const seenA = new Int32Array(n), seenB = new Int32Array(n), both = new Map<number, number>();
  const all = (s: Side, k: number, c: number) => { const x = new Set<number>(); for (let i = k; i < k + c; i++) for (const id of s.ids[i]) x.add(id); return x; };
  for (const [a, an, b, bn] of pairs) {
    if (!an || !bn) continue;
    const xa = all(A, a, an), xb = all(B, b, bn);
    xa.forEach((id) => { seenA[id]++; }); xb.forEach((id) => { seenB[id]++; });
    // long ones say little of which word is which, and cost the most
    if (xa.size > 40 || xb.size > 40) continue;
    for (const p of xa) for (const q of xb) { const key = p * n + q; both.set(key, (both.get(key) ?? 0) + 1); }
  }
  const out: Means = new Map();
  for (const [key, c] of both) {
    const p = Math.floor(key / n), q = key % n, dice = (2 * c) / (seenA[p] + seenB[q]);
    if ((c >= 3 && dice > 0.18) || (c === 2 && dice > 0.6)) { const l = out.get(p); if (l) l.push([q, dice]); else out.set(p, [[q, dice]]); }
  }
  for (const [p, l] of out) if (l.length > 6) out.set(p, l.sort((x, y) => y[1] - x[1]).slice(0, 6));
  return out;
}

/** Of the first text's words that turn up in the second at all, the share found in the sentences paired with theirs. Chance
 * finds a few: pairs moved a little way off say how many. */
function sureOf(A: Side, B: Side, pairs: Pair[], means: Means) {
  const got = (move: number) => {
    let hit = 0, all = 0;
    for (const [a, an, b, bn] of pairs) {
      if (!an || !bn) continue;
      const at = Math.min(B.ids.length - bn, Math.max(0, b + move)), has = new Set<number>();
      for (let j = at; j < at + bn; j++) for (const id of B.ids[j] ?? []) has.add(id);
      for (let i = a; i < a + an; i++) for (const id of A.ids[i]) { const m = means.get(id); if (!m || A.count[id] > 200) continue; all++; if (m.some(([q]) => has.has(q))) hit++; }
    }
    return all ? hit / all : 0;
  };
  return Math.max(0, got(0) - (got(9) + got(-9)) / 2);
}

export type Paired = { pairs: Pair[]; /** 0-1: how surely the two are one text; under SURE they are not */ sure: number };
export const SURE = 0.3;

/** Pairs two editions, in order, every sentence of both once. */
export function pairEditions(a: string[], sa: Sentence[], b: string[], sb: Sentence[]): Paired {
  const idOf = new Map<string, number>(), A = sideOf(a, sa, idOf), B = sideOf(b, sb, idOf), n = idOf.size;
  A.count = countOf(A, n); B.count = countOf(B, n);
  const route = routeOf(A, B, n), band = bandOf(A, B, route), ratio = ratioOf(A, B, route);
  let pairs = walk(A, B, band, null, n, ratio), means: Means = new Map();
  means = learn(A, B, pairs, n);
  pairs = walk(A, B, band, means, n, ratio);
  return { pairs, sure: sureOf(A, B, pairs, means) };
}

/** The sentence a word is in. */
export function sentenceOf(sents: Sentence[], word: number) {
  let lo = 0, hi = sents.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (sents[m].from <= word) lo = m; else hi = m - 1; }
  return lo;
}

/** Text the other edition has and the book doesn't, around a part: this much of it is shown (a foreword can be long). */
const LONE = 40;

/** What of the other edition stands beside the words [from, to) of the book, in whole paragraphs: its sentences [b0, b1). */
export function besideOf(pairs: Pair[], pairA: Int32Array, sa: Sentence[], sb: Sentence[], from: number, to: number): [number, number] {
  if (!sa.length || !sb.length || to <= from) return [0, 0];
  const p0 = pairA[sentenceOf(sa, from)], p1 = pairA[sentenceOf(sa, to - 1)], first = pairs[p0], last = pairs[p1];
  let b0 = first[2], b1 = last[2] + last[3], x = p0, y = p1;
  // what only the other has, right before and after, belongs here too
  while (x > 0 && !pairs[x - 1][1] && b0 - pairs[x - 1][2] <= LONE && first[2] - pairs[x - 1][2] <= LONE) b0 = pairs[--x][2];
  while (y + 1 < pairs.length && !pairs[y + 1][1] && pairs[y + 1][2] + 1 - (last[2] + last[3]) <= LONE) { y++; b1 = pairs[y][2] + pairs[y][3]; }
  while (b0 > 0 && !sb[b0]?.para) b0--;
  while (b1 < sb.length && !sb[b1].para) b1++;
  return [b0, b1];
}
