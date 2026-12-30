import { addPluginListener, invoke } from '@tauri-apps/api/core';
import { useSyncExternalStore } from 'react';

/**
 * The Android app (docs/phone.md). The sound is played by a service of the phone (PlaybackService.kt), so it goes on with the
 * screen off, when a web page is put to sleep. PhoneSound stands where the reader has an <audio> on the PC.
 */
export const isPhone = /Android/.test(navigator.userAgent) || (import.meta.env.MODE === 'mock' && new URLSearchParams(location.search).has('phone'));

/** The phone lies on its side. Asked of the screen, not the page: a keyboard also leaves a page wider than tall. A tablet is wide by nature. */
const lying = () => isPhone && /^landscape/.test(screen.orientation?.type ?? '') && Math.min(screen.width, screen.height) < 600;
const onTurn = (f: () => void) => {
  screen.orientation?.addEventListener('change', f);
  addEventListener('resize', f);
  return () => { screen.orientation?.removeEventListener('change', f); removeEventListener('resize', f); };
};
export const useLying = () => useSyncExternalStore(onTurn, lying);

/** What the reader needs of an <audio>. */
export type Sound = {
  currentTime: number; playbackRate: number; volume: number;
  readonly paused: boolean; readonly readyState: number;
  play(): Promise<void>; pause(): void;
} & EventTarget;

export type PhoneState = { position: number; duration: number; playing: boolean; moving: boolean; ready: boolean; ended: boolean; speed: number; sleeping: boolean; jumped?: boolean; error?: string;
  /** Date.now() when the place was read; and the first sound of a start or a jump just came out */
  at?: number; heard?: boolean };
export type PhoneLoad = { path: string; title: string; author: string; cover: string; position: number; speed: number; volume: number; placeFile: string; after: number };

/** `alone`: the next night installs it, with nothing to tap */
export type NewVersion = { version: string; alone: boolean; download(): Promise<void>; install(): Promise<void> };

// what Kotlin says of a failure comes wrapped ({ message }); everything else here, and Rust, says it as plain words
const call = <R = void>(command: string, args: Record<string, unknown> = {}) => invoke<R>(`plugin:phone|${command}`, args)
  .catch((e) => { throw (e as { message?: string } | null)?.message ?? e; });

export const phone = {
  keepScreen: (on: boolean) => call('keep_screen', { on }),
  /** the bars at the top and bottom of the screen, in the page's color */
  bars: (light: boolean, color: string) => call('bars', { light, color }),
  /** the screen turns with the phone, whatever Android's auto-rotate says; off = as Android has it */
  turn: (on: boolean) => call('turn', { on }),
  /** Android's bar at the top goes away */
  hush: (on: boolean) => call('hush', { on }),
  /** goes behind the other apps */
  leave: () => call('leave'),
  /** whether the books folder can be read */
  files: () => call<{ ok: boolean }>('files').then((x) => x.ok),
  /** opens Android's own switch for it */
  askFiles: () => call('ask_files'),
  browse: (url: string) => call('browse', { url }),
  /** a newer version of the app (Updates.kt), or null; 'later' = it didn't look, on a network paid by the megabyte */
  newVersion: async (byHand: boolean): Promise<NewVersion | null | 'later'> => {
    const v = await call<{ version: string; alone: boolean; later: boolean }>('update_look', { byHand });
    if (v.later) return 'later';
    return v.version ? { ...v, download: () => call('update_get'), install: () => call('update_put') } : null;
  },
  /** whether Android lets Fonema install it, and Android's own switch for that */
  mayInstall: () => call<{ ok: boolean }>('update_may').then((x) => x.ok),
  askInstall: () => call('update_ask'),
  /** new versions install while the phone rests */
  updateAlone: (on: boolean) => call('update_alone', { on }),
  /** seconds from now, or a place in the book; neither = off */
  sleep: (at: { after?: number; place?: number; fade: boolean } | null) => call('sleep', at ?? {}),
  /** the app is on screen again */
  onBack: (f: (files: boolean) => void) => addPluginListener<{ files: boolean }>('phone', 'back', (x) => f(x.files)),
};

/** The place shown leads or trails the service's by less than this many seconds: it is drawn closer, not set. */
const NEAR = 0.25;
const ASK_MS = 2000;

export class PhoneSound extends EventTarget implements Sound {
  private pos = 0;
  private at = performance.now();
  private rate = 1;
  private vol = 1;
  private on = false;
  private moving = false;
  private ready = false;
  private duration = 0;
  /** calls not answered yet: what the service says meanwhile is from before them */
  private open = 0;
  private asking: ReturnType<typeof setInterval>;
  private listener = addPluginListener<PhoneState>('phone', 'state', (s) => this.hear(s));
  /** tells what the sleep timer does, which goes on in the service */
  onSleeping: (on: boolean) => void = () => {};

  constructor() {
    super();
    this.listener.catch(() => {});
    // between its answers the place is counted here, frame by frame
    this.asking = setInterval(() => { if (this.on && !document.hidden) this.ask('state'); }, ASK_MS);
  }

  private get now() { return this.moving ? this.pos + ((performance.now() - this.at) / 1000) * this.rate : this.pos; }
  private set(t: number) { this.pos = t; this.at = performance.now(); }

  private ask(command: string, args?: Record<string, unknown>) {
    this.open++;
    const from = performance.now();
    return call<PhoneState>(command, args).then(
      (s) => { this.open--; if (s) this.hear(s, performance.now() - from); },
      (e) => { this.open--; throw e; },
    );
  }

  /** `most`: an answer can't be older than its question, whatever the clock says. */
  private hear(s: PhoneState, most = 10_000) {
    if (s.error) this.dispatchEvent(new CustomEvent('error', { detail: s.error }));
    if (this.open || !this.ready) return;
    // the voice went on while this was on its way: without that, the glow trails it by as much, always
    const old = s.moving && s.at ? Math.min(most, Math.max(0, Date.now() - s.at)) : 0;
    const was = this.now, place = s.position + (old / 1000) * s.speed, off = place - was;
    this.set(this.moving && s.moving && !s.jumped && !s.heard && Math.abs(off) < NEAR ? was + off / 2 : place);
    this.moving = s.moving;
    this.rate = s.speed;
    this.duration = s.duration || this.duration;
    this.onSleeping(s.sleeping);
    this.turn(s.playing);
    if (s.jumped) this.dispatchEvent(new Event('seeked'));
    if (s.ended) this.dispatchEvent(new Event('ended'));
  }

  private turn(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.dispatchEvent(new Event(on ? 'play' : 'pause'));
  }

  /** Opens a book's audio at its place, paused. */
  async load(a: PhoneLoad) {
    this.ready = false;
    this.moving = false;
    this.on = false;
    this.rate = a.speed;
    this.vol = a.volume;
    await call('load', a);
    this.set(a.position);
    this.ready = true;
    this.dispatchEvent(new Event('loadedmetadata'));
  }

  get readyState() { return this.ready ? 4 : 0; }
  get paused() { return !this.on; }
  get currentTime() { return this.duration ? Math.min(this.duration, this.now) : this.now; }
  set currentTime(t: number) {
    this.set(t);
    this.ask('seek', { to: t }).then(() => this.dispatchEvent(new Event('seeked')), () => {});
  }
  get playbackRate() { return this.rate; }
  set playbackRate(rate: number) {
    if (rate === this.rate) return;
    this.set(this.now);
    this.rate = rate;
    this.ask('speed', { rate }).catch(() => {});
  }
  get volume() { return this.vol; }
  set volume(volume: number) {
    if (volume === this.vol) return;
    this.vol = volume;
    call('volume', { volume }).catch(() => {});
  }

  play() {
    this.turn(true);
    return this.ask('play');
  }

  pause() {
    this.set(this.now);
    this.moving = false;
    this.turn(false);
    this.ask('pause').catch(() => {});
  }

  /** The reader closed: the service forgets the book. */
  close() {
    clearInterval(this.asking);
    this.listener.then((l) => l.unregister()).catch(() => {});
    call('close').catch(() => {});
  }
}
