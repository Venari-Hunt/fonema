import type { AloudStatus, Book, SpokenVoice, VoiceModel } from '../../shared/api';

export type Lang = 'en' | 'pt';

/** A book that is being read aloud: its audio is made here, not downloaded (src-tauri/src/aloud.rs). */
export const isAloud = (b: Book) => b.source.startsWith('voice:') && b.status === 'downloading';

/** Seconds of sound made in one second, with the time to hear its words after: 1.5 to 1.9 on an RTX 4060 Ti (2026-12-31). */
const MAKES = 1.4;
/** How long making a book takes. A text's clock gives a word 0.4 s, which is how fast people read aloud. */
export const makes = (duration: number) => duration / MAKES;

/** GB each model takes to download and on the disk, and the engine without one (aloud.rs). */
export const MODEL_GB: Record<VoiceModel, number> = { full: 4.5, light: 2.5 };
const ENGINE_GB = { get: 3.5, disk: 5.1 };
/** Less graphics memory than this holds no model beside Windows' own use of the card. */
const LEAST_MB = 5000;

export const modelOf = (s: AloudStatus) => s.model || s.best;
export const canRead = (s: AloudStatus) => !!s.gpu && (!s.memory || s.memory >= LEAST_MB);
/** What a first reading still downloads, and the room it takes, in whole GB; null when all of it is here. */
export function toGet(s: AloudStatus) {
  const m = modelOf(s), model = s.models.includes(m) ? 0 : MODEL_GB[m];
  return s.engine && !model ? null : { get: Math.round(model + (s.engine ? 0 : ENGINE_GB.get)), disk: Math.round(model + (s.engine ? 0 : ENGINE_GB.disk)) };
}
/** 8188 MB is sold as 8 GB. */
export const cardGb = (mb: number) => Math.round(mb / 1024);

/** The order they are listed in: those that speak the book's language first; the PC's own order otherwise. */
export const inOrder = (all: SpokenVoice[], lang: string) => [...all].sort((a, b) => +far(a, lang) - +far(b, lang));
/** A voice of another language reads with its accent; one's own recording may be in any until it was heard. */
const far = (v: SpokenVoice, lang: string) => !!v.lang && !!lang && v.lang !== lang;

/** The voice the window opens with: the last one used, else the first. */
export const startWith = (all: SpokenVoice[], last: string) => (all.find((v) => v.id === last) ?? all[0])?.id ?? '';

/** "My voice", then "My voice 2": no two alike. */
export function freeName(base: string, all: SpokenVoice[]) {
  const taken = new Set(all.map((v) => v.name.toLowerCase()));
  for (let n = 1; ; n++) { const name = n > 1 ? `${base} ${n}` : base; if (!taken.has(name.toLowerCase())) return name; }
}

/** "D:\\Audio\\Aunt Rosa.m4a" is "Aunt Rosa". */
export const nameOfFile = (path: string) => (path.split(/[\\/]/).pop() ?? '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
