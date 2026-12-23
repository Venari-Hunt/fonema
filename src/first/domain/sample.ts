import type { RawWord } from '../../shared/api';
import { shape } from '../../reader/domain/shape';

/**
 * The intro's sample: The Time Machine by H. G. Wells, read by Mark Nelson for LibriVox (public domain). sample.opus is
 * 25.4-49.0 s of its first chapter; the words and their times are what Fonema heard in it.
 */
const START = 25.4;
export const SAMPLE_SECONDS = 23.6;
export const SAMPLE_READER = 'Mark Nelson, LibriVox';

const HEARD = `The 25.52 Time 25.76 Traveler, 26.24 for 27.04 so 27.28 it 27.52 will 27.68 be 27.84 convenient 28.00 to 28.48 speak 28.56
of 28.80 him, 28.88 was 29.12 expounding 29.68 a 30.24 recondite 30.40 matter 31.28 to 31.68 us. 31.84 His 32.32 gray 32.64
eyes 32.96 shone 33.36 and 33.76 twinkled, 33.92 and 34.80 his 35.04 usually 35.20 pale 35.84 face 36.32 was 36.64 flushed 36.80
and 37.44 animated. 37.68 The 38.96 fire 39.28 burned 39.76 brightly, 40.24 and 40.88 the 41.04 soft 41.20 radiance 41.52
of 42.08 the 42.16 incandescent 42.40 lights 43.20 in 43.44 the 43.60 lilies 43.68 of 44.16 silver 44.40 caught 45.04 the 45.44
bubbles 45.60 that 46.08 flashed 46.24 and 46.80 passed 47.04 in 47.44 our 47.68 glasses. 47.92`.split(/\s+/);

const raw: RawWord[] = [];
for (let i = 0; i < HEARD.length; i += 2) {
  const t = +HEARD[i + 1] - START;
  const next = i + 3 < HEARD.length ? +HEARD[i + 3] - START : SAMPLE_SECONDS;
  raw.push([HEARD[i], t, Math.min(next, t + 0.8), 0] as RawWord);
}
export const SAMPLE = shape(raw);

/** The same sentence as Fonema heard it and as the book prints it; [marked] words differ. Both are real. */
export const HEARD_LINE = '“Is not that [a rather] large thing to expect us to begin upon?” said [Philby], an argumentative person with red hair.';
export const BOOK_LINE = '“Is not that [rather a] large thing to expect us to begin upon?” said [Filby], an argumentative person with red hair.';

export type FreeBook = { title: string; author: string; note?: string; seconds: number; tone: string; url: string };
/** For a first run with no audiobook at hand: LibriVox recordings (public domain) as one M4B with chapters, on archive.org. */
export const FREE: FreeBook[] = [
  { title: 'The Time Machine', author: 'H. G. Wells', seconds: 13186, tone: 'info', url: 'https://archive.org/download/timemachine_sjm_librivox/TimeMachineV1_64kb_librivox.m4b' },
  { title: 'The Adventures of Sherlock Holmes', author: 'Sir Arthur Conan Doyle', seconds: 40486, tone: 'violet', url: 'https://archive.org/download/adventures_sherlockholmes_1007_librivox/AdventuresOfSherlockHolmes_librivox.m4b' },
  { title: 'O Alienista', author: 'Machado de Assis', note: 'in Portuguese', seconds: 7125, tone: 'teal', url: 'https://archive.org/download/o_alienista_0904_librivox/portugueseoAlienista_librivox.m4b' },
];
