import { beforeEach, expect, test, vi } from 'vitest';

// the phone's updates (Updates.kt, docs/updates.md): what the page asks of it, and when the toast may come
const calls: string[] = [];
let own = '0.1.1', autoUpdate = false;
let may: boolean, version: string, alone: boolean, later: boolean, install: () => Promise<void>;
const back: ((x: { files: boolean }) => void)[] = [];
let restore: { reader: { playing: boolean } | null } | null;
const phoneSide = async (cmd: string) => {
  calls.push(cmd);
  switch (cmd) {
    case 'update_look': return later ? { later: true } : { version, alone };
    case 'update_may': return { ok: may };
    case 'update_put': return install();
  }
};
vi.mock('@tauri-apps/api/core', () => ({
  addPluginListener: async (_: string, event: string, f: (x: { files: boolean }) => void) => { if (event === 'back') back.push(f); return { unregister: async () => {} }; },
  invoke: (cmd: string) => phoneSide(cmd.split('|')[1]),
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => own }));
vi.mock('./look', () => ({ flushLook: async () => {} }));
vi.mock('./api', () => ({ api: {
  saveRestore: async (r: typeof restore) => { restore = r; }, takeRestore: async () => { restore = null; },
  prepareUpdate: async () => { calls.push('prepareUpdate'); }, settings: async () => ({ autoUpdate }),
} }));

const open = async () => {
  vi.resetModules();
  const u = await import('./updates');
  let now = {} as import('./updates').UpdateState;
  const see = () => { now = u.now(); return now; };
  u.startUpdates();
  return { u, see };
};
beforeEach(() => {
  vi.stubGlobal('navigator', { userAgent: 'Android' });
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('document', { hidden: false });
  calls.length = 0; back.length = 0; restore = null;
  own = '0.1.1'; autoUpdate = false;
  may = true; version = '0.1.2'; alone = false; later = false; install = () => new Promise(() => {});
});

test('one that the night installs brings no toast, one that can’t does', async () => {
  alone = true;
  const { u, see } = await open();
  u.setAuto(true);
  await u.checkForUpdate();
  expect(see()).toMatchObject({ phase: 'ready', offer: false });
  u.setAuto(false);
  expect(see()).toMatchObject({ offer: true, countdown: false });
});

test('a release looks by itself, a copy built by hand never does', async () => {
  vi.stubEnv('DEV', false);
  vi.useFakeTimers();
  autoUpdate = true;
  try {
    await open();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toContain('update_look');
    calls.length = 0;
    own = '0.1.0';
    await open();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).not.toContain('update_look');
  } finally { vi.useRealTimers(); vi.unstubAllEnvs(); }
});

test('it never counts down on the phone: Android would not open Fonema again', async () => {
  const { u, see } = await open();
  u.setAuto(true);
  await u.checkForUpdate();
  expect(see()).toMatchObject({ offer: true, countdown: false });
});

test('Update now opens Android’s switch once, and goes on when it is on', async () => {
  may = false;
  const { u, see } = await open();
  await u.checkForUpdate();
  expect(see().ask).toBe(true);
  await u.installUpdate();
  expect(calls).toContain('update_ask');
  expect(calls).not.toContain('update_put');
  // back with the switch still off: it stays as it was
  back[0]({ files: true });
  await vi.waitFor(() => expect(calls.at(-1)).toBe('update_may'));
  expect(calls).not.toContain('update_put');
  await u.installUpdate();
  may = true;
  back[0]({ files: true });
  await vi.waitFor(() => expect(calls).toContain('update_put'));
  expect(see().phase).toBe('installing');
});

test('it keeps the place, without playing on when the app is opened again', async () => {
  const { u } = await open();
  u.setReader({ take: async () => ({ book: 'a', position: 5, playing: true, mode: 'listen', speed: 1, vol: 100 }), resume: () => {} });
  await u.checkForUpdate();
  u.installUpdate();
  await vi.waitFor(() => expect(calls).toContain('update_put'));
  expect(restore?.reader).toMatchObject({ position: 5, playing: false });
  expect(calls).not.toContain('prepareUpdate');
});

test('No to Android’s question is Later; a refusal says why and plays on', async () => {
  const resume = vi.fn();
  const { u, see } = await open();
  u.setReader({ take: async () => ({ book: 'a', position: 5, playing: true, mode: 'listen', speed: 1, vol: 100 }), resume });
  await u.checkForUpdate();
  install = async () => { throw { message: 'cancelled' }; };
  await u.installUpdate();
  expect(see()).toMatchObject({ phase: 'ready', offer: false });
  install = async () => { throw { message: 'Android blocked the new version.' }; };
  await u.installUpdate();
  expect(see()).toMatchObject({ phase: 'failed', note: 'Android blocked the new version.' });
  expect(resume).toHaveBeenCalledTimes(2);
  expect(restore).toBe(null);
});

test('on a network paid by the megabyte it says nothing of being up to date', async () => {
  later = true;
  const { u, see } = await open();
  await u.checkForUpdate(false);
  expect(see()).toMatchObject({ phase: 'idle', note: '', checkedAt: 0 });
});
