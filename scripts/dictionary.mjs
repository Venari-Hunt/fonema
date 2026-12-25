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
const MOST_SENSES = 8, MOST_LETTERS = 280;
const tidy = (s) => { const x = s.replace(/\s+/g, ' ').trim(); return x.length > MOST_LETTERS ? `${x.slice(0, MOST_LETTERS).replace(/\s+\S*$/, '')}…` : x; };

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
  const g = [], of = new Set(), t = new Set();
  for (const s of o.senses ?? []) {
    for (const x of [...(s.form_of ?? []), ...(s.alt_of ?? [])]) if (x.word && x.word !== o.word) of.add(x.word.replace(/#.*/, ''));
    for (const x of s.translations ?? []) if ((x.lang_code ?? x.code) === 'pt' && x.word && t.size < 8) t.add(x.word);
    const all = s.glosses ?? [];
    if (!all.length || g.length >= MOST_SENSES) continue;
    // "inflection of livrar:" says nothing without the line under it; any other line above repeats in its own sense
    const text = tidy(all.length > 1 && all[0].endsWith(':') ? all.join(' ') : all[all.length - 1]);
    if (text && !g.some((x) => x[0] === text)) g.push([text, ...(s.tags ?? []).filter((x) => TAGS.has(x))]);
  }
  for (const x of o.translations ?? []) if ((x.lang_code ?? x.code) === 'pt' && x.word && t.size < 8) t.add(x.word);
  if (!g.length) return null;
  // the forms of a verb are hundreds of thousands of lines: one meaning is enough beside the verb's own
  const form = of.size > 0 && (o.senses ?? []).every((s) => s.form_of?.length);
  const ipa = (o.sounds ?? []).find((x) => x.ipa && /^[/[]/.test(x.ipa) && !(x.tags ?? []).includes('X-SAMPA') && !(x.raw_tags ?? []).includes('X-SAMPA'))?.ipa.match(/^\/[^/]+\/|^\[[^\]]+\]/)?.[0];
  return {
    ...(o.word !== o.word.toLowerCase() && { w: o.word }), p: o.pos, g: form ? g.slice(0, 1) : g,
    ...(of.size && { of: [...of].slice(0, 2) }), ...(ipa && !form && { i: ipa }), ...(t.size && said !== 'pt' && { t: [...t] }), ...(said && { l: said }),
  };
}

for (const lang of only.length ? only : Object.keys(FROM)) {
  const words = new Map();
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
      const has = words.get(key), text = JSON.stringify(e);
      if (!has) words.set(key, [text]); else if (has.length < 12 && !has.includes(text)) has.push(text);
    }
    console.log(`${lang}: ${kept} of ${n} entries from ${url}`);
    if (!kept) throw new Error('nothing kept: the source changed its shape');
  }
  const file = createWriteStream(join(out, `${lang}.txt`));
  const keys = [...words.keys()].map((k) => Buffer.from(k)).sort(Buffer.compare);
  for (const k of keys) if (!file.write(`${k}\t[${words.get(k.toString()).join()}]\n`)) await once(file, 'drain');
  file.end(); await once(file, 'finish');
  console.log(`${lang}: ${keys.length} words, ${(file.bytesWritten / 1e6).toFixed(1)} MB`);
}
