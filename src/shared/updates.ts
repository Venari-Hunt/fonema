import { useSyncExternalStore } from 'react';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getVersion } from '@tauri-apps/api/app';
import { api } from './api';
import { plain } from './errors';
import { flushLook } from './look';
import { isPhone, phone, type NewVersion } from './phone';
import { T } from '../text';

/**
 * New versions come from GitHub releases (.github/workflows/release.yml, docs/updates.md), the way Noctívago updates:
 * found in the background, offered in a toast, installed in a few seconds, and the app opens again where it was.
 * Owner, 2026-12-22: "I don't want the app to restart to update and suddenly I have to find where I was." So:
 * - never while audio plays; Update by itself waits for a pause, then counts down 10 s with Later;
 * - before closing: pause, save the place, save the look, write restore.json (screen, book, place, speed, volume,
 *   playing), let the transcriber stop at a piece boundary; only then install;
 * - the next start reads restore.json once and puts everything back (App.tsx);
 * - a failed install undoes all of it and plays on if it was playing.
 * The phone's come the same way through Updates.kt. Android closes an app it updates and doesn't open it again, so there Update
 * by itself never does it under someone's hands: it waits until the phone rests, and the toast only comes when that can't be.
 */
export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'installing' | 'failed';
export type UpdateState = {
  phase: UpdatePhase; note: string; version: string; checkedAt: number;
  /** a ready version the toast offers (cleared by Later, for this version until the next start) */
  offer: boolean;
  /** Update by itself: the toast counts down and installs */
  countdown: boolean;
  /** the phone: Android has not been asked yet whether Fonema may install (its own switch, once) */
  ask: boolean;
};

/** What the reader hands over before the app closes, and gets back after. */
export type ReaderPlace = { book: string; position: number; playing: boolean; mode: 'listen' | 'read'; speed: number; vol: number };
export type Restore = { at: number; from: string; screen: unknown; reader: ReaderPlace | null };

/** The version of a copy built by hand (tauri.conf.json); a release gets its number from release.yml. */
const BY_HAND = '0.1.0';

let st: UpdateState = { phase: 'idle', note: '', version: '', checkedAt: 0, offer: false, countdown: false, ask: false };
let pending: Update | NewVersion | null = null;
/** Update now was tapped, and Android's switch is open */
let asked = false;
let dismissed = '';
let auto = false;
const subs = new Set<() => void>();
const put = (p: Partial<UpdateState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };

// set by the open reader: whether audio plays, how to hand over its place (pauses and saves), how to play on
let playing = false;
let reader: { take: () => Promise<ReaderPlace | null>; resume: () => void } | null = null;
// set by App: the screen to come back to
let screenNow: () => unknown = () => null;

export function setScreenSource(f: () => unknown) { screenNow = f; }
export function setReader(r: typeof reader) { reader = r; offer(); }
export function setPlaying(on: boolean) {
  playing = on;
  offer();
}

/** Shows the toast when there is something to offer and it is a good moment. */
function offer() {
  const can = st.phase === 'ready' && st.version !== dismissed && !(auto && pending && 'alone' in pending && pending.alone);
  // Update by itself never interrupts listening or reading (owner reads with the audio off too): no countdown while
  // the reader is open or audio plays; there the toast only offers Update now / Later
  const countdown = can && auto && !playing && !reader && !isPhone;
  if (st.offer !== can || st.countdown !== countdown) put({ offer: can, countdown });
}

/** Closes the failed-update toast; Settings › Updates can still try again. */
export function dismissFailed() {
  if (st.phase === 'failed') put({ phase: 'idle', note: '' });
}

export function later() {
  dismissed = st.version;
  offer();
}

export async function installUpdate() {
  if (!pending || st.phase === 'installing') return;
  if (isPhone && !(await phone.mayInstall().catch(() => true))) { asked = true; await phone.askInstall(); return; }
  const u = pending;
  put({ phase: 'installing', note: T.update.savingPlace, offer: false, countdown: false });
  let place: ReaderPlace | null = null;
  try {
    place = reader ? await reader.take() : null;
    await flushLook();
    // the phone's is opened again by hand, maybe much later: it shouldn't start talking by itself then
    const r: Restore = { at: Date.now(), from: await getVersion(), screen: screenNow(), reader: isPhone && place ? { ...place, playing: false } : place };
    await api.saveRestore(r);
    if (!isPhone) {
      put({ note: T.update.finishing });
      await api.prepareUpdate(true);
    }
    put({ note: T.update.installing });
    await u.install();
    await relaunch();
  } catch (e) {
    // nothing installed: the place stays as it is, the queue goes on, and listening goes on if it was
    if (!isPhone) await api.prepareUpdate(false).catch(() => {});
    await api.takeRestore().catch(() => {});
    if (place?.playing) reader?.resume();
    // No to Android's own question is Later
    if (e === 'cancelled') { put({ phase: 'ready', note: '' }); later(); return; }
    put({ phase: 'failed', note: plain(e).text });
  }
}

export async function checkForUpdate(byHand = true) {
  if (st.phase === 'checking' || st.phase === 'downloading' || st.phase === 'installing') return;
  if (pending) { put({ phase: 'ready' }); offer(); return; }
  put({ phase: 'checking', note: '' });
  try {
    const u = isPhone ? await phone.newVersion(byHand) : await check();
    if (u === 'later') { put({ phase: 'idle' }); return; }
    put({ checkedAt: Date.now(), ask: isPhone && !(await phone.mayInstall()) });
    if (!u) { put({ phase: 'idle', note: T.update.upToDate }); return; }
    put({ phase: 'downloading', version: u.version });
    await u.download();
    pending = u;
    put({ phase: 'ready' });
    offer();
  } catch (e) {
    put({ phase: 'failed', note: plain(e).text });
  }
}

export function setAuto(on: boolean) {
  auto = on;
  if (isPhone) phone.updateAlone(on).catch(() => {});
  offer();
}

/** Checks at start and every hour (Settings › Updates › Update by itself); the toast offers what it finds. */
export function startUpdates() {
  // back from Android's switch: Update now goes on by itself, or nothing changes when it is still off
  if (isPhone) phone.onBack(async () => {
    if (!asked) return;
    asked = false;
    if (await phone.mayInstall()) { put({ ask: false }); installUpdate(); }
  }).catch(() => {});
  if (import.meta.env.DEV) return;
  const run = async () => {
    const s = await api.settings();
    setAuto(s.autoUpdate);
    // a test copy that updates by itself puts the release over the installed Fonema and opens that one
    if (s.autoUpdate && !document.hidden && (await getVersion()) !== BY_HAND) checkForUpdate(false);
  };
  const quietly = () => { run().catch(() => {}); };
  quietly();
  setInterval(quietly, 60 * 60 * 1000);
}

export const now = () => st;
export const useUpdates = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, now);
