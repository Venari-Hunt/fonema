import { LOOK_DEFAULTS, type Look } from '../../shared/look';
import type { Settings } from '../../shared/api';

/** What each Settings section's Reset puts back. Folders (books, engine, models) are never reset: that would hide the
 *  library or download about 7 GB again; each has its own "Use Fonema's own" button. */
export const SECTIONS = {
  reading: { look: ['layout', 'turn', 'sideways', 'size', 'bed', 'bedSize', 'font', 'lh', 'pageFont', 'pageLh', 'screenon', 'neg', 'mkStyle', 'mkNotes', 'mkInk', 'mkTicks'], set: [] },
  look: {
    look: ['page', 'cPage', 'cPanel', 'cText', 'cMuted', 'accent', 'cAccent', 'density', 'covers', 'wash', 'hero', 'ruler', 'dots', 'leds',
      'keylabels', 'readout', 'sidepanel', 'rail', 'colw', 'statChap', 'statBook', 'statPage', 'statVoices', 'statMatch'],
    set: [],
  },
  glow: { look: ['bright', 'dim', 'v', 'glow', 'trail', 'syncms', 'guessed', 'vtext', 'characters'], set: [] },
  focus: { look: ['focus', 'chrome', 'glide', 'band', 'bandH', 'follow'], set: [] },
  word: { look: ['wsize', 'bedWsize', 'past', 'pastn', 'next', 'nextn', 'side', 'hoverpause', 'resume'], set: [] },
  transcribing: { look: [], set: ['startDefault', 'pauseForGames'] },
  storage: { look: [], set: ['compressAudio', 'compressKbps'] },
  sources: { look: [], set: ['cookiesFrom'] },
  presence: { look: ['askIdle', 'askAfter', 'askAnswer', 'askChime', 'askBack'], set: [] },
  window: { look: ['lang'], set: ['rememberWindow'] },
  updates: { look: [], set: ['autoUpdate'] },
} as const satisfies Record<string, { look: readonly (keyof Look)[]; set: readonly (keyof Settings)[] }>;
export type SectionId = keyof typeof SECTIONS;

export type SectionValues = { look: Partial<Look>; set: Partial<Settings> };

const pick = <T extends object>(from: T, keys: readonly (keyof T)[]) => Object.fromEntries(keys.map((k) => [k, from[k]])) as Partial<T>;

export const valuesOf = (id: SectionId, look: Look, settings: Settings): SectionValues =>
  ({ look: pick(look, SECTIONS[id].look), set: pick(settings, SECTIONS[id].set) });

export const defaultsOf = (id: SectionId, defaults: Settings) => valuesOf(id, LOOK_DEFAULTS, defaults);

/** Custom colors show only while Page or Accent color is Custom, which already differs from the default: on their own
 *  they don't count, or Reset would show with nothing to see change. */
const HIDDEN: string[] = ['cPage', 'cPanel', 'cText', 'cMuted', 'cAccent'] satisfies (keyof Look)[];

export function isDefault(id: SectionId, look: Look, settings: Settings, defaults: Settings): boolean {
  const now = valuesOf(id, look, settings), def = defaultsOf(id, defaults);
  const same = (a: object, b: object) => Object.entries(a).every(([k, v]) => HIDDEN.includes(k) || (b as Record<string, unknown>)[k] === v);
  return same(now.look, def.look) && same(now.set, def.set);
}
