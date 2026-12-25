import { useSyncExternalStore } from 'react';
import { T } from '../text';
import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Full screen (owner, 2026-12-22): F11 or the button in the top row goes in and out, Esc leaves. The title bar folds away
 * (html[data-fs="on"], components.css) and a short hint says how to leave.
 */
let full = false;
const subs = new Set<() => void>();

function mark(v: boolean) {
  full = v;
  document.documentElement.dataset.fs = v ? 'on' : 'off';
  subs.forEach((f) => f());
}

let hintT: ReturnType<typeof setTimeout> | undefined;
function hint() {
  let el = document.querySelector<HTMLElement>('.fs-hint');
  if (!el) {
    el = document.createElement('div');
    el.className = 'fs-hint';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  const [a, b, c] = T.window.fullHint;
  el.innerHTML = `${a}<kbd>F11</kbd>${b}<kbd>Esc</kbd>${c}`;
  el.classList.add('on');
  clearTimeout(hintT);
  hintT = setTimeout(() => el!.classList.remove('on'), 2500);
}

export async function setFullscreen(v: boolean) {
  await getCurrentWindow().setFullscreen(v);
  mark(v);
  if (v) hint();
}

export const toggleFullscreen = () => setFullscreen(!full);

export function initFullscreen() {
  getCurrentWindow().isFullscreen().then(mark).catch(() => {});
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); return; }
    // Esc leaves full screen only when it has nothing else to close (a menu, a popover or a field keeps it)
    if (e.key === 'Escape' && full && !(e.target as HTMLElement).closest?.('input, textarea, select')
      && !document.querySelector('.menu.floating, .pop-open, .s-sync-pop, .overlay, dialog[open], [aria-expanded="true"]')) setFullscreen(false);
  }, true);
}

export const useFullscreen = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => full);
