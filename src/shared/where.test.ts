import { describe, expect, it } from 'vitest';
import { percentAt, whereIn } from './where';

describe('where a time is', () => {
  it('is a clock with audio and a percentage without', () => {
    expect(whereIn({ duration: 7200 }, 3725)).toBe('1:02:05');
    expect(whereIn({ duration: 7200, textOnly: true }, 3725)).toBe('51%');
  });
  it('is 100% only at the very end', () => {
    const b = { duration: 41600.4 };
    expect([percentAt(b, 0), percentAt(b, b.duration - 0.4), percentAt(b, b.duration), percentAt(b, b.duration + 9)]).toEqual([0, 99, 100, 100]);
    expect(percentAt({ duration: 0 }, 5)).toBe(0);
  });
});
