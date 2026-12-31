import { describe, expect, it } from 'vitest';
import { LOOK_DEFAULTS, type Look } from '../../shared/look';
import type { Settings } from '../../shared/api';
import { defaultsOf, isDefault, SECTIONS, valuesOf } from './sections';
import { exportText, readTransfer } from './transfer';

const defaults = {
  booksDir: 'C:/Users/a/Fonema', python: '', modelsDir: '', aloudDir: '', engine: 'auto', pauseForGames: true, startDefault: 'stream', wifiSync: false,
  cookiesFrom: '', autoUpdate: true, rememberWindow: true, compressAudio: true, compressKbps: 24, look: {},
} as Settings;
const mine = { ...defaults, booksDir: 'D:/Books', python: 'G:/py.exe', cookiesFrom: 'firefox', compressKbps: 64, startDefault: 'all' } as Settings;
const labels = { list: [{ id: 'l1', name: 'Question', color: 'info' }], last: 'l1' };
const look: Look = { ...LOOK_DEFAULTS, size: 32, page: 'sepia' };

describe('Reset per section', () => {
  it('knows which sections differ from the defaults', () => {
    expect(isDefault('reading', look, mine, defaults)).toBe(false);
    expect(isDefault('glow', look, mine, defaults)).toBe(true);
    expect(isDefault('storage', look, mine, defaults)).toBe(false);
  });
  it('resets only its own values, and undo has them all', () => {
    expect(defaultsOf('storage', defaults)).toEqual({ look: {}, set: { compressAudio: true, compressKbps: 24 } });
    expect(valuesOf('storage', look, mine).set).toEqual({ compressAudio: true, compressKbps: 64 });
  });
  it('never touches folders', () => {
    const keys = Object.values(SECTIONS).flatMap((s) => s.set as readonly string[]);
    expect(keys).not.toEqual(expect.arrayContaining(['booksDir']));
    expect(keys).not.toEqual(expect.arrayContaining(['python']));
    expect(keys).not.toEqual(expect.arrayContaining(['modelsDir', 'aloudDir']));
  });
  it('ignores custom colors nobody sees', () => {
    expect(isDefault('look', { ...LOOK_DEFAULTS, cPage: '#123456' }, defaults, defaults)).toBe(true);
  });
});

describe('Settings file', () => {
  const text = exportText(mine, look, labels, new Date(0));
  it('comes back the same', () => {
    const t = readTransfer(text);
    expect(t.look).toEqual(look);
    expect(t.set).toMatchObject({ compressKbps: 64, startDefault: 'all' });
    expect(t.labels).toEqual(labels);
  });
  it('leaves this PC’s folders and the YouTube login out', () => {
    expect(text).not.toContain('D:/Books');
    expect(text).not.toContain('G:/py.exe');
    expect(text).not.toContain('firefox');
  });
  it('drops values it can’t use', () => {
    const t = readTransfer(JSON.stringify({
      app: 'Fonema', kind: 'settings', format: 1, settings: { compressKbps: 7, autoUpdate: 'yes', booksDir: 'X:/' },
      look: { size: '32', page: 'neon', cText: 'red', glow: 90, unknown: 1, toString: 1 },
    }));
    expect(t).toEqual({ look: { glow: 90 }, set: {} });
  });
  it('a file from before labels leaves them as they are', () => {
    expect(readTransfer(JSON.stringify({ app: 'Fonema', kind: 'settings', format: 1, settings: {}, look: {} }))).not.toHaveProperty('labels');
  });
  it('says what is wrong in plain words', () => {
    for (const bad of ['', 'null', '[]', '{"hello":1}', 'PK\u0003']) expect(() => readTransfer(bad)).toThrow('isn’t a Fonema settings file');
    expect(() => readTransfer(text.replace('"format": 1', '"format": 2'))).toThrow('newer Fonema');
  });
});
