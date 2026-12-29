// Builds a mock (node proto/build.mjs help | intro | library | many | marks | notes | page | podcast | review) into proto/mock-<name>.html, one file that opens by double click: the app's CSS, icons and
// real content (the clip, the changelog) put inside mock-<name>.src.html. Built files are not kept in the repo.
import { readFileSync, writeFileSync } from 'node:fs';
const name = process.argv[2];
if (!name) { console.error('usage: node proto/build.mjs <help|intro|library|many|marks|notes|page|podcast|review>'); process.exit(2); }
const read = (p, enc = 'utf8') => readFileSync(new URL(p, import.meta.url), enc);
const css = ['tokens', 'components', 'mock', 'app', 'stark'].map((n) => read(`../src/styles/${n}.css`)).join('\n');

/** CHANGELOG.md as [{ date, items: [[lead, rest]] }]: the lead is what stands before the first ": " or ". "; "Internal: " lines are left out. */
const news = () => read('../CHANGELOG.md').split(/^## /m).slice(1).map((part) => {
  const [date, ...lines] = part.split(/\r?\n/);
  const items = lines.filter((l) => l.startsWith('- ') && !l.startsWith('- Internal: ')).map((l) => {
    const m = l.slice(2).match(/^(.+?)(?:: |\. )(.+)$/);
    return m ? [m[1], m[2][0].toUpperCase() + m[2].slice(1)] : [l.slice(2), ''];
  });
  return { date: date.trim(), items };
});

const html = read(`mock-${name}.src.html`)
  .replace('/*APP_CSS*/', () => css)
  .replace('<!--SPRITE-->', () => read('../src/styles/sprite.svg'))
  .replace('/*CLIP*/', () => read('../src/first/sample.opus', null).toString('base64'))
  .replace('/*NEWS*/', () => JSON.stringify(news()).replace(/</g, '\\u003c'));
writeFileSync(new URL(`mock-${name}.html`, import.meta.url), html);
