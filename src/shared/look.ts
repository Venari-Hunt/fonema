import { useSyncExternalStore } from 'react';

/** Reading look: every taste value (owner, 2026-12-21: "configurable, preferably on the fly"). Defaults are the approved mock's. */
export const LOOK_DEFAULTS = {
  layout: 'lines' as 'lines' | 'word' | 'book',
  bright: 'sentence' as 'line' | 'sentence' | 'spoken' | 'all',
  dim: 60,
  v: 'A' as 'A' | 'C',
  glow: 150,
  trail: 40,
  size: 20,
  font: 'sans' as 'sans' | 'mono',
  voices: true,
  neg: true,
  focus: true,
  chrome: true,
  glide: true,
  band: true,
  bandH: 192,
  follow: true,
  wsize: 56,
  past: false,
  pastn: 2,
  next: false,
  nextn: 2,
  side: 40,
  wvoice: true,
  marks: true,
  hoverpause: true,
  resume: 3,
};
export type Look = typeof LOOK_DEFAULTS;

let look: Look = { ...LOOK_DEFAULTS };
const subs = new Set<() => void>();
let onSave: ((l: Look) => void) | null = null;
let saveT: ReturnType<typeof setTimeout> | undefined;

/** Puts the look on <html>, the same attributes and variables the mock's CSS reads. */
export function apply(l: Look) {
  const r = document.documentElement;
  const on = (b: boolean) => (b ? 'on' : 'off');
  Object.assign(r.dataset, {
    layout: l.layout, bright: l.bright, v: l.v, font: l.font, voices: on(l.voices), neg: on(l.neg), focus: on(l.focus),
    chrome: on(l.chrome), glide: on(l.glide), band: on(l.band), past: on(l.past), next: on(l.next), wvoice: on(l.wvoice),
    marks: on(l.marks), hoverpause: on(l.hoverpause), pastn: String(l.pastn), nextn: String(l.nextn), resume: String(l.resume),
  });
  r.style.setProperty('--band', l.bandH + 'px');
  r.style.setProperty('--dim', String(l.dim / 100));
  r.style.setProperty('--glow', String(l.glow / 100));
  r.style.setProperty('--trail', l.trail / 10 + 's');
  r.style.setProperty('--word-size', Math.round(l.wsize / 4) * 4 + 'px');
  r.style.setProperty('--side', String(l.side / 100));
  r.style.setProperty('--read-size', l.size + 'px');
  r.style.setProperty('--read-lh', Math.ceil((l.size * 1.6) / 4) * 4 + 'px');
}

export function initLook(saved: Record<string, unknown>, save: (l: Look) => void) {
  look = { ...LOOK_DEFAULTS, ...(saved as Partial<Look>) };
  onSave = save;
  apply(look);
  subs.forEach((f) => f());
}

export function setLook<K extends keyof Look>(k: K, v: Look[K]) {
  look = { ...look, [k]: v };
  apply(look);
  subs.forEach((f) => f());
  clearTimeout(saveT);
  saveT = setTimeout(() => onSave?.(look), 400);
}

export const getLook = () => look;
export const useLook = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => look);
