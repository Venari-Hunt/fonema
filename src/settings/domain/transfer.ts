import { cleanLabels, type Labels } from '../../shared/labels';
import { cleanLook, type Look } from '../../shared/look';
import type { Settings } from '../../shared/api';

/**
 * The settings file (docs/app.md, "Settings file"): plain JSON. This PC's folders stay out, since they rarely exist on
 * another one, and so does the YouTube login choice, so a file from someone else never turns it on.
 */
export const FORMAT = 1;
const NOT_OURS = 'This isn’t a Fonema settings file.';

const CHECKS = {
  startDefault: (v: unknown) => v === 'stream' || v === 'all',
  pauseForGames: (v: unknown) => typeof v === 'boolean',
  autoUpdate: (v: unknown) => typeof v === 'boolean',
  rememberWindow: (v: unknown) => typeof v === 'boolean',
  compressAudio: (v: unknown) => typeof v === 'boolean',
  compressKbps: (v: unknown) => [64, 48, 32, 24].includes(v as number),
} satisfies Partial<Record<keyof Settings, (v: unknown) => boolean>>;
type Key = keyof typeof CHECKS;
const KEYS = Object.keys(CHECKS) as Key[];

export type Transfer = { look: Partial<Look>; set: Partial<Pick<Settings, Key>>; labels?: Labels };

export const transferOf = (settings: Settings, look: Look, labels: Labels): Transfer =>
  ({ look, labels, set: Object.fromEntries(KEYS.map((k) => [k, settings[k]])) as Transfer['set'] });

export function exportText(settings: Settings, look: Look, labels: Labels, saved: Date): string {
  const t = transferOf(settings, look, labels);
  return JSON.stringify({ app: 'Fonema', kind: 'settings', format: FORMAT, saved: saved.toISOString(), settings: t.set, look: t.look, labels: t.labels }, null, 2);
}

/** What a file can set here: values this version doesn't know or can't use are left as they are. Throws plain words. */
export function readTransfer(text: string): Transfer {
  let f: Record<string, unknown>;
  try { f = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error(NOT_OURS); }
  if (!f || f.app !== 'Fonema' || f.kind !== 'settings' || typeof f.format !== 'number') throw new Error(NOT_OURS);
  if (f.format > FORMAT) throw new Error('This file comes from a newer Fonema. Update Fonema, then import it.');
  const s = (f.settings ?? {}) as Record<string, unknown>;
  const list = (f.labels as Partial<Labels> | undefined)?.list;
  return { look: cleanLook(f.look), ...(Array.isArray(list) && { labels: cleanLabels(f.labels) }), set: Object.fromEntries(KEYS.filter((k) => CHECKS[k](s[k])).map((k) => [k, s[k]])) as Transfer['set'] };
}
