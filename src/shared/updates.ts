import { useSyncExternalStore } from 'react';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { api } from './api';

/** New versions come from GitHub releases (.github/workflows/release.yml, docs/updates.md). */
export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'installing' | 'failed';
export type UpdateState = { phase: UpdatePhase; note: string; version: string; checkedAt: number };

let st: UpdateState = { phase: 'idle', note: '', version: '', checkedAt: 0 };
let pending: Update | null = null;
const subs = new Set<() => void>();
const put = (p: Partial<UpdateState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };

export async function installUpdate() {
  if (!pending) return;
  put({ phase: 'installing' });
  try {
    await pending.install();
    await relaunch();
  } catch (e) {
    put({ phase: 'failed', note: String(e) });
  }
}

export async function checkForUpdate(installNow: boolean) {
  if (st.phase === 'checking' || st.phase === 'downloading' || st.phase === 'installing') return;
  if (pending) { if (installNow) await installUpdate(); return; }
  put({ phase: 'checking', note: '' });
  try {
    const u = await check();
    put({ checkedAt: Date.now() });
    if (!u) { put({ phase: 'idle', note: 'Up to date' }); return; }
    put({ phase: 'downloading', version: u.version });
    await u.download();
    pending = u;
    put({ phase: 'ready' });
    if (installNow) await installUpdate();
  } catch (e) {
    put({ phase: 'failed', note: String(e) });
  }
}

const auto = () => api.settings().then((s) => s.autoUpdate).catch(() => false);

/** At start a new version installs at once (a few seconds, before a book is open); later ones download and wait for Restart or the next start. */
export function startUpdates() {
  if (import.meta.env.DEV) return;
  auto().then((on) => { if (on) checkForUpdate(true); });
  setInterval(() => auto().then((on) => { if (on) checkForUpdate(false); }), 60 * 60 * 1000);
}

export const useUpdates = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => st);
