import type { Book } from './api';
import { clock } from './format';

type Timed = Partial<Pick<Book, 'textOnly' | 'duration'>>;

/** How far into the book time t is, in whole percent. */
export const percentAt = (b: Pick<Timed, 'duration'>, t: number) => (b.duration ? Math.min(100, Math.max(0, Math.floor((t / b.duration) * 100 + 1e-9))) : 0);

/** A place in a book as people name it: 1:23:45 with audio, 42% in a book that is only text, whose clock is made up
 * (src-tauri/src/reading.rs). The reader says a page instead when it can. */
export const whereIn = (b: Timed, t: number) => (b.textOnly ? `${percentAt(b, t)}%` : clock(t));
