import { describe, expect, it } from 'vitest';
import { FREE, SAMPLE, SAMPLE_SECONDS } from './sample';

describe('the intro sample', () => {
  it('is laid out by the reader itself, with times inside the clip', () => {
    const text = SAMPLE.lines.map((l) => SAMPLE.words.slice(l.from, l.to).map((w) => w.w).join(' '));
    expect(text[0]).toBe('The Time Traveler,');
    expect(text.length).toBeGreaterThan(6);
    expect(SAMPLE.words.every((w, i, a) => w.t >= 0 && w.t < SAMPLE_SECONDS && (!i || w.t > a[i - 1].t))).toBe(true);
    expect(new Set(SAMPLE.words.map((w) => w.s)).size).toBe(3);
  });
  it('offers free books as direct audio links', () => {
    expect(FREE.every((f) => /^https:\/\/archive\.org\/download\/.+\.m4b$/.test(f.url))).toBe(true);
  });
});
