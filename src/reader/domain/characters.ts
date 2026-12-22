/**
 * Characters from quotes (owner, 2026-12-22: one narrator acts every character; "is there a way to recognize this and
 * label it as a different voice?"). With the book's own text matched, words inside quotation marks are a character's
 * lines. "said Paul", "Paul asked", "asked the Duke" name who; an untagged quote in a back-and-forth between two people
 * takes the turn. Only words read by the book's main voice are given to characters, so a real cast keeps its voices.
 * The voices are only shown: words.json keeps the audio's speakers.
 */

const VERBS = new Set([
  'said', 'says', 'asked', 'asks', 'replied', 'answered', 'whispered', 'shouted', 'cried', 'muttered', 'murmured', 'called',
  'snapped', 'added', 'began', 'continued', 'demanded', 'insisted', 'exclaimed', 'protested', 'repeated', 'told', 'laughed',
  'sighed', 'breathed', 'hissed', 'growled', 'whispered', 'agreed', 'admitted', 'went', 'interrupted', 'suggested', 'warned',
  'explained', 'observed', 'remarked', 'returned', 'responded', 'yelled', 'screamed', 'gasped', 'stammered', 'mused',
  // Portuguese, for books that quote with marks
  'disse', 'perguntou', 'respondeu', 'gritou', 'murmurou', 'exclamou', 'falou', 'sussurrou', 'retrucou', 'continuou',
]);
const TITLES = new Set(['the', 'o', 'a']);
const PRONOUNS = new Set(['he', 'she', 'i', 'they', 'it', 'we', 'you', 'ele', 'ela', 'eu']);
const NOT_NAMES = new Set(['And', 'But', 'Then', 'The', 'A', 'He', 'She', 'It', 'They', 'We', 'You', 'I', 'His', 'Her', 'My', 'Yes', 'No', 'Oh', 'Well', 'What', 'Why', 'How', 'When', 'Where']);

const OPEN = /^[“"‘«]/;
const CLOSE = /[”"’»][.,!?;:)]*$/;
const bare = (w: string) => w.replace(/^[^\p{L}\p{N}'’-]+|[^\p{L}\p{N}'’-]+$/gu, '');

/** Quote spans as word index ranges [a, b): opening mark to closing mark, at most 400 words (an unclosed one is dropped). */
export function quotes(words: string[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < words.length; i++) {
    if (!OPEN.test(words[i])) continue;
    // a one-word quote can open and close on the same word: “Yes.”
    const stripped = words[i].replace(OPEN, '');
    if (stripped && CLOSE.test(stripped) && !/^[”"’»]/.test(stripped)) { out.push([i, i + 1]); continue; }
    let j = i + 1;
    while (j < words.length && j - i < 400 && !CLOSE.test(words[j]) && !OPEN.test(words[j])) j++;
    if (j < words.length && CLOSE.test(words[j])) { out.push([i, j + 1]); i = j; }
  }
  return out;
}

/** A name right next to a speech verb in the narration around a quote: "said Paul", "Paul said", "asked the Duke". */
function tag(words: string[], from: number, to: number, dir: 1 | -1): string | null {
  // the narration on one side, up to 8 words and never into another quote
  const span: string[] = [];
  for (let k = from; dir > 0 ? k < to : k > to; k += dir) {
    if (OPEN.test(words[k]) || CLOSE.test(words[k]) && dir < 0) break;
    // going back, only the clause that leads into the quote: stop at the end of the sentence before it
    if (dir < 0 && k !== from && /[.!?]$/.test(words[k])) break;
    span.push(words[k]);
    if (span.length >= 8 || /[.!?]$/.test(words[k]) && dir > 0) break;
  }
  const seq = dir > 0 ? span : span.reverse();
  for (let k = 0; k < seq.length; k++) {
    if (!VERBS.has(bare(seq[k]).toLowerCase())) continue;
    // verb then name: said Paul / asked the Duke
    let n = k + 1;
    if (n < seq.length && TITLES.has(bare(seq[n]).toLowerCase())) n++;
    const after = seq[n] && bare(seq[n]);
    if (after && /^\p{Lu}/u.test(after) && !NOT_NAMES.has(after)) return after;
    // name then verb: Paul said / the Duke asked
    const before = k > 0 ? bare(seq[k - 1]) : '';
    if (before && /^\p{Lu}/u.test(before) && !NOT_NAMES.has(before) && !PRONOUNS.has(before.toLowerCase())) return before;
    return ''; // "he said": someone, not named (and not a turn to guess)
  }
  return null;
}

/**
 * Who says each quote: a name per quote span, or null. Untagged quotes in a run of dialogue (little narration between)
 * alternate between the last two named speakers.
 */
export function speakers(words: string[], spans: [number, number][]): (string | null)[] {
  const out: (string | null)[] = [];
  for (let q = 0; q < spans.length; q++) {
    const [a, b] = spans[q];
    const next = spans[q + 1]?.[0] ?? words.length;
    const prev = spans[q - 1]?.[1] ?? 0;
    // before the quote only when it leads into it: Jessica asked, “Where?”
    const leads = a > 0 && /[,:]$/.test(words[a - 1]);
    out.push(tag(words, b, next, 1) ?? (leads ? tag(words, a - 1, prev - 1, -1) : null));
  }
  // Untagged quotes. After a little narration ("the Baron said. “He aspires…”") the same person goes on; straight after
  // another quote, the turn passes to the other one of the last two people who spoke.
  const recent: string[] = [];
  for (let q = 0; q < spans.length; q++) {
    if (out[q] === null && q > 0) {
      const gap = spans[q][0] - spans[q - 1][1];
      const p1 = out[q - 1];
      if (gap > 0 && gap <= 12 && p1) out[q] = p1;
      else if (gap === 0 && p1 && recent.length >= 2 && recent[recent.length - 1] === p1) out[q] = recent[recent.length - 2];
    }
    const x = out[q];
    if (x === '') recent.length = 0; // "he said": the people in the talk are unknown now
    else if (x && recent[recent.length - 1] !== x) recent.push(x);
  }
  return out.map((x) => x || null);
}

/** Names with their spellings unified ("Paul" and "Paul's" are one); a name must speak at least twice to count. */
const COUNTED = new Set(['a', 'an', 'another', 'every', 'each', 'some', 'many', 'few', 'other', 'two', 'three', 'four', 'several', 'those', 'these', 'more']);

/** Words that are no one person's name: a kind of people ("a Fremen", "two Sardaukar") or an ordinary word. */
function groups(words: string[], names: Set<string>) {
  const counted = new Map<string, number>(), all = new Map<string, number>(), lower = new Map<string, number>();
  for (let i = 1; i < words.length; i++) {
    const x = words[i].replace(/[^\p{L}'-]/gu, '');
    if (!names.has(x)) {
      const up = x.charAt(0).toUpperCase() + x.slice(1);
      if (x !== up && names.has(up)) lower.set(up, (lower.get(up) ?? 0) + 1);
      continue;
    }
    all.set(x, (all.get(x) ?? 0) + 1);
    if (COUNTED.has(words[i - 1].toLowerCase().replace(/[^\p{L}]/gu, ''))) counted.set(x, (counted.get(x) ?? 0) + 1);
  }
  const out = new Set([...counted].filter(([x, c]) => c >= 3 && c >= (all.get(x) ?? 0) * 0.04).map(([x]) => x));
  // an ordinary word that only starts a sentence ("One", "Murmuring"): mostly written in lowercase
  lower.forEach((c, x) => { if (c > (all.get(x) ?? 0) * 0.5) out.add(x); });
  return out;
}

/** Keeps the names said at least twice that stand for one person. */
function keep(words: string[], names: (string | null)[]) {
  const n = new Map<string, number>();
  for (const x of names) if (x) n.set(x, (n.get(x) ?? 0) + 1);
  const many = groups(words, new Set(n.keys()));
  return names.map((x) => (x && (n.get(x) ?? 0) >= 2 && !many.has(x) ? x : null));
}

/** One person under two names: "Gurney Halleck", "Duke Leto" said together at least 3 times. The name said more as a
 * speaker tag wins ("said Gurney" over "said Halleck"). */
function aliases(words: string[], who: (string | null)[]) {
  const said = new Map<string, number>();
  for (const x of who) if (x) said.set(x, (said.get(x) ?? 0) + 1);
  const pairs = new Map<string, number>();
  for (let i = 1; i < words.length; i++) {
    const a = bare(words[i - 1]), b = bare(words[i]);
    if (a !== b && said.has(a) && said.has(b) && !/[.!?,;:”"]$/.test(words[i - 1])) pairs.set(a + ' ' + b, (pairs.get(a + ' ' + b) ?? 0) + 1);
  }
  const to = new Map<string, string>();
  const root = (x: string): string => (to.has(x) ? root(to.get(x)!) : x);
  // each name joins once, the most said pair first: "Duke Leto" wins, a later "Duke Paul" (Paul takes the title) is left
  const used = new Set<string>();
  [...pairs].filter(([, c]) => c >= 3).sort((x, y) => y[1] - x[1]).forEach(([k]) => {
    const [a, b] = k.split(' ');
    if (used.has(a) || used.has(b)) return;
    used.add(a).add(b);
    const [keep, drop] = (said.get(a) ?? 0) >= (said.get(b) ?? 0) ? [a, b] : [b, a];
    to.set(drop, keep);
    said.set(keep, (said.get(keep) ?? 0) + (said.get(drop) ?? 0));
  });
  return who.map((x) => (x ? root(x) : x));
}

export type Cast = { names: string[]; /** per word: index into names, or -1 */ of: Int32Array };

/** The cast of a book: for each word, which character says it (only where `main` reads). */
export function cast(words: string[], speaker: ArrayLike<number>, main: number): Cast {
  const spans = quotes(words);
  const who = aliases(words, keep(words, speakers(words, spans)));
  const names: string[] = [];
  const of = new Int32Array(words.length).fill(-1);
  spans.forEach(([a, b], q) => {
    const name = who[q];
    if (!name) return;
    let k = names.indexOf(name);
    if (k < 0) { k = names.length; names.push(name); }
    for (let i = a; i < b; i++) if (speaker[i] === main) of[i] = k;
  });
  return { names, of };
}

/** The voice most words have: the narrator of a one-reader book. */
export function mainVoice(speaker: ArrayLike<number>): number {
  const n = new Map<number, number>();
  for (let i = 0; i < speaker.length; i++) n.set(speaker[i], (n.get(speaker[i]) ?? 0) + 1);
  let best = 0, most = -1;
  n.forEach((c, v) => { if (c > most) { most = c; best = v; } });
  return best;
}
