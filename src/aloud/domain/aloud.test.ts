import { describe, expect, it } from 'vitest';
import type { AloudStatus, Book, SpokenVoice } from '../../shared/api';
import { SAMPLE, level, micTrouble } from './record';
import { box, isShort, timeOf, within } from './part';
import { canRead, freeName, inOrder, isAloud, makes, nameOfFile, startWith, toGet } from './voices';

const v = (id: string, lang: SpokenVoice['lang'] = '', name = id): SpokenVoice => ({ id, name, lang, given: false, note: '', path: '', style: '', pauses: '' });

describe('voices', () => {
  it('list those of the book’s language first and keep the rest in order', () => {
    const all = [v('mine'), v('joe', 'en'), v('faber', 'pt'), v('kathleen', 'en')];
    expect(inOrder(all, 'pt').map((x) => x.id)).toEqual(['mine', 'faber', 'joe', 'kathleen']);
    expect(inOrder(all, 'en').map((x) => x.id)).toEqual(['mine', 'joe', 'kathleen', 'faber']);
    expect(inOrder(all, '').map((x) => x.id)).toEqual(['mine', 'joe', 'faber', 'kathleen']);
  });
  it('start with the last one used, while it is there', () => {
    expect(startWith([v('a'), v('b')], 'b')).toBe('b');
    expect(startWith([v('a'), v('b')], 'gone')).toBe('a');
    expect(startWith([], 'gone')).toBe('');
  });
  it('have names of their own', () => {
    expect(freeName('My voice', [])).toBe('My voice');
    expect(freeName('My voice', [v('1', '', 'my voice'), v('2', '', 'My voice 2')])).toBe('My voice 3');
    expect(nameOfFile('D:\\Audio\\Aunt_Rosa.old.m4a')).toBe('Aunt Rosa.old');
    expect(nameOfFile('/a/b/clip.mp3')).toBe('clip');
  });
});

describe('a book read aloud', () => {
  const b = (source: string, status: string) => ({ source, status }) as Book;
  it('is one only until its audio is whole', () => {
    expect([isAloud(b('voice:own-1-0', 'downloading')), isAloud(b('voice:own-1-0', 'transcribing')), isAloud(b('https://a.b/c.mp3', 'downloading'))]).toEqual([true, false, false]);
  });
  it('takes less time to make than to hear', () => expect(makes(3600)).toBeLessThan(3600));
});

describe('what the PC needs', () => {
  const s = (more: Partial<AloudStatus> = {}): AloudStatus => ({ gpu: 'RTX', memory: 8188, engine: true, models: ['full'], model: '', best: 'full', lang: 'en', ...more });
  it('is only what is missing', () => {
    expect(toGet(s())).toBeNull();
    expect(toGet(s({ model: 'light' }))).toEqual({ get: 3, disk: 3 });
    expect(toGet(s({ engine: false, models: [] }))).toEqual({ get: 8, disk: 10 });
  });
  it('is a card with enough memory, or one that doesn’t say', () => expect([canRead(s()), canRead(s({ memory: 4096 })), canRead(s({ gpu: '' })), canRead(s({ memory: 0 }))]).toEqual([true, false, false, true]));
});

describe('the part of a long recording', () => {
  it('stays inside it', () => expect([within(-3, 20, 100), within(50, 20, 100), within(95, 20, 100), within(5, 20, 12)]).toEqual([0, 50, 80, 0]));
  it('can be seen also in a day of sound, up to its end', () => {
    const b = box(86380, 20, 86400);
    expect(b.width).toBeGreaterThan(0.5);
    expect(b.left + b.width).toBeLessThanOrEqual(100);
  });
  it('starts at a time that was typed', () => expect([timeOf('1:02:03'), timeOf(' 2:03 '), timeOf('45'), timeOf('soon'), timeOf('')]).toEqual([3723, 123, 45, null, null]));
  it('is all of a short one', () => expect([isShort(20), isShort(600)]).toEqual([true, false]));
});

describe('a recording', () => {
  it('moves the meter from silence to full', () => {
    expect(level(new Float32Array(100))).toBe(0);
    expect(level(new Float32Array(0))).toBe(0);
    expect(level(new Float32Array(100).fill(1))).toBe(1);
    const soft = level(new Float32Array(100).fill(0.03)), loud = level(new Float32Array(100).fill(0.3));
    expect(soft).toBeGreaterThan(0.3);
    expect(loud).toBeGreaterThan(soft);
  });
  it('has a text that takes 17 to 23 seconds to read', () => {
    for (const t of Object.values(SAMPLE)) { const secs = t.split(' ').length / 2.5; expect(secs).toBeGreaterThan(17); expect(secs).toBeLessThan(23); expect(t).toContain('?'); }
  });
  it('says why the microphone didn’t open', () => {
    const e = (name: string) => Object.assign(new Error('x'), { name });
    expect([micTrouble(e('NotAllowedError')), micTrouble(e('NotFoundError')), micTrouble(e('NotReadableError')), micTrouble('x')]).toEqual(['blocked', 'none', 'busy', 'busy']);
  });
});
