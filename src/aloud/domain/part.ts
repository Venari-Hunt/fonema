/** Picking the part of a long recording a voice is copied from (Picker.tsx). */

/** Seconds to choose from. Measured with four readers (docs/aloud.md): 15 to 30 copy best, 5 worse, 60 breaks the reading. */
export const LENGTHS = ['10', '15', '20', '30'] as const;
export type Length = (typeof LENGTHS)[number];
export const USUAL: Length = '20';

/** A recording this short has nothing to pick: all of it is used. */
export const isShort = (secs: number) => secs <= 35;

/** A start that leaves room for the part. */
export const within = (start: number, secs: number, all: number) => Math.max(0, Math.min(start, all - secs));

/** "1:02:03", "2:03" or "45" in seconds; null when it isn't a time. */
export function timeOf(text: string) {
  const t = text.trim();
  return /^\d+(:\d{1,2}){0,2}$/.test(t) ? t.split(':').reduce((sum, n) => sum * 60 + +n, 0) : null;
}

/** Where the part is on the drawing, in percent; never too thin to see: 20 s of an 8-hour video is nothing. */
export function box(start: number, secs: number, all: number) {
  const width = Math.min(100, Math.max(0.6, (secs / all) * 100));
  return { left: Math.min(100 - width, (start / all) * 100), width };
}
