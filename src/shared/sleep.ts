import { useSyncExternalStore } from 'react';
import { api } from './api';
import { isPhone, phone, type Sound } from './phone';

/**
 * Sleep timer (owner, 2026-12-22: "copy/be inspired by the way it works on Noctívago"). Runs on the clock like
 * Noctívago's (a pause doesn't stop it), or to the end of the chapter on the audio. At the end: pause, then the screen off,
 * the PC to sleep or shut down; the last two first warn for 30 s. With Fade out, the voice gets quieter over the last
 * 30 s and the place goes back 30 s, to a little before you drifted off.
 * On the phone the player's service does all of it (PlaybackService.kt), since this page sleeps with the screen; here only
 * the time left is counted, and `phoneSleeping` tells when it is over.
 */
export type SleepAct = 'pause' | 'screen' | 'sleep' | 'shutdown';
export type SleepState = {
  running: boolean;
  /** clock mode: when it ends (ms since epoch); chapter mode: null */
  endsAt: number | null;
  /** chapter mode: the audio time it ends at */
  chapterAt: number | null;
  /** the whole length when started or extended (ms), for the ring */
  total: number;
  /** what is left now (ms), updated each tick */
  left: number;
  act: SleepAct;
  fade: boolean;
  fading: boolean;
  /** Sleep PC or Shut down about to happen: when (ms since epoch) */
  warnUntil: number | null;
};

export const FADE_MS = 30000;
const BACK_S = 30;
const WARN_MS = 30000;

let st: SleepState = { running: false, endsAt: null, chapterAt: null, total: 0, left: 0, act: 'pause', fade: true, fading: false, warnUntil: null };
const subs = new Set<() => void>();
const put = (p: Partial<SleepState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };

/** The open reader's audio; the timer acts on it. */
type Player = { audio: Sound; volume: () => number };
let player: Player | null = null;
let tickT: ReturnType<typeof setInterval> | undefined;
let warnT: ReturnType<typeof setTimeout> | undefined;

export function setSleepPlayer(p: Player | null) {
  // the warning goes with the reader, and nothing may switch the PC off without one
  if (!p && player) { cancelSleep(); cancelWarning(); }
  player = p;
}

function leftNow() {
  if (st.endsAt !== null) return st.endsAt - Date.now();
  if (st.chapterAt !== null && player) return ((st.chapterAt - player.audio.currentTime) / (player.audio.playbackRate || 1)) * 1000;
  return 0;
}

function tick() {
  if (!st.running) return;
  const left = leftNow();
  if (isPhone) { put({ left: Math.max(0, left), fading: st.fade && left <= FADE_MS }); return; }
  const a = player?.audio;
  if (st.fade && a && left <= FADE_MS && left > 0) {
    a.volume = Math.max(0, player!.volume() * (left / FADE_MS));
    if (!st.fading) put({ fading: true });
  }
  if (left <= 0) { finish(); return; }
  put({ left });
}

function restoreVolume() {
  if (player) player.audio.volume = player.volume();
}

function finish() {
  clearInterval(tickT);
  const a = player?.audio;
  if (a && !a.paused) {
    a.pause();
    if (st.fade) a.currentTime = Math.max(0, a.currentTime - BACK_S);
  }
  restoreVolume();
  const act = st.act;
  put({ running: false, fading: false, left: 0, endsAt: null, chapterAt: null });
  if (act === 'screen') api.powerAction('screen').catch(() => {});
  if (act === 'sleep' || act === 'shutdown') {
    put({ warnUntil: Date.now() + WARN_MS });
    warnT = setTimeout(() => goNow(), WARN_MS);
  }
}

/** Gives the timer to the phone's player, as it stands now. */
function tellPhone() {
  if (!isPhone) return;
  asked = Date.now();
  phone.sleep(st.running ? (st.endsAt !== null ? { after: Math.max(0, st.endsAt - Date.now()) / 1000, fade: st.fade } : { place: st.chapterAt ?? 0, fade: st.fade }) : null).catch(() => {});
}
let asked = 0;
/** What the phone's player says of its timer; an answer from just before it was asked doesn't count. */
export function phoneSleeping(on: boolean) {
  if (on || !st.running || Date.now() - asked < 1500) return;
  clearInterval(tickT);
  put({ running: false, fading: false, left: 0, endsAt: null, chapterAt: null });
}

/** The warning's "Now". */
export function goNow() {
  clearTimeout(warnT);
  const act = st.act;
  put({ warnUntil: null });
  if (act === 'sleep' || act === 'shutdown') api.powerAction(act).catch(() => {});
}

/** The warning's "Cancel": the PC stays on. */
export function cancelWarning() {
  clearTimeout(warnT);
  put({ warnUntil: null });
}

/** minutes > 0: on the clock; minutes = 'chapter': until audio time chapterAt. */
export function startSleep(minutes: number | 'chapter', act: SleepAct, fade: boolean, chapterAt = 0) {
  clearInterval(tickT);
  clearTimeout(warnT);
  restoreVolume();
  if (minutes === 'chapter') {
    put({ running: true, endsAt: null, chapterAt, act, fade, fading: false, warnUntil: null });
    put({ total: leftNow(), left: leftNow() });
  } else {
    const ms = minutes * 60000;
    put({ running: true, endsAt: Date.now() + ms, chapterAt: null, total: ms, left: ms, act, fade, fading: false, warnUntil: null });
  }
  tickT = setInterval(tick, 250);
  tellPhone();
}

/** Add 15 min: in chapter mode it turns into a clock timer from what is left. */
export function addSleep(minutes = 15) {
  if (!st.running) return;
  const left = Math.max(0, leftNow()) + minutes * 60000;
  restoreVolume();
  put({ endsAt: Date.now() + left, chapterAt: null, total: Math.max(st.total, left), left, fading: false });
  tellPhone();
}

export function cancelSleep() {
  clearInterval(tickT);
  restoreVolume();
  const was = st.running;
  put({ running: false, fading: false, endsAt: null, chapterAt: null, left: 0 });
  if (was) tellPhone();
}

export const getSleep = () => st;
export const useSleep = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => st);
