// Builds proto/mock-intro.html (one file that opens by double click): the app's CSS, icons and the clip put inside mock-intro.src.html.
import { readFileSync, writeFileSync } from 'node:fs';
const at = (p) => new URL(p, import.meta.url);
const css = ['tokens', 'components', 'mock', 'app', 'stark'].map((n) => readFileSync(at(`../src/styles/${n}.css`), 'utf8')).join('\n');
const html = readFileSync(at('mock-intro.src.html'), 'utf8')
  .replace('/*APP_CSS*/', () => css)
  .replace('<!--SPRITE-->', () => readFileSync(at('../src/styles/sprite.svg'), 'utf8'))
  .replace('/*CLIP*/', () => readFileSync(at('intro-clip.opus')).toString('base64'));
writeFileSync(at('mock-intro.html'), html);
