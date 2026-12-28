// Whether an emulator reaches a place on the network. The Wi-Fi of the ones on GitHub's machines is dead now and then
// (3 runs on 2026-12-28), and the app was blamed for it: mobile data takes over then.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Not `execFileSync`: the server asked can be this very script's (phone.mjs), and it can't answer while the script waits. */
const shell = (cmd) => promisify(execFile)('adb', ['shell', cmd], { timeout: 20_000 });

/** `port`: one that answers plain HTTP. */
export async function reaches(host, port, { tries = 8, wait = 2500, sh = shell } = {}) {
  const there = async () => {
    for (let i = 0; i < tries; i++, await sleep(wait)) try { await sh(`printf 'GET / HTTP/1.0\\r\\nHost: ${host}\\r\\n\\r\\n' | timeout 8 nc -w 3 ${host} ${port} | grep -q HTTP/`); return true; } catch { /* not yet */ }
    return false;
  };
  if (await there()) return true;
  console.log(`the emulator doesn’t reach ${host} over Wi-Fi; mobile data now`);
  await sh('svc data enable');
  await sh('svc wifi disable');
  if (await there()) return true;
  console.log(`FAIL the emulator has no way to ${host}:${port}. This is its network, not Fonema: run the check again.`);
  return false;
}
