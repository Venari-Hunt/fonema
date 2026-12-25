import { pairEditions, sentencesOf, type Paired } from './domain/editions';

export type Job = { a: string[]; pa: number[]; b: string[]; pb: number[] };

/** Pairs two editions away from the page: a long book takes a few seconds. */
self.onmessage = ({ data: { a, pa, b, pb } }: MessageEvent<Job>) => {
  const out: Paired = pairEditions(a, sentencesOf(a, new Set(pa)), b, sentencesOf(b, new Set(pb)));
  self.postMessage(out);
};
