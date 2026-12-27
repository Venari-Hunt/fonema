// The two books scripts/adding.mjs needs, from a book without audio and the same one after `real_join`
// (src-tauri/src/joining.rs), which left a mark every 97 words: a few marks that stand on exactly their words in both.
// node scripts/adding-books.mjs <books folder> <id of the text>   (the joined one is `<id>-joined`; changes both book.json)
import { readFileSync, writeFileSync } from 'node:fs';

const [dir, id] = process.argv.slice(2), J = `${id}-joined`;
const load = (f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
const text = load(`${id}/book.json`), heard = load(`${J}/book.json`), words = load(`${J}/words.json`);
const norm = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const exact = heard.marks.filter((m) => words.filter((w) => w[1] >= m.t0 - 0.001 && w[2] <= m.t1 + 0.001).map((w) => norm(w[0])).join(' ') === m.text.split(' ').map(norm).join(' '));
const marks = exact.filter((_, i) => i % 300 === 100);
// a mark of `real_join` has the time it stood at in the text as its id
text.marks = marks.map((m) => { const t0 = +m.id.replace('highlight', ''); return { ...m, t0, t1: t0 + 2 }; });
Object.assign(heard, { id: J, title: `${text.title} (audio)`, marks, openedAt: 1 });
text.openedAt = 2;
writeFileSync(`${dir}/${id}/book.json`, JSON.stringify(text));
writeFileSync(`${dir}/${J}/book.json`, JSON.stringify(heard));
console.log(`${marks.length} marks in both`);
