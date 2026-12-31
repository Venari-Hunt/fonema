import { useCallback, useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { SpokenVoice } from '../shared/api';

/** Plays one recording at a time; `playing` is its voice's id. */
export function useSound() {
  const [playing, setPlaying] = useState('');
  const sound = useRef<HTMLAudioElement | null>(null);
  const stop = useCallback(() => { sound.current?.pause(); sound.current = null; setPlaying(''); }, []);
  useEffect(() => stop, [stop]);
  const toggle = (v: SpokenVoice) => {
    const was = playing;
    stop();
    if (was === v.id) return;
    const a = sound.current = new Audio(convertFileSrc(v.path));
    // only its own end: another one may be playing by then
    const over = () => { if (sound.current === a) stop(); };
    a.onended = over;
    a.play().catch(over);
    setPlaying(v.id);
  };
  return { playing, toggle, stop };
}
