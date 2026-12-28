// Whether an emulator reaches a place on the network. The Wi-Fi of the ones on GitHub's machines is dead now and then
// (3 runs on 2026-12-28), and the app was blamed for it: mobile data takes over then.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `sh` runs a command in the emulator and throws when it fails. `port`: one that answers plain HTTP. It is asked something, as
 * a call that only connects waits for the other side to hang up, and a live network looked dead (PR 140). */
export async function reaches(sh, host, port, { tries = 8, wait = 2500 } = {}) {
  const there = async () => {
    for (let i = 0; i < tries; i++, await sleep(wait)) try { sh(`printf 'GET / HTTP/1.0\\r\\nHost: ${host}\\r\\n\\r\\n' | timeout 8 nc -w 3 ${host} ${port} | grep -q HTTP/`); return true; } catch { /* not yet */ }
    return false;
  };
  if (await there()) return true;
  console.log(`the emulator doesn’t reach ${host} over Wi-Fi; mobile data now`);
  sh('svc data enable');
  sh('svc wifi disable');
  if (await there()) return true;
  console.log(`FAIL the emulator has no way to ${host}:${port}. This is its network, not Fonema: run the check again.`);
  return false;
}
