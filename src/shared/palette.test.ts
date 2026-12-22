import { describe, expect, it } from 'vitest';
import { contrast, isLight, onColor, toHex } from './palette';

describe('palette', () => {
  it('measures WCAG contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrast('#3a2e1d', '#f3e9d2')).toBeCloseTo(10.95, 1);
  });
  it('tells light pages from dark ones', () => {
    expect(isLight('#f3e9d2')).toBe(true);
    expect(isLight('#1e1e22')).toBe(false);
  });
  it('puts black on a yellow key and white on a dark one', () => {
    expect(onColor('#ffc933')).toBe('#000000');
    expect(onColor('#5a3ec2')).toBe('#ffffff');
  });
  it('reads computed colors back as hex', () => {
    expect(toHex('rgb(30, 30, 34)')).toBe('#1e1e22');
    expect(toHex('color(srgb 1 0.5 0)')).toBe('#ff8000');
    expect(toHex('#ABCDEF')).toBe('#abcdef');
  });
});
