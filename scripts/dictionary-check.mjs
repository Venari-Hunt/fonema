// Looks over a dictionary file before it is packed (docs/dictionary.md): node scripts/dictionary-check.mjs <file> <pt|en>
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const [file, lang] = process.argv.slice(2);
// far under what they have (2026-12: 590 000 and 1.36 million words), so that only a broken source fails
const LEAST = { pt: 400_000, en: 1_000_000 }[lang];
const KNOWN = { pt: ['cavalo', 'casa', 'olho'], en: ['horse', 'dog', 'hand'] }[lang];

let last = null, words = 0, bytes = 0, longest = [0, ''];
const has = { x: 0, o: 0, e: 0 }, found = new Map(), faults = [];
for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
  const [word, json] = line.split('\t'), key = Buffer.from(word);
  // the app halves the file: one word out of place hides others
  if (last && Buffer.compare(last, key) >= 0) faults.push(`out of order: ${last} / ${word}`);
  last = key;
  words++;
  const size = Buffer.byteLength(line) + 1;
  bytes += size;
  if (size > longest[0]) longest = [size, word];
  const entries = JSON.parse(json);
  for (const k of Object.keys(has)) if (entries.some((x) => x[k])) has[k]++;
  if (KNOWN.includes(word)) found.set(word, entries);
  const texts = entries.flatMap((x) => [...x.g.map((g) => g[0]), ...(x.o ? [x.o] : []), ...(x.e ?? []).map((e) => e[1])]);
  if (!entries.length || texts.some((t) => !/[\p{L}\p{N}]/u.test(t))) faults.push(`${word}: a text that says nothing`);
}
if (words < LEAST) faults.push(`only ${words} words`);
for (const w of KNOWN) {
  const entries = found.get(w) ?? [];
  for (const [k, name] of [['g', 'meanings'], ['x', 'examples'], ['o', 'origin'], ['e', 'expressions']]) if (!entries.some((x) => x[k]?.length)) faults.push(`${w}: no ${name}`);
  console.log(w, JSON.stringify(entries, null, 1));
}
console.log(`${lang}: ${words} words, ${(bytes / 1e6).toFixed(0)} MB; with examples ${has.x}, origin ${has.o}, expressions ${has.e}; longest ${longest[1]}, ${longest[0]} bytes`);
if (faults.length) {
  console.error(faults.slice(0, 20).join('\n'));
  process.exit(1);
}
