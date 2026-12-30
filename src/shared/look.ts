import { useSyncExternalStore } from 'react';
import { setLang, T, type LangPick } from '../text';
import { dec } from './format';
import { currentColors, isLight, onColor } from './palette';
import { isPhone, phone } from './phone';

/** Reading look: every taste value (owner, 2026-12-21: "configurable, preferably on the fly"). Defaults are the approved mock's. */
export const LOOK_DEFAULTS = {
  /** 'book' is Paragraphs; 'page' is Book page, the EPUB's own look (without an EPUB it shows as Paragraphs) */
  layout: 'lines' as 'lines' | 'word' | 'book' | 'page',
  // the layout while you listen with the phone on its side (owner, 2026-12-27); 'same' is the one above
  sideways: 'word' as 'same' | 'lines' | 'word' | 'book' | 'page',
  // the phone's screen turns by its sensor, also with Android's auto-rotate off (owner, 2026-12-30)
  turn: true,
  bright: 'sentence' as 'line' | 'sentence' | 'spoken' | 'all',
  dim: 60,
  v: 'A' as 'A' | 'C',
  glow: 150,
  trail: 40,
  size: 20,
  font: 'mono' as 'sans' | 'mono' | 'serif',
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
  // read from bed (owner, 2026-12-25): the BED key swaps in these two sizes
  bed: false,
  bedSize: 96,
  bedWsize: 144,
  marks: true,
  hoverpause: true,
  resume: 3,
  // Stark look parts (owner, 2026-12-21: "as customizable as it can be"); defaults are proto/mock-techy-3.html's
  wash: 13,
  covers: true,
  leds: true,
  dots: true,
  keylabels: true,
  readout: true,
  ruler: true,
  hero: 112,
  sidepanel: true,
  // the panel with the other edition of a book, open where a book has one
  edition: false,
  // sync (owner, 2026-12-22, docs/sync-fix.md): glow later by this many ms (Bluetooth lag); dotted line under guessed timing
  syncms: 0,
  // keep screen on while playing (owner, 2026-12-22)
  screenon: true,
  // sleep timer (shared/sleep.ts): the last length, what happens at the end, fade out and go back 30 s
  sleepMin: 30,
  sleepAct: 'pause' as 'pause' | 'screen' | 'sleep' | 'shutdown',
  sleepFade: true,
  // are you still there (shared/presence.ts)
  askIdle: true,
  askAfter: 20,
  askAnswer: 60,
  askChime: true,
  askBack: true,
  guessed: true,
  // marks on the page (owner, 2026-12-23: tint by default, underline as a setting)
  mkStyle: 'tint' as 'tint' | 'line',
  mkNotes: true,
  mkTicks: true,
  mkInk: true,
  // characters from quotes (domain/characters.ts): a one-reader book's quoted lines shown as the person who says them
  characters: true,
  // each voice's words in its own color, in books with more than one voice (owner, 2026-12-25)
  vtext: true,
  // 'auto' follows Windows (text/index.ts)
  lang: 'auto' as LangPick,
  // more taste (owner, 2026-12-21: "as customizable as it can be")
  accent: 'yellow' as 'yellow' | 'amber' | 'green' | 'cyan' | 'violet' | 'red' | 'white' | 'custom',
  density: 'comfortable' as 'comfortable' | 'compact',
  lh: 160,
  // Book page (owner, 2026-12-23: exactly like the EPUB): the book's own font and line spacing unless the reader picks theirs
  pageFont: 'book' as 'book' | 'sans' | 'serif' | 'mono',
  pageLh: 'book' as 'book' | 'own',
  statChap: true,
  statBook: true,
  statPage: true,
  statVoices: true,
  statMatch: true,
  rail: true,
  colw: 100,
  // page color (a reader's feedback, 2026-12-22: white on black was too harsh to read); black stays the Stark default
  page: 'black' as 'black' | 'graphite' | 'sepia' | 'paper' | 'custom',
  // the Custom page and accent (owner, 2026-12-22: presets as defaults, "fully customize the appearance"); seeded from
  // the preset on screen the first time a color is changed (setColor)
  cPage: '#000000',
  cPanel: '#1e1e22',
  cText: '#f1efea',
  cMuted: '#a8a59e',
  cAccent: '#ffc933',
  // the phone keeps a look of its own (docs/phone.md): held closer, with a third of the width
  ...(isPhone && { size: 18, bedSize: 40, wsize: 40, bedWsize: 64 }),
};
/** Choices with their names in the language on screen, so they are asked for while drawing. */
export const LAYOUTS = () => (['lines', 'book', 'page', 'word'] as const).map((k): [Look['layout'], string] => [k, T.look.layouts[k]]);
export const PAGE_FONTS = () => (['book', 'sans', 'serif', 'mono'] as const).map((k): [Look['pageFont'], string] => [k, T.look.fonts[k]]);
export const PAGES = () => (['black', 'graphite', 'sepia', 'paper', 'custom'] as const).map((k): [Look['page'], string] => [k, T.look.pages[k]]);
/** Sepia and Paper are light pages: the design system's light theme, with sepia's own warm tones on top (stark.css). */
const LIGHT_PAGES: Look['page'][] = ['sepia', 'paper'];
export type Look = typeof LOOK_DEFAULTS;
export type ColorKey = 'cPage' | 'cPanel' | 'cText' | 'cMuted' | 'cAccent';

/** Changing one page color makes the page Custom, starting from the colors on screen so nothing else jumps. */
export function setColor(k: ColorKey, hex: string) {
  if (k === 'cAccent') return commit({ cAccent: hex, accent: 'custom' });
  const { cAccent: _, ...seed } = currentColors();
  commit({ ...(look.page === 'custom' ? {} : seed), [k]: hex, page: 'custom' });
}

/** What is kept, and what is on screen: with the phone on its side the layout can be another (onSide). */
let look: Look = { ...LOOK_DEFAULTS }, shown = look, side = false;
const put = (l: Look) => {
  look = l;
  shown = side && l.sideways !== 'same' && l.sideways !== l.layout ? { ...l, layout: l.sideways } : l;
  apply(shown);
  subs.forEach((f) => f());
};
/** The reader says when it is heard on a phone lying on its side; nothing is saved by it. */
export function onSide(on: boolean) {
  if (on === side) return;
  side = on;
  put(look);
}
/** The layout upright, while the phone's side shows one of its own; '' = it doesn't. */
export const upright = (): Look['layout'] | '' => (side && look.sideways !== 'same' ? look.layout : '');
const subs = new Set<() => void>();
let onSave: ((l: Look) => unknown) | null = null;
let saveT: ReturnType<typeof setTimeout> | undefined;

/** Text size in px, for every layout but One word, and for One word. */
export const TEXT: readonly [number, number] = isPhone ? [14, 72] : [16, 160], WORD: readonly [number, number] = isPhone ? [24, 96] : [32, 160];
/** From here on the text needs the whole window: the side panels and the times step aside, and lines stand closer. */
const BIG = 48;
/** The sizes on screen, and which value holds each: reading from bed has its own two. */
export const sizeKey = (l: Look) => (l.bed ? 'bedSize' : 'size');
export const wordKey = (l: Look) => (l.bed ? 'bedWsize' : 'wsize');
export const isBig = (l: Look) => l.bed || l.size > BIG;
/** Line height in px: the spacing you picked. Large lines need less air, so past 48 px it stands still down to 1.3. */
export function lineHeight(l: Look): number {
  const size = l[sizeKey(l)];
  return Math.ceil((size <= BIG ? size * l.lh : Math.max(BIG * l.lh, size * Math.min(l.lh, 130))) / 100 / 4) * 4;
}
/** Ctrl + and Ctrl −: one step for the layout on screen. */
export function stepSize(l: Look, word: boolean, up: boolean): Partial<Look> {
  const k = word ? wordKey(l) : sizeKey(l), [min, max] = word ? WORD : TEXT, by = word || l[k] > BIG || (up && l[k] === BIG) ? 8 : 2;
  return { [k]: Math.min(max, Math.max(min, l[k] + (up ? by : -by))) };
}
/** Bed on or off. Text in bed is never smaller than at the desk. */
export const bedPatch = (l: Look): Partial<Look> => (l.bed ? { bed: false } : { bed: true, bedSize: Math.max(l.bedSize, l.size), bedWsize: Math.max(l.bedWsize, l.wsize) });

/** Puts the look on <html>, the same attributes and variables the mock's CSS reads. */
export function apply(l: Look) {
  setLang(l.lang);
  const r = document.documentElement;
  const on = (b: boolean) => (b ? 'on' : 'off');
  Object.assign(r.dataset, {
    layout: l.layout === 'page' ? 'book' : l.layout, bright: l.bright, v: l.v, font: l.font, voices: on(l.voices), vtext: on(l.vtext), neg: on(l.neg), focus: on(l.focus),
    chrome: on(l.chrome), glide: on(l.glide), band: on(l.band), past: on(l.past), next: on(l.next), wvoice: on(l.wvoice),
    marks: on(l.marks), hoverpause: on(l.hoverpause), covers: on(l.covers), leds: on(l.leds), dots: on(l.dots),
    keylabels: on(l.keylabels), readout: on(l.readout), ruler: on(l.ruler), sidepanel: on(l.sidepanel && !isBig(l)), big: on(isBig(l)), guessed: on(l.guessed), mk: l.mkStyle, notes: on(l.mkNotes), ticks: on(l.mkTicks), ink: on(l.mkInk), accent: l.accent, rail: on(l.rail && !isBig(l)), density: l.density, page: l.page, theme: (l.page === 'custom' ? isLight(l.cPage) : LIGHT_PAGES.includes(l.page)) ? 'light' : 'dark', pastn: String(l.pastn), nextn: String(l.nextn), resume: String(l.resume),
  });
  r.style.setProperty('--band', l.bandH + 'px');
  r.style.setProperty('--dim', String(l.dim / 100));
  r.style.setProperty('--glow', String(l.glow / 100));
  r.style.setProperty('--trail', l.trail / 10 + 's');
  r.style.setProperty('--word-size', Math.round(l[wordKey(l)] / 4) * 4 + 'px');
  r.style.setProperty('--side', String(l.side / 100));
  r.style.setProperty('--read-size', l[sizeKey(l)] + 'px');
  r.style.setProperty('--wash', l.wash + '%');
  r.style.setProperty('--col-w', String(l.colw / 100));
  r.style.setProperty('--hero', l.hero + 'px');
  r.style.setProperty('--read-lh', lineHeight(l) + 'px');
  // read only under data-page="custom" / data-accent="custom" (stark.css)
  r.style.setProperty('--c-page', l.cPage);
  r.style.setProperty('--c-panel', l.cPanel);
  r.style.setProperty('--c-text', l.cText);
  r.style.setProperty('--c-muted', l.cMuted);
  r.style.setProperty('--c-accent', l.cAccent);
  r.style.setProperty('--c-on-accent', onColor(l.cAccent));
  if (isPhone) { bars(); turn(l.turn); }
}

let barsNow = '';
/** The phone's own bars above and under the page take its color. */
function bars() {
  const r = document.documentElement, color = getComputedStyle(r).getPropertyValue('--color-void').trim(), light = r.dataset.theme === 'light';
  if (barsNow === color + light || !/^#[0-9a-f]{6}$/i.test(color)) return;
  barsNow = color + light;
  phone.bars(light, color).catch(() => {});
}

let turnNow: boolean | undefined;
function turn(on: boolean) {
  if (turnNow === on) return;
  turnNow = on;
  phone.turn(on).catch(() => {});
}

export function initLook(saved: Record<string, unknown>, save: (l: Look) => unknown) {
  onSave = save;
  put({ ...LOOK_DEFAULTS, ...(saved as Partial<Look>) });
}

export function setLook<K extends keyof Look>(k: K, v: Look[K]) {
  commit({ [k]: v } as Partial<Look>);
}

export const patchLook = (p: Partial<Look>) => commit(p);

const ENUMS: { [K in keyof Look]?: Look[K][] } = {
  layout: ['lines', 'word', 'book', 'page'], sideways: ['same', 'lines', 'word', 'book', 'page'], pageFont: ['book', 'sans', 'serif', 'mono'], pageLh: ['book', 'own'], bright: ['line', 'sentence', 'spoken', 'all'], v: ['A', 'C'], font: ['sans', 'mono', 'serif'],
  sleepAct: ['pause', 'screen', 'sleep', 'shutdown'], accent: ['yellow', 'amber', 'green', 'cyan', 'violet', 'red', 'white', 'custom'],
  lang: ['auto', 'en', 'pt'], density: ['comfortable', 'compact'], mkStyle: ['tint', 'line'], page: ['black', 'graphite', 'sepia', 'paper', 'custom'],
};

/** The values of a look read from a file that this version knows and can use; the rest are dropped. */
export function cleanLook(raw: unknown): Partial<Look> {
  if (!raw || typeof raw !== 'object') return {};
  const ok = (k: keyof Look, v: unknown) => {
    if (typeof v !== typeof LOOK_DEFAULTS[k]) return false;
    if (typeof v === 'number') return Number.isFinite(v);
    if (typeof v !== 'string') return true;
    const allowed = ENUMS[k] as string[] | undefined;
    return allowed ? allowed.includes(v) : /^#[0-9a-f]{6}$/i.test(v);
  };
  return Object.fromEntries(Object.entries(raw).filter(([k, v]) => Object.prototype.hasOwnProperty.call(LOOK_DEFAULTS, k) && ok(k as keyof Look, v)));
}

function commit({ layout, ...next }: Partial<Look>) {
  // a layout picked with the phone on its side is for its side
  put({ ...look, ...next, ...(layout && (upright() ? { sideways: layout } : { layout })) });
  clearTimeout(saveT);
  saveT = setTimeout(() => { saveT = undefined; onSave?.(look); }, 400);
}

/** Saves a look change still waiting for its 400 ms now (before an update closes the app). */
export async function flushLook() {
  if (saveT === undefined) return;
  clearTimeout(saveT);
  saveT = undefined;
  await onSave?.(look);
}

/** How each slider's value reads next to it, in the unit it acts in. */
const pct = (v: number) => v + '%';
const px = (v: number) => v + ' px';
const words = (v: number) => T.look.words(v);
export const SHOW: Partial<Record<keyof Look, (v: number) => string>> = {
  dim: pct, glow: pct, side: pct, size: px, bedSize: px, bandH: px, wash: pct, hero: px,
  wsize: (v) => Math.round(v / 4) * 4 + ' px', bedWsize: (v) => Math.round(v / 4) * 4 + ' px',
  trail: (v) => dec((v / 10).toFixed(1)) + ' s',
  resume: (v) => v + ' s',
  askAfter: (v) => v + ' min',
  askAnswer: (v) => v + ' s',
  syncms: (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + ' ms',
  pastn: words, nextn: words,
  colw: pct,
  lh: (v) => dec((v / 100).toFixed(2)) + '×',
};

export const getLook = () => shown;
/** Draws its part again when the language changes; everything under it then reads the new table (src/text). */
export const useLang = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => look.lang);
export const useLook = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => shown);
