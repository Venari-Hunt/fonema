// Headless Edge for the check scripts, on a throwaway profile that is deleted when the script ends. Edge fills every new
// profile with about 0.8 GB of the PC's extensions, and nobody cleaned them up: 386 profiles, 34 GB in three days (2026-12-24).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const PREFIX = 'fonema-edge-';

/** A script that is killed never reaches its own cleanup, so profiles older than a day go at the next start. */
function sweep() {
  for (const f of readdirSync(tmpdir())) {
    if (!f.startsWith(PREFIX)) continue;
    const p = join(tmpdir(), f);
    try { if (Date.now() - statSync(p).mtimeMs > 864e5) rmSync(p, { recursive: true, force: true }); } catch { /* still in use: next time */ }
  }
}

/** Starts Edge with the given extra flags; returns its process and DevTools port. */
export function openEdge(name, flags = []) {
  const port = 9300 + Math.floor(Math.random() * 600);
  sweep();
  const profile = mkdtempSync(join(tmpdir(), `${PREFIX}${name}-`));
  const edge = spawn(EDGE, ['--headless=new', '--mute-audio', '--disable-gpu', '--disable-extensions', '--disable-sync', `--lang=${process.env.FONEMA_LANG ?? 'en-US'}`, ...flags, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  process.on('exit', () => {
    // the whole tree: a helper process still alive keeps files of the profile locked
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
    else edge.kill('SIGKILL');
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (e) { console.error(`left behind: ${profile} (${e.code})`); }
  });
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(130));
  return { edge, port };
}

/** For checks that measure drawing or play audio: Edge must not slow down a page nobody sees. */
export const AWAKE = ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--autoplay-policy=no-user-gesture-required'];
