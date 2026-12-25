import { useSyncExternalStore } from 'react';

/** The passage in hand: the first end of a link being made. It is kept outside the screens because the other end can be in
 * another book, with the library in between. */
export type Held = { book: string; mark: string };

let held: Held | null = null;
const subs = new Set<() => void>();
export const hold = (h: Held | null) => { held = h; subs.forEach((f) => f()); };
export const useHeld = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => held);
