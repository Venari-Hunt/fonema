// Whether an emulator reaches a place on the network. The Wi-Fi of the ones on GitHub's machines is dead now and then
// (3 runs on 2026-12-28), and the app was blamed for it: mobile data takes over then.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `sh` runs a command in the emulator and throws when it fails. */
export async function reaches(sh, host, port, { tries = 8, wait = 2500 } = {}) {
  const there = async () => {
    for (let i = 0; i < tries; i++, await sleep(wait)) try { sh(`nc -w 3 ${host} ${port} < /dev/null`); return true; } catch { /* not yet */ }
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
