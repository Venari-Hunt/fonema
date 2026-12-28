// Builds the offline dictionaries Fonema downloads (docs/dictionary.md) from Wiktionary, as extracted by wiktextract
// (https://kaikki.org, CC BY-SA 4.0 like Wiktionary). It streams several GB: the Dictionary workflow runs it for a tag dictionary-<n>, not a PC.
// node scripts/dictionary.mjs <out folder> [pt] [en]   (FONEMA_DICT_SOURCES=<folder> reads files of the same names from there)
//
// A dictionary is a text file, one word a line, sorted by the bytes of the word, so that a binary search finds it without
// loading anything (src-tauri/src/dictionary.rs): word in lowercase, tab, JSON list of entries (`Entry` in src/reader/domain/meaning.ts).
import { createReadStream, createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { once } from 'node:events';
import { createGunzip } from 'node:zlib';

const K = 'https://kaikki.org/';
const PT_WIKTIONARY = `${K}ptwiktionary/raw-wiktextract-data.jsonl.gz`;
const FROM = {
  pt: [[PT_WIKTIONARY, 'pt', ''], [`${K}dictionary/Portuguese/kaikki.org-dictionary-Portuguese.jsonl`, 'pt', 'en']],
  en: [[`${K}dictionary/English/kaikki.org-dictionary-English.jsonl`, 'en', ''], [PT_WIKTIONARY, 'en', 'pt']],
};
const [out, ...only] = process.argv.slice(2);
if (!out) throw new Error('node scripts/dictionary.mjs <out folder> [pt] [en]');
mkdirSync(out, { recursive: true });

/** Kinds of use worth telling: the others (grammar, dialects by the dozen) would bury the meaning. */
const TAGS = new Set(['archaic', 'obsolete', 'dated', 'historical', 'slang', 'informal', 'colloquial', 'formal', 'literary', 'poetic', 'figuratively', 'vulgar', 'derogatory', 'offensive', 'rare', 'regional', 'Brazil', 'Portugal', 'UK', 'US', 'Scotland', 'Ireland', 'Australia']);
const MOST_SENSES = 8, MOST_LETTERS = 280, MOST_EXAMPLES = 4, LONGEST_EXAMPLE = 160, MOST_EXPRESSIONS = 6;
/** A text without the marks a broken page leaves around it (": maldade", "/", "* As a German surname"); '' when nothing is left. */
const clean = (s) => { const x = s.replace(/\s+/g, ' ').replace(/^(?:[\s:;,./}]|\*\s)+(?=\D|$)|[\s:/]+$|\s*(?:\s-|--+)$/g, '').trim(); return /[\p{L}\p{N}]/u.test(x) ? x : ''; };
const tidy = (s) => { const x = clean(s); return x.length > MOST_LETTERS ? `${x.slice(0, MOST_LETTERS).replace(/\s+\S*$/, '')}…` : x; };

/** Words so common that the sayings they stand in say nothing about them. */
const SMALL = new Set('a an the and or of to in on at by for from with as is be it its one\'s one someone someone\'s somebody something oneself not no do does you your my his her their that this what who if up out off over into'.split(' '));

/** One short use of a meaning: a made-up one is the clearest, else the shortest quotation. */
function exampleOf(s) {
  const all = (s.examples ?? []).map((x) => ({ own: x.type !== 'quotation' && !x.ref, text: (x.text ?? '').replace(/\s+/g, ' ').trim() }))
    .filter((x) => x.text.length > 8 && x.text.length <= LONGEST_EXAMPLE && x.text !== x.text.toUpperCase() && !/^\([^)]*\)$/.test(x.text));
  return all.sort((a, b) => Number(b.own) - Number(a.own) || (a.own ? 0 : a.text.length - b.text.length))[0]?.text;
}

/** Where a word comes from, in a sentence or two. Nothing for "happy + -ly", which the word shows by itself. */
function originOf(o) {
  const lines = (o.etymology_texts ?? (o.etymology_text ?? '').split('\n'))
    // a note that nobody has written it yet, and the Portuguese Wiktionary's "(Morfologia)" before "doar + -dor"
    .map((x) => clean(x.replace(/⁽[^⁾]*⁾|\(This etymology is missing[^)]*\)|^\s*\((?:Morfologia|Etimologia)\)/g, '')));
  // newer entries start with a tree of bare word forms, one a line; the text follows it
  const text = (/^Etymology tree/.test(lines[0] ?? '') ? lines.slice(1).filter((x) => x.split(' ').length > 6) : lines).find(Boolean) ?? '';
  if (text.length < 12 || /^(?:From )?\S+ \+ \S+$/.test(text.replace(/[“”".]/g, ''))) return '';
  if (text.length <= MOST_LETTERS) return text;
  // a sentence's end, not the dot of "St." or "c."
  const cut = text.slice(0, MOST_LETTERS), end = [...cut.matchAll(/[\p{Ll})”]{4}\.(?= \p{Lu})/gu)].at(-1)?.index ?? 0;
  return end > 60 ? cut.slice(0, end + 5) : `${cut.replace(/[\s,;(]+\S*$/, '')}…`;
}

async function* linesOf(url) {
  const local = process.env.FONEMA_DICT_SOURCES && join(process.env.FONEMA_DICT_SOURCES, basename(url));
  let body;
  if (local && existsSync(local)) body = createReadStream(local);
  else {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    body = Readable.fromWeb(r.body);
  }
  yield* createInterface({ input: url.endsWith('.gz') ? body.pipe(createGunzip()) : body, crlfDelay: Infinity });
}

/** What the reader needs of one Wiktionary entry, or null. `said` = the language its meanings are in, when not the word's own. */
function entryOf(o, said) {
  const g = [], x = [], of = new Set(), t = new Set();
  for (const s of o.senses ?? []) {
    for (const x of [...(s.form_of ?? []), ...(s.alt_of ?? [])]) if (x.word && x.word !== o.word) of.add(x.word.replace(/#.*/, ''));
    for (const x of s.translations ?? []) if ((x.lang_code ?? x.code) === 'pt' && x.word && t.size < 8) t.add(x.word);
    const all = s.glosses ?? [];
    if (!all.length || g.length >= MOST_SENSES) continue;
    // "inflection of livrar:" says nothing without the line under it; any other line above repeats in its own sense
    const text = tidy(all.length > 1 && all[0].endsWith(':') ? all.join(' ') : all[all.length - 1]);
    if (!text || g.some((x) => x[0] === text) || /^Used other than figuratively or idiomatically/.test(text)) continue;
    g.push([text, ...(s.tags ?? []).filter((x) => TAGS.has(x))]);
    const use = x.length < MOST_EXAMPLES && exampleOf(s);
    if (use) x.push([g.length - 1, use]);
  }
  for (const x of o.translations ?? []) if ((x.lang_code ?? x.code) === 'pt' && x.word && t.size < 8) t.add(x.word);
  if (!g.length) return null;
  // the forms of a verb are hundreds of thousands of lines: one meaning is enough beside the verb's own
  const form = of.size > 0 && (o.senses ?? []).every((s) => s.form_of?.length);
  const ipa = (o.sounds ?? []).find((x) => x.ipa && /^[/[]/.test(x.ipa) && !(x.tags ?? []).includes('X-SAMPA') && !(x.raw_tags ?? []).includes('X-SAMPA'))?.ipa.match(/^\/[^/]+\/|^\[[^\]]+\]/)?.[0];
  const from = !form && originOf(o);
  return {
    ...(o.word !== o.word.toLowerCase() && { w: o.word }), p: o.pos, g: form ? g.slice(0, 1) : g,
    ...(of.size && { of: [...of].slice(0, 2) }), ...(ipa && !form && { i: ipa }), ...(t.size && said !== 'pt' && { t: [...t] }), ...(said && { l: said }),
    ...(!form && x.length && { x }), ...(from && { o: from }),
  };
}

/** A town or a square with the word in its name, which the Portuguese Wiktionary lists with the expressions. */
const isPlace = (phrase, says) => /^\p{Lu}.* \p{Lu}/u.test(phrase) || /^(?:município|cidade|vila|bairro|freguesia|distrito|localidade|povoado) /.test(says);

/** An entry that is a saying: more than one word that together mean something else. */
const isSaying = (o) => o.word.includes(' ') && (['proverb', 'phrase'].includes(o.pos) || (o.senses ?? []).some((s) => s.tags?.includes('idiomatic')));

for (const lang of only.length ? only : Object.keys(FROM)) {
  const words = new Map();
  // sayings by the words in them, as [how known it is, saying, meaning, origin], and what a word's own entry lists
  const sayings = new Map(), listed = new Map();
  for (const [url, code, said] of FROM[lang]) {
    let n = 0, kept = 0;
    const own = said ? new Set(words.keys()) : null;
    for await (const line of linesOf(url)) {
      if (!line) continue;
      n++;
      const o = JSON.parse(line);
      if (o.lang_code !== code || !o.word || o.word.length > 60 || /[\t\n]/.test(o.word)) continue;
      const key = o.word.normalize('NFC').toLowerCase();
      // the other Wiktionary only fills in: Portuguese words the Portuguese one lacks, and Portuguese meanings of English words
      if (lang === 'pt' && own?.has(key)) continue;
      const e = entryOf(o, said);
      if (!e) continue;
      kept++;
      // a noun and its verb often share their origin: once is enough
      if (e.o && words.get(key)?.some((x) => x.includes(`"o":${JSON.stringify(e.o)}`))) delete e.o;
      if (!said && isSaying(o) && !(lang === 'pt' && isPlace(o.word, e.g[0][0]))) {
        // how many languages translate it says how known it is: Wiktionary has thousands of sayings nobody uses
        const n = (o.translations ?? []).length + (o.senses ?? []).reduce((a, s) => a + (s.translations ?? []).length + (s.examples ?? []).length, 0);
        const saying = [n, o.word, e.g[0][0], ...(e.o ? [e.o] : [])];
        for (const w of new Set(key.split(/[\s-]+|(?='s\b)/).map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')))) if (w.length > 1 && !SMALL.has(w)) { if (!sayings.has(w)) sayings.set(w, []); sayings.get(w).push(saying); }
      }
      if (!said && o.expressions) listed.set(key, [...(listed.get(key) ?? []), ...o.expressions.map((x) => [x.word, x.senses?.[0]?.glosses?.at(-1)])]);
      const has = words.get(key), text = JSON.stringify(e);
      if (!has) words.set(key, [text]); else if (has.length < 12 && !has.includes(text)) has.push(text);
    }
    console.log(`${lang}: ${kept} of ${n} entries from ${url}`);
    if (!kept) throw new Error('nothing kept: the source changed its shape');
  }
  // "dog" before "DOG", an initialism: what is written in capitals comes after what isn't
  for (const [key, has] of words) if (has.length > 1) words.set(key, has.map((x) => [x.startsWith('{"w"'), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]));
  // each word's sayings go in its first entry that is a word of its own, not a form of another
  for (const key of new Set([...listed.keys(), ...sayings.keys()])) {
    const has = words.get(key);
    if (!has) continue;
    const own = has.findIndex((x) => !JSON.parse(x).of), at = Math.max(own, 0);
    if (own < 0 && !listed.has(key)) continue;
    const out = new Map(), known = (x) => Number(words.has((x[0] ?? '').normalize('NFC').toLowerCase()));
    // the list is alphabetical: a saying with a page of its own is the better known one
    for (const [phrase, says] of (listed.get(key) ?? []).sort((a, b) => known(b) - known(a))) {
      const page = words.get(phrase?.normalize('NFC').toLowerCase()), text = says ?? (page && JSON.parse(page[0]).g[0][0]);
      const means = tidy((text ?? '').replace(/^\((?:expressão|locução)[^)]*\)\s*/i, ''));
      if (phrase && means && phrase.toLowerCase() !== key && !isPlace(phrase, means)) out.set(phrase, [phrase, means]);
    }
    for (const [, phrase, ...rest] of (sayings.get(key) ?? []).sort((a, b) => b[0] - a[0])) if (phrase.toLowerCase() !== key && !out.has(phrase)) out.set(phrase, [phrase, ...rest]);
    if (out.size) has[at] = `${has[at].slice(0, -1)},"e":${JSON.stringify([...out.values()].slice(0, MOST_EXPRESSIONS))}}`;
  }
  const file = createWriteStream(join(out, `${lang}.txt`));
  const keys = [...words.keys()].map((k) => Buffer.from(k)).sort(Buffer.compare);
  for (const k of keys) if (!file.write(`${k}\t[${words.get(k.toString()).join()}]\n`)) await once(file, 'drain');
  file.end(); await once(file, 'finish');
  console.log(`${lang}: ${keys.length} words, ${(file.bytesWritten / 1e6).toFixed(1)} MB`);
}
