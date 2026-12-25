// The reader as it is (a web page, in Edge: the engine WebView2 has) against the GPUI try-out: the same book, place and window
// size, playing for the same time. Opens two windows, one after the other, and closes them. Leave the PC alone meanwhile.
// node proto/gpui/compare.mjs <book folder> <fonema-gpui.exe> [seconds] [at] [out folder]   (needs `npm run mock` with that book; SIZE=1000x700 for
// another window)
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const [dir, exe, secs = '20', at = '60', out = mkdtempSync(join(tmpdir(), 'fonema-gpui-'))] = process.argv.slice(2);
if (!exe) { console.error('node proto/gpui/compare.mjs <book folder> <fonema-gpui.exe> [seconds] [at] [out folder]'); process.exit(1); }
mkdirSync(out, { recursive: true });
const [W, H] = (process.env.SIZE ?? '1280x800').split('x').map(Number), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (v, p) => +(v[Math.floor((v.length - 1) * p)] ?? 0).toFixed(2);
const stats = (v) => { v.sort((a, b) => a - b); return { n: v.length, median: q(v, 0.5), p95: q(v, 0.95), p99: q(v, 0.99), worst: q(v, 1) }; };

async function web() {
  const profile = mkdtempSync(join(tmpdir(), 'fonema-edge-compare-')), port = 9300 + Math.floor(Math.random() * 500);
  const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [`--app=http://localhost:1430/?open=${encodeURIComponent(basename(dir))}&fresh`, `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, `--window-size=${W},${H}`, '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--disable-extensions', '--disable-sync', '--disable-background-networking'], { stdio: 'ignore' });
  /** CPU seconds and private MB of the browser and every process under it: the page and the drawing run in ones of their own. */
  const used = () => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `$all = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'"; $ids = @(${edge.pid}); do { $n = $ids.Count; $ids += @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object { $_.ProcessId }) } while ($ids.Count -gt $n); $p = $all | Where-Object { $ids -contains $_.ProcessId }; @{ n = @($p).Count; cpu = ($p | ForEach-Object { ($_.KernelModeTime + $_.UserModeTime) / 1e7 } | Measure-Object -Sum).Sum; mb = ($p | ForEach-Object { $_.PrivatePageCount } | Measure-Object -Sum).Sum / 1MB } | ConvertTo-Json -Compress`], { encoding: 'utf8' }));
  try {
    let page;
    for (let i = 0; i < 60 && !page; i++) { await sleep(300); page = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page' && x.url.includes('localhost')), () => null); }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let id = 0;
    const waits = new Map();
    ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); waits.get(d.id)?.(d); waits.delete(d.id); });
    const send = (method, params) => new Promise((r) => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const run = async (js) => (await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true, userGesture: true })).result.result.value;
    for (let i = 0; i < 60 && !(await run('!!document.querySelector(".ln.cur") && document.querySelector("audio").readyState > 0')); i++) await sleep(300);
    // a sleeping or locked screen draws nothing, and the numbers would never come
    if (await run('document.hidden')) throw new Error('The window is hidden: turn the screen on and unlock it.');
    // the text alone, as the try-out has it
    await run(`(async () => { const a = document.querySelector('audio'); a.currentTime = ${at}; await a.play(); document.querySelector('.app').classList.remove('awake'); })()`);
    await sleep(3000);
    await run(`window.gaps = []; { let l = 0; const f = (t) => { if (l) gaps.push(t - l); l = t; requestAnimationFrame(f); }; requestAnimationFrame(f); } 1`);
    const a = used(), t0 = Date.now();
    await run('gaps.length = 0');
    await sleep(secs * 1000);
    // the frames first: asking Windows takes a while, and they would go on being counted
    const gaps = await run('gaps'), b = used(), s = (Date.now() - t0) / 1000;
    console.log(`the browser is ${b.n} processes`);
    writeFileSync(join(out, 'web.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
    return { app: 'web', seconds: +secs, over33ms: gaps.filter((g) => g > 1000 / 30).length, frameMs: stats(gaps), cpuPercentOfOneCore: ((b.cpu - a.cpu) / s) * 100, privateMB: b.mb };
  } finally {
    // the whole tree: a helper process still alive keeps files of the profile locked
    spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
    await sleep(1500);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }); } catch { console.log('left behind', profile); }
  }
}

function gpui() {
  const lines = join(out, 'book.json'), numbers = join(out, 'gpui.json');
  execFileSync(process.execPath, [join(import.meta.dirname, 'export.mjs'), dir, lines]);
  const r = spawnSync(exe, [lines, '--at', at, '--size', `${W}x${H}`, '--bench', secs, numbers], { encoding: 'utf8', timeout: (+secs + 30) * 1000 });
  if (r.stderr) console.log(r.stderr.slice(0, 2000));
  return JSON.parse(readFileSync(numbers, 'utf8'));
}

const both = [await web(), gpui()];
writeFileSync(join(out, 'compare.json'), JSON.stringify(both, null, 2));
const row = (name, f) => console.log(`${name.padEnd(30)}${both.map((x) => String(f(x)).padStart(12)).join('')}`);
row('', (x) => x.app);
row('frames a second', (x) => (x.frameMs.n / x.seconds).toFixed(0));
row('frame, median (ms)', (x) => x.frameMs.median.toFixed(1));
row('frame, slowest of 100 (ms)', (x) => x.frameMs.p99.toFixed(1));
row('frame, worst (ms)', (x) => x.frameMs.worst.toFixed(1));
row('frames over 33 ms', (x) => x.over33ms);
row('processor (% of one core)', (x) => x.cpuPercentOfOneCore.toFixed(1));
row('memory of its own (MB)', (x) => x.privateMB.toFixed(0));
console.log(out);
process.exit(0);
