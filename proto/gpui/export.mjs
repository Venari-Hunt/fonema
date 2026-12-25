// Lines of a book for the GPUI try-out, laid out by the reader's own code (src/reader/domain/shape.ts), so both show the same.
// node proto/gpui/export.mjs <book folder> <out.json>
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, out] = process.argv.slice(2);
if (!out) { console.error('node proto/gpui/export.mjs <book folder> <out.json>'); process.exit(1); }
const code = await build({ entryPoints: [join(import.meta.dirname, '../../src/reader/domain/shape.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error' });
const { shape } = await import(`data:text/javascript;base64,${Buffer.from(code.outputFiles[0].contents).toString('base64')}`);
const read = (f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } };
const raw = read('words.json'), guessed = read('words.guessed.json'), { words, lines } = shape(raw, undefined, guessed?.n === raw.length ? new Set(guessed.paras) : undefined);
// words: [text, start, end, sentence, 1 = name | 2 = flips the meaning]; lines: [voice, indent, from, to, start]
writeFileSync(out, JSON.stringify({ title: read('book.json')?.title ?? '', words: words.map((w) => [w.w, w.t, w.e, w.s, (w.nm ? 1 : 0) | (w.neg ? 2 : 0)]), lines: lines.map((l) => [l.v, l.ind, l.from, l.to, l.t0]) }));
console.log(`${words.length} words, ${lines.length} lines`);
