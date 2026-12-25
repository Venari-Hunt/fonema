// The try-out's sample as a book folder for mock mode, with silent audio, so compare.mjs can run where there are no books.
// node proto/gpui/sample-book.mjs <books folder>   (needs FFmpeg)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) { console.error('node proto/gpui/sample-book.mjs <books folder>'); process.exit(1); }
const { title, words } = JSON.parse(readFileSync(join(import.meta.dirname, 'sample/sign-of-the-four-2.json'), 'utf8'));
const dir = join(root, 'sample'), duration = Math.ceil(words.at(-1)[2]) + 1;
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'words.json'), JSON.stringify(words.map(([w, t, e]) => [w, t, e, 0])));
writeFileSync(join(dir, 'book.json'), JSON.stringify({
  id: 'sample', title, author: 'Arthur Conan Doyle', site: '', source: '', ext: '', art: '', audio: 'audio.opus', textFile: '', duration, chapters: [], language: 'en', status: 'ready', error: '', progress: 1,
  transcribedTo: duration, gapsTo: duration, voices: [{ name: '', color: 'info', secs: duration, sample: 1, mergedInto: null }], showNames: 'change', layout: 'lines', firstOpened: true, position: 0, readAt: 0, marks: [], openedAt: 1, createdAt: 1, tone: 'info', textShare: 0, cover: '',
}));
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', String(duration), '-c:a', 'libopus', '-b:a', '16k', join(dir, 'audio.opus')]);
console.log(dir);
