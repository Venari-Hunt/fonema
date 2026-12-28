import { afterEach, beforeEach, expect, test, vi } from 'vitest';

type State = { position: number; duration: number; playing: boolean; moving: boolean; ready: boolean; ended: boolean; speed: number; sleeping: boolean; jumped?: boolean; at?: number; heard?: boolean };
let hear: (s: State) => void = () => {};
const calls: [string, Record<string, unknown>][] = [];
let answer: (command: string) => Promise<State | void> = async () => {};
vi.mock('@tauri-apps/api/core', () => ({
  addPluginListener: async (_: string, event: string, f: (s: State) => void) => { if (event === 'state') hear = f; return { unregister: async () => {} }; },
  invoke: (command: string, args: Record<string, unknown>) => { calls.push([command.split('|')[1], args]); return answer(command.split('|')[1]); },
}));

let now = 0;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { userAgent: 'test' });
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('document', { hidden: false });
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  calls.length = 0;
  answer = async () => {};
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const state = (p: Partial<State>): State => ({ position: 0, duration: 1000, playing: true, moving: true, ready: true, ended: false, speed: 1, sleeping: false, ...p });
const open = async () => {
  const { PhoneSound } = await import('./phone');
  const s = new PhoneSound(), said: string[] = [];
  for (const e of ['play', 'pause', 'seeked', 'loadedmetadata', 'ended']) s.addEventListener(e, () => said.push(e));
  await s.load({ path: '/a', title: '', author: '', cover: '', position: 100, speed: 1, volume: 1, placeFile: '', after: 0 });
  return { s, said };
};

test('it opens paused at the place', async () => {
  const { s, said } = await open();
  expect([s.currentTime, s.paused, s.readyState]).toEqual([100, true, 4]);
  expect(said).toEqual(['loadedmetadata']);
});

test('the place goes on between the answers, at the speed it plays', async () => {
  const { s } = await open();
  hear(state({ position: 100, speed: 2 }));
  now = 1500;
  expect(s.currentTime).toBeCloseTo(103);
  // waiting for the sound to come: it stands still, though it is not paused
  hear(state({ position: 103, moving: false }));
  now = 5000;
  expect([s.currentTime, s.paused]).toEqual([103, false]);
});

test('a small difference is made up little by little, a big one at once', async () => {
  const { s } = await open();
  hear(state({ position: 100 }));
  now = 1000;
  hear(state({ position: 101.1 }));
  expect(s.currentTime).toBeCloseTo(101.05);
  hear(state({ position: 140 }));
  expect(s.currentTime).toBe(140);
});

test('the time an answer took to arrive is added to its place', async () => {
  const { s } = await open();
  vi.setSystemTime(50_000);
  hear(state({ position: 100, at: 49_900, speed: 2 }));
  expect(s.currentTime).toBeCloseTo(100.2);
  // paused, it is where it is
  hear(state({ position: 100.2, at: 49_000, moving: false, playing: false }));
  expect(s.currentTime).toBeCloseTo(100.2);
  // the clock was set an hour on: an answer is never older than its question
  answer = async () => { now += 40; return state({ position: 300, at: 50_000 - 3_600_000 }); };
  s.currentTime = 300;
  await vi.advanceTimersByTimeAsync(0);
  expect(s.currentTime).toBeCloseTo(300.04);
});

test('the first sound puts the place right at once', async () => {
  const { s } = await open();
  hear(state({ position: 100 }));
  now = 200;
  hear(state({ position: 100.01, heard: true }));
  expect(s.currentTime).toBeCloseTo(100.01);
});

test('what the service said before it was asked something is old', async () => {
  const { s } = await open();
  let done: (x: State) => void = () => {};
  answer = () => new Promise((r) => { done = r; });
  s.currentTime = 500;
  hear(state({ position: 101, playing: false, moving: false }));
  expect(s.currentTime).toBe(500);
  done(state({ position: 500.02, playing: false, moving: false }));
  await vi.advanceTimersByTimeAsync(0);
  expect(s.currentTime).toBeCloseTo(500.02);
});

test('play and pause from the lock screen reach the reader once', async () => {
  const { s, said } = await open();
  said.length = 0;
  hear(state({ position: 100 }));
  hear(state({ position: 100.1 }));
  hear(state({ position: 101, playing: false, moving: false }));
  expect(said).toEqual(['play', 'pause']);
  expect(s.paused).toBe(true);
});

test('a skip on the lock screen counts as a seek', async () => {
  const { said } = await open();
  said.length = 0;
  hear(state({ position: 115, playing: false, moving: false, jumped: true }));
  expect(said).toEqual(['seeked']);
});

test('the same speed or volume is not sent again', async () => {
  const { s } = await open();
  calls.length = 0;
  s.playbackRate = 1;
  s.volume = 1;
  s.playbackRate = 1.5;
  expect(calls).toEqual([['speed', { rate: 1.5 }]]);
});
