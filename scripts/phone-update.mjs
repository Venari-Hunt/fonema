// The version before this one updates itself from the release on GitHub, as a phone does at night (docs/updates.md, release.yml).
// node scripts/phone-update.mjs <old.apk> <version it has to become>   (about 1 min, adb on the PATH; an emulator only)
import { execFileSync } from 'node:child_process';
import { reaches } from './phone-net.mjs';

const [apk, want] = process.argv.slice(2);
if (!want) { console.error('node scripts/phone-update.mjs <old.apk> <version>'); process.exit(1); }
const APP = 'com.venari.fonema', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64e6, timeout: 60_000 }).trim();
const sh = (cmd) => adb('shell', cmd);
if (sh('getprop ro.kernel.qemu') !== '1' && sh('getprop ro.boot.qemu') !== '1') throw new Error('This only runs in an emulator.');
const version = () => sh(`dumpsys package ${APP}`).match(/versionName=(\S+)/)?.[1];

adb('install', '-r', '-g', apk);
console.log(`was ${version()}`);
// the first start asks Android for the nightly job
sh(`am start -n ${APP}/.MainActivity`);
await sleep(15_000);
// only now: set right after the install, it does not last, and the app then leaves the update to its owner
const allowed = () => /REQUEST_INSTALL_PACKAGES: allow/.test(sh(`appops get ${APP} REQUEST_INSTALL_PACKAGES`));
for (let i = 0; i < 5 && !allowed(); i++) { sh(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow`); await sleep(2000); }
if (!allowed()) { console.log('FAIL Android doesn’t keep “install unknown apps” on'); process.exit(1); }
sh('input keyevent 3');
// two installs within 30 s would bring Android's question
await sleep(25_000);
// where Android itself looks whether it is online; GitHub doesn't always answer plain HTTP
if (!await reaches(sh, 'connectivitycheck.gstatic.com', 80)) process.exit(1);
for (let i = 0; i < 3 && version() !== want; i++) {
  console.log(sh(`cmd jobscheduler run -f ${APP} 1`));
  for (const end = Date.now() + 60_000; Date.now() < end && version() !== want; await sleep(2000));
}
const now = version();
console.log(now === want ? `ok   it is ${now}` : `FAIL it is ${now}, not ${want}`);
if (now !== want) console.log(adb('logcat', '-d', '-s', 'Fonema', 'AndroidRuntime:E', 'PackageInstaller'));
process.exit(now === want ? 0 : 1);
