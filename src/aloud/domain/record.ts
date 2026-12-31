import type { Lang } from './voices';

/** What is read for a recording: about 20 seconds, plain words with most sounds of the language, and a statement, a cry, a quote and a
 * question, so that the copy knows how the voice goes up and down. The question is last: `whole` in aloud.rs keeps a last sentence only with "?" or "!". In the book's language, whatever Fonema's is. */
export const SAMPLE: Record<Lang, string> = {
  en: 'The old lighthouse keeper poured a cup of tea and watched the fog roll over the harbor. Forty years, and she still loved this hour! “Strange,” she thought, “how quiet the ships are tonight.” Then a bell rang, far away, and rang again. “Who could that be? Shall we go down and see?”',
  pt: 'O velho pescador guardou a rede, olhou para o mar e sorriu. Choveu a manhã inteira, mas agora o sol brilhava sobre as pedras. Quarenta anos, e ele ainda amava essa hora! “Que silêncio bom”, disse ele. Então um sino tocou, bem longe, e tocou outra vez. “Quem será? Vamos lá ver o barco?”',
};

/** It stops by itself after this: only the first 20 seconds of speech are used. */
export const MOST = 45;

/** 0 to 1 for the meter, from the samples of a moment (-1 to 1): -54 dB is nothing, 0 dB is full. */
export function level(x: Float32Array) {
  let sum = 0;
  for (const v of x) sum += v * v;
  const db = 10 * Math.log10(sum / Math.max(1, x.length) + 1e-10);
  return Math.min(1, Math.max(0, (db + 54) / 54));
}

export type MicTrouble = 'blocked' | 'none' | 'busy';
/** Why the microphone didn't open, from the browser's name for it. */
export const micTrouble = (e: unknown): MicTrouble => {
  const name = e instanceof Error || e instanceof DOMException ? e.name : '';
  return /NotAllowed|Security/.test(name) ? 'blocked' : /NotFound|Overconstrained/.test(name) ? 'none' : 'busy';
};
