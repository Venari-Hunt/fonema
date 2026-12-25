import { describe, expect, it } from 'vitest';
import { bedPatch, isBig, lineHeight, LOOK_DEFAULTS, sizeKey, stepSize, wordKey, type Look } from './look';

const look = (p: Partial<Look>): Look => ({ ...LOOK_DEFAULTS, ...p });

describe('text size', () => {
  it('steps by 2 px, and by 8 once the text is big', () => {
    expect(stepSize(look({ size: 20 }), false, true)).toEqual({ size: 22 });
    expect(stepSize(look({ size: 48 }), false, true)).toEqual({ size: 56 });
    expect(stepSize(look({ size: 56 }), false, false)).toEqual({ size: 48 });
    expect(stepSize(look({ size: 48 }), false, false)).toEqual({ size: 46 });
    expect(stepSize(look({ size: 158 }), false, true)).toEqual({ size: 160 });
    expect(stepSize(look({ size: 16 }), false, false)).toEqual({ size: 16 });
    expect(stepSize(look({ wsize: 156 }), true, true)).toEqual({ wsize: 160 });
  });

  it('keeps a size for the desk and one for bed', () => {
    const desk = look({ size: 24, wsize: 56 }), bed = look({ ...desk, ...bedPatch(desk) });
    expect(bed[sizeKey(bed)]).toBe(96);
    expect(bed[wordKey(bed)]).toBe(144);
    expect(stepSize(bed, false, true)).toEqual({ bedSize: 104 });
    const back = look({ ...bed, ...bedPatch(bed) });
    expect(back[sizeKey(back)]).toBe(24);
    // never smaller than at the desk
    expect(bedPatch(look({ size: 120, wsize: 160 }))).toMatchObject({ bedSize: 120, bedWsize: 160 });
  });

  it('gives big text the window, with its lines closer together', () => {
    expect(isBig(look({ size: 48 }))).toBe(false);
    expect(isBig(look({ size: 50 }))).toBe(true);
    expect(isBig(look({ bed: true }))).toBe(true);
    expect(lineHeight(look({ size: 20, lh: 160 }))).toBe(32);
    expect(lineHeight(look({ size: 96, lh: 160 }))).toBe(128);
    // a bigger size never gets a smaller line
    const at = Array.from({ length: 73 }, (_, i) => lineHeight(look({ size: 16 + i * 2, lh: 220 })));
    expect(at.every((v, i) => !i || v >= at[i - 1])).toBe(true);
  });
});
