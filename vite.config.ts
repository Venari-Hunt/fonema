import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, normalize } from 'node:path';

/**
 * `npm run mock` (docs/mock.md): the UI in a browser, with src/dev/mock.ts standing in for the Rust side. Books come
 * read-only from FONEMA_BOOKS (default ~/Fonema) at /mock-books/; nothing is ever written there.
 */
function mockBooks(): Plugin {
  const root = process.env.FONEMA_BOOKS || join(homedir(), 'Fonema');
  return {
    name: 'fonema-mock-books',
    configureServer(server) {
      server.middlewares.use('/mock-books', (req, res, next) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return; }
        const url = decodeURIComponent((req.url || '/').split('?')[0]);
        if (url === '/_list') {
          const books = readdirSync(root, { withFileTypes: true })
            .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'book.json')))
            .map((d) => JSON.parse(readFileSync(join(root, d.name, 'book.json'), 'utf8')));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(books));
          return;
        }
        const file = normalize(join(root, url));
        if (!file.startsWith(normalize(root)) || !existsSync(file) || !statSync(file).isFile()) { next(); return; }
        // audio seeks with Range requests
        const size = statSync(file).size;
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        if (range) {
          const a = +range[1], b = range[2] ? +range[2] : size - 1;
          res.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1 });
          createReadStream(file, { start: a, end: b }).pipe(res);
          return;
        }
        res.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes' });
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'mock' ? [mockBooks()] : [])],
  define: { __BUILT__: JSON.stringify(new Date().toISOString().slice(0, 10)) }, // Help › About
  clearScreen: false,
  server: { port: mode === 'mock' ? 1430 : 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2022' },
}));
