import { useCallback, useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { SpokenVoice } from '../shared/api';

/** Plays one sound at a time; `playing` is its key (a voice's id). */
export function useSound() {
  const [playing, setPlaying] = useState('');
  const sound = useRef<HTMLAudioElement | null>(null);
  const stop = useCallback(() => { sound.current?.pause(); sound.current = null; setPlaying(''); }, []);
  useEffect(() => stop, [stop]);
  const play = useCallback((key: string, src: string) => {
    stop();
    const a = sound.current = new Audio(src);
    // only its own end: another one may be playing by then
    const over = () => { if (sound.current === a) stop(); };
    a.onended = over;
    a.play().catch(over);
    setPlaying(key);
  }, [stop]);
  const toggle = (v: SpokenVoice) => { if (playing === v.id) stop(); else play(v.id, convertFileSrc(v.path)); };
  return { playing, toggle, play, stop };
}

/** A WAV as an address: the security policy lets data: play, not blob:. */
export const wavUrl = (wav: ArrayBuffer) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result as string);
  r.onerror = () => no(r.error);
  r.readAsDataURL(new Blob([wav], { type: 'audio/wav' }));
});
