// The release package in an emulator (docs/phone.md, .github/workflows/phone.yml). It is shrunk, and DevTools can't look inside, so this
// only touches it as a hand would: it starts, lists a book, opens it and plays. Everything else is checked in phone.mjs.
// node scripts/phone-release.mjs <app.apk> <folder for pictures>   (about 1 min, adb and FFmpeg on the PATH; an emulator only)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [apk, out] = process.argv.slice(2);
if (!out) { console.error('node scripts/phone-release.mjs <app.apk> <folder for pictures>'); process.exit(1); }
mkdirSync(out, { recursive: true });
const APP = 'com.venari.fonema', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64e6, timeout: 60_000 }).trim();
const sh = (cmd) => adb('shell', cmd);
if (sh('getprop ro.kernel.qemu') !== '1' && sh('getprop ro.boot.qemu') !== '1') throw new Error('This only runs in an emulator.');
let failed = 0;
const ok = (what, good, more = '') => { if (!good) failed++; console.log(`${good ? 'ok  ' : 'FAIL'} ${what}${more ? ` · ${more}` : ''}`); };
const picture = (name) => writeFileSync(join(out, `${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64e6 }));

const BOOK = 'short-book', dir = join(mkdtempSync(join(tmpdir(), 'fonema-short-')), BOOK), said = 'one two three four five six seven eight nine ten'.split(' ');
mkdirSync(dir);
writeFileSync(join(dir, 'words.json'), JSON.stringify(Array.from({ length: 240 }, (_, i) => [said[i % 10] + (i % 10 === 9 ? '.' : ''), i * 0.5, i * 0.5 + 0.4, 0])));
writeFileSync(join(dir, 'book.json'), JSON.stringify({
  id: BOOK, title: 'A short book', author: 'Fonema', audio: 'audio.opus', duration: 120, language: 'en', status: 'ready', progress: 1, transcribedTo: 120, gapsTo: 120, chapters: [],
  voices: [{ name: '', color: 'info', secs: 120, sample: 1, mergedInto: null }], showNames: 'change', firstOpened: true, createdAt: 1, marks: [],
}));
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '120', '-c:a', 'libopus', join(dir, 'audio.opus')]);

/** the middle of what is on screen with this text or label, as Android reads the page to a blind reader; it needs a moment after a change */
let seen = [];
const find = async (what, ms = 40_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(700)) {
    let xml = '';
    try { sh('uiautomator dump /sdcard/ui.xml'); xml = sh('cat /sdcard/ui.xml'); } catch { continue; }
    seen = [...xml.matchAll(/ (?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]);
    // hidden or not, Android's window about its own launcher can lie over the app already: Wait, as a hand would
    const wait = !/Fonema isn/.test(xml) && /isn(’|'|&apos;|&#39;)t responding/.test(xml) && xml.match(/ text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
    if (wait) { sh(`input tap ${(wait[0] + wait[2]) >> 1} ${(wait[1] + wait[3]) >> 1}`); continue; }
    for (const [node] of xml.matchAll(/<node [^>]*>/g)) {
      const says = [node.match(/ text="([^"]*)"/)?.[1], node.match(/ content-desc="([^"]*)"/)?.[1]];
      const box = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
      if (box && says.some((t) => t && what.test(t))) return [(box[0] + box[2]) >> 1, (box[1] + box[3]) >> 1];
    }
  }
  return null;
};
const tap = async (name, what) => { const at = await find(what); ok(name, !!at, at ? '' : `Android reads: ${seen.join(' | ') || 'nothing'}`); if (at) sh(`input tap ${at[0]} ${at[1]}`); else picture(`missing-${name.replaceAll(' ', '-')}`); };

// the slow emulator's own launcher can stop answering, and Android's dialog about it would lie over the app
sh('settings put global hide_error_dialogs 1');
adb('install', '-r', '-g', apk);
sh(`am start -n ${APP}/.MainActivity`);
{ const at = await find(/Open the switch/); ok('asks for the books folder first', !!at, at ? '' : `Android reads: ${seen.join(' | ') || 'nothing'}`); }
sh('mkdir -p /sdcard/Fonema');
adb('push', dir, '/sdcard/Fonema/');
// only now: set right after the install, it did not last (the app still asked)
sh(`appops set ${APP} MANAGE_EXTERNAL_STORAGE allow`);
sh(`am force-stop ${APP}`);
sh(`am start -n ${APP}/.MainActivity`);
const there = async (name, what) => { const at = await find(what); ok(name, !!at, at ? '' : `Android reads: ${seen.join(' | ') || 'nothing'}`); if (!at) picture(`missing-${name.replaceAll(' ', '-')}`); };
await there('the book is in the library', /A short book/);
// its title is only a heading: Start opens the book and plays it
await tap('Start is there', /^Start$/);
await there('the reader opens', /^Pause$/i);
await sleep(4000);
picture('release');
ok('it plays', new RegExp(`${APP}[\\s\\S]*?state=(PLAYING|3|PlaybackState \\{state=(PLAYING|3))`).test(sh('dumpsys media_session')));
sh('input keyevent 127');
await sleep(1500);
let place = null;
try { place = JSON.parse(sh(`cat /sdcard/Fonema/${BOOK}/place.phone-*.player.json`)); } catch { /* none */ }
ok('a pause writes the place', place?.position > 1, JSON.stringify(place));
const crash = adb('logcat', '-d', '-s', 'AndroidRuntime:E');
// Android's own tool that reads the screen (find) can crash too, as it ends: only ours counts
const ours = crash.split(/(?=^.*FATAL EXCEPTION)/m).find((c) => /FATAL EXCEPTION/.test(c) && c.includes(`Process: ${APP}`));
ok('Fonema did not crash', !ours, ours?.slice(0, 1500));
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
