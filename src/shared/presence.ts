import { useSyncExternalStore } from 'react';
import { api } from './api';
import { getLook } from './look';
import { isPhone, type Sound } from './phone';
import { getSleep } from './sleep';

/**
 * Are you still there (owner, 2026-12-22: "detecting if the user is still there or is away or sleeping"). While audio
 * plays, Windows is asked how long it has been since any key or mouse input anywhere on the PC. Past "Ask after", a soft
 * chime and a toast ask; any input answers. No answer in "Time to answer": the voice fades out, it pauses, and the place
 * goes back to where things went quiet, so nothing heard half-asleep is lost. Never while a sleep timer runs (that was
 * asked for already).
 */
export type Presence = { asking: boolean; until: number; paused: boolean; quietAt: number };

let st: Presence = { asking: false, until: 0, paused: false, quietAt: 0 };
const subs = new Set<() => void>();
const put = (p: Partial<Presence>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };

type Player = { audio: Sound; volume: () => number; seek: (t: number) => void };
let player: Player | null = null;
let pollT: ReturnType<typeof setInterval> | undefined;
let askT: ReturnType<typeof setInterval> | undefined;
let lastIdle = 0;
let fadeRaf = 0;

const FADE_MS = 8000;

export function setPresencePlayer(p: Player | null) {
  player = p;
  if (!p) stop();
}

/** The reader tells when it plays: polling runs only then. */
export function presencePlaying(on: boolean) {
  clearInterval(pollT);
  // only Windows tells how long nothing was touched
  if (!on || isPhone) return;
  if (st.paused) put({ paused: false });
  pollT = setInterval(poll, 15000);
}

async function idle() {
  return api.idleSeconds().catch(() => 0);
}

async function poll() {
  const l = getLook();
  if (!l.askIdle || !player || player.audio.paused || st.asking || getSleep().running) return;
  const s = await idle();
  // the reader can be gone, or paused, by the time Windows answers
  if (s >= l.askAfter * 60 && player && !player.audio.paused && !st.asking) ask(s);
}

function ask(idleS: number) {
  const l = getLook(), a = player!.audio;
  // where things went quiet: the audio time when the last input came, at the speed it plays
  const quietAt = Math.max(0, a.currentTime - idleS * (a.playbackRate || 1));
  lastIdle = idleS;
  put({ asking: true, until: Date.now() + l.askAnswer * 1000, quietAt });
  if (l.askChime) chime();
  askT = setInterval(async () => {
    const s = await idle();
    if (!st.asking) return;
    // input since we asked, also while the voice fades: the reader is here
    if (s < lastIdle) { here(); return; }
    lastIdle = s;
    if (Date.now() >= st.until && !fadeRaf) fadeAndPause();
  }, 1000);
}

/** "I'm here" (or any input). */
export function here() {
  clearInterval(askT);
  endFade();
  if (player) player.audio.volume = player.volume();
  put({ asking: false });
}

/** "Pause now": straight to the end, without the fade. */
export function pauseNow() {
  end();
}

function endFade() {
  cancelAnimationFrame(fadeRaf);
  fadeRaf = 0;
}

function fadeAndPause() {
  const a = player?.audio;
  if (!a) { end(); return; }
  const from = performance.now(), v0 = player!.volume();
  const step = () => {
    const x = (performance.now() - from) / FADE_MS;
    if (!st.asking) return;
    if (x >= 1) { end(); return; }
    a.volume = v0 * (1 - x);
    fadeRaf = requestAnimationFrame(step);
  };
  fadeRaf = requestAnimationFrame(step);
}

function end() {
  clearInterval(askT);
  endFade();
  const p = player;
  if (p) {
    p.audio.pause();
    p.audio.volume = p.volume();
    if (getLook().askBack) p.seek(st.quietAt);
  }
  put({ asking: false, paused: true });
}

export function dismissPaused() { put({ paused: false }); }

function stop() {
  clearInterval(pollT);
  clearInterval(askT);
  endFade();
  put({ asking: false, paused: false });
}

/** A soft two-note chime, quiet enough not to wake anyone who did fall asleep. */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.28;
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.08, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 1);
    });
    setTimeout(() => ctx.close(), 2000);
  } catch { /* no audio device: the toast still asks */ }
}

export const usePresence = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => st);
