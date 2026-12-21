export const clock = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};

/** "9 h 41 min", "48 min", "under 1 min" */
export const span = (s: number) => {
  const m = Math.round(s / 60);
  if (m < 1) return 'under 1 min';
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
};

const SMALL = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'and', 'o', 'os', 'as', 'de', 'da', 'do', 'das', 'dos', 'e', 'em']);
export const initials = (title: string) => {
  const w = title.replace(/^[\d\s\p{P}\p{S}_]+/u, '').split(/\s+/).map((x) => x.replace(/[^\p{L}\p{N}]/gu, '')).filter((x) => x && !SMALL.has(x.toLowerCase()));
  if (w.length >= 2) return (w[0][0] + w[1][0]).toUpperCase();
  return (w[0] || '?').slice(0, 2).replace(/^./, (c) => c.toUpperCase());
};

export const voiceName = (name: string, i: number) => name || (i === 0 ? 'Narrator' : `Voice ${i + 1}`);

/** Transcription runs at about 10x real time on the reference GPU (docs/transcription.md). */
export const SPEED = 10;
