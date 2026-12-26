import { describe, expect, it } from 'vitest';
import { rateOf } from './rate';

describe('rateOf', () => {
  const books = [{ id: 'a', rate: 1.5, openedAt: 10 }, { id: 'b', rate: 1.25, openedAt: 20 }, { id: 'c', openedAt: 30 }];
  it('keeps a book at its own speed', () => { expect(rateOf(books[0], books)).toBe(1.5); });
  it('starts a new book at the speed of the one opened last', () => { expect(rateOf(books[2], books)).toBe(1.25); });
  it('starts the first book ever at 1', () => { expect(rateOf({ id: 'c' }, [{ id: 'c', openedAt: 1 }])).toBe(1); });
});
