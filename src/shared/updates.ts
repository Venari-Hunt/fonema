import { useSyncExternalStore } from 'react';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getVersion } from '@tauri-apps/api/app';
import { api } from './api';
import { plain } from './errors';
import { flushLook } from './look';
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
 */
export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'installing' | 'failed';
export type UpdateState = {
  phase: UpdatePhase; note: string; version: string; checkedAt: number;
  /** a ready version the toast offers (cleared by Later, for this version until the next start) */
  offer: boolean;
  /** Update by itself: the toast counts down and installs */
  countdown: boolean;
};

/** What the reader hands over before the app closes, and gets back after. */
export type ReaderPlace = { book: string; position: number; playing: boolean; mode: 'listen' | 'read'; speed: number; vol: number };
export type Restore = { at: number; from: string; screen: unknown; reader: ReaderPlace | null };

let st: UpdateState = { phase: 'idle', note: '', version: '', checkedAt: 0, offer: false, countdown: false };
let pending: Update | null = null;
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
  const can = st.phase === 'ready' && st.version !== dismissed;
  // Update by itself never interrupts listening or reading (owner reads with the audio off too): no countdown while
  // the reader is open or audio plays; there the toast only offers Update now / Later
  const countdown = can && auto && !playing && !reader;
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
  const u = pending;
  put({ phase: 'installing', note: T.update.savingPlace, offer: false, countdown: false });
  let place: ReaderPlace | null = null;
  try {
    place = reader ? await reader.take() : null;
    await flushLook();
    const r: Restore = { at: Date.now(), from: await getVersion(), screen: screenNow(), reader: place };
    await api.saveRestore(r);
    put({ note: T.update.finishing });
    await api.prepareUpdate(true);
    put({ note: T.update.installing });
    await u.install();
    await relaunch();
  } catch (e) {
    // nothing installed: the place stays as it is, the queue goes on, and listening goes on if it was
    await api.prepareUpdate(false).catch(() => {});
    await api.takeRestore().catch(() => {});
    if (place?.playing) reader?.resume();
    put({ phase: 'failed', note: plain(e).text });
  }
}

export async function checkForUpdate() {
  if (st.phase === 'checking' || st.phase === 'downloading' || st.phase === 'installing') return;
  if (pending) { put({ phase: 'ready' }); offer(); return; }
  put({ phase: 'checking', note: '' });
  try {
    const u = await check();
    put({ checkedAt: Date.now() });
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
  offer();
}

/** Checks at start and every hour (Settings › Updates › Update by itself); the toast offers what it finds. */
export function startUpdates() {
  if (import.meta.env.DEV) return;
  const run = () => api.settings().then((s) => { setAuto(s.autoUpdate); if (s.autoUpdate) checkForUpdate(); }).catch(() => {});
  run();
  setInterval(run, 60 * 60 * 1000);
}

export const useUpdates = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => st);
