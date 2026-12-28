/** Looking words of a book up in the offline dictionaries (docs/dictionary.md; scripts/dictionary.mjs writes them). */
export type DictLang = 'pt' | 'en';

/** One use of a word: a Wiktionary entry, shortened. */
export type Entry = {
  /** the word as written, when it has capitals */
  w?: string;
  /** noun, verb, adj… */
  p: string;
  /** its meanings, each with the kinds of use worth telling (archaic, slang…) */
  g: [string, ...string[]][];
  /** the word it is a form of, or another spelling of */
  of?: string[];
  /** how it is said */
  i?: string;
  /** in Portuguese, for an English word */
  t?: string[];
  /** the language of the meanings, when not the word's own */
  l?: DictLang;
  /** uses of its meanings: [which meaning, a sentence] */
  x?: [number, string][];
  /** where the word comes from */
  o?: string;
  /** sayings with the word, in its first entry: [saying, meaning, where it comes from] */
  e?: [string, string, string?][];
};
export type Hit = { word: string; entries: Entry[] };

/** Small words that show which language a text is in. Those of near languages count against each other: Spanish has "que"
 * and "de" as well, but not "não". */
const COMMON: Record<string, string> = {
  en: 'the and of to was that his with he it had for as but not you her she at is they were from',
  pt: 'não uma um que de do da em os as com ao na no para se mas ele ela você era por seu sua foi mais',
  es: 'el los las una un que de del en con por para se pero no su y lo era como más él ella al',
  fr: 'le les une un des et de du en que qui dans il elle pas ne sur pour est était avec au',
  de: 'der die das und ein eine nicht zu den mit sich ist war er sie auf dem im von es',
  it: 'il gli una un che di del della in con per non si ma lo era come più è alla nel',
};
const SETS = Object.entries(COMMON).map(([k, v]) => [k, new Set(v.split(' '))] as const);

/** The dictionary for a book: its language as picked, or as its words show; null when there is none for it. */
export function dictOf(picked: string, words: { w: string }[]): DictLang | null {
  const known = picked.slice(0, 2).toLowerCase();
  if (known && known !== 'au') return known === 'pt' || known === 'en' ? known : null;
  // from the middle: a book can start with someone else's introduction
  const from = Math.max(0, Math.floor(words.length / 2) - 1000), n = new Map<string, number>();
  for (const { w } of words.slice(from, from + 2000)) { const x = bare(w); for (const [k, set] of SETS) if (set.has(x)) n.set(k, (n.get(k) ?? 0) + 1); }
  const best = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best === 'pt' || best === 'en' ? best : null;
}

/** A word without what stands around it. */
export const bare = (w: string) => w.normalize('NFC').replace(/[’‘]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();

const CLITIC = /-(?:me|te|se|lhes?|nos|vos|[oa]s?|l[oa]s?|n[oa]s?)(?:-(?:[oa]s?|l[oa]s?))?$/;
/** Ways a word can stand in the dictionary, likeliest first. */
export function keysOf(word: string, lang: DictLang): string[] {
  const w = bare(word), out = [w];
  if (lang === 'en') {
    out.push(w.replace(/'s$/, ''), w.replace(/in$/, 'ing'));
    if (/s$/.test(w)) out.push(w.replace(/s$/, ''));
  } else {
    // fazê-lo, disse-lhe: the verb without what hangs on it
    const verb = w.replace(CLITIC, '');
    if (verb !== w) {
      if (/-l[oa]s?$/.test(w)) out.push(`${verb.replace(/á$/, 'a').replace(/ê$/, 'e').replace(/ô$/, 'o').replace(/í$/, 'i')}r`);
      out.push(verb);
    }
    if (/s$/.test(w)) out.push(w.replace(/s$/, ''));
    if (/mente$/.test(w)) out.push(w.replace(/amente$/, 'o').replace(/mente$/, ''));
  }
  if (w.includes('-')) out.push(w.replace(/-/g, ''), ...w.split('-').filter((x) => x.length > 3));
  return [...new Set(out)].filter(Boolean);
}

/** Looks words up: the whole phrase when the dictionary has it, else each of its words, each with the words it is a form of.
 * `find` asks one dictionary for many words at once. */
export async function meaningOf(text: string, lang: DictLang, find: (words: string[]) => Promise<[string, Entry[]][]>): Promise<Hit[]> {
  const words = text.split(/\s+/).map(bare).filter(Boolean).slice(0, MOST_WORDS), phrase = words.join(' ');
  if (!words.length) return [];
  const keys = words.map((w) => keysOf(w, lang));
  const has = new Map(await find([...new Set([phrase, ...keys.flat()])]));
  const pick = (ks: string[]) => ks.find((k) => has.has(k));
  const found = words.length > 1 && has.has(phrase) ? [phrase] : [...new Set(keys.map(pick).filter((k) => k !== undefined))];
  const roots = [...new Set(found.flatMap((k) => has.get(k)!.flatMap((e) => e.of ?? [])))].filter((r) => !found.includes(bare(r)));
  const more = roots.length ? new Map(await find(roots.map((r) => r.toLowerCase()))) : new Map<string, Entry[]>();
  // each word, then what it comes from
  const out: Hit[] = [], put = (word: string, entries?: Entry[]) => { if (entries && !out.some((h) => h.word === word)) out.push({ word, entries }); };
  for (const k of found) { put(k, has.get(k)); for (const r of has.get(k)!.flatMap((e) => e.of ?? []).slice(0, 3)) put(r.toLowerCase(), more.get(r.toLowerCase())); }
  return out;
}

/** More words than this are a sentence, not something a dictionary has. */
export const MOST_WORDS = 5;
