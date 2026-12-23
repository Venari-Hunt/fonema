import { useEffect, useRef, useState } from 'react';
import { clock } from '../../shared/format';
import { setLook, SHOW, useLook } from '../../shared/look';
import { Icon, Range } from '../../shared/ui';
import { SAMPLE, SAMPLE_READER, SAMPLE_SECONDS } from '../domain/sample';
// inline: Tauri serves built files without byte ranges, which seeking in audio needs
import sample from '../sample.opus?inline';

export type Tried = 'play' | 'jump' | 'size';
const VOICE = { '--tone': 'var(--color-info)' } as React.CSSProperties;

/** Intro, first screen: the reader's own lines and glow on a real narrated sample, learned by using them. */
export function TryReading({ tried, onTry }: { tried: Tried[]; onTry: (t: Tried) => void }) {
  const l = useLook();
  const audio = useRef<HTMLAudioElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [at, setAt] = useState(0);

  // drives the glow on the DOM, like reader/engine.ts: React would redraw every word on every step
  const cur = useRef(-1);
  const follow = () => {
    const p = page.current, line = p?.querySelectorAll<HTMLElement>('.ln')[SAMPLE.words[Math.max(0, cur.current)].line];
    if (!p || !line) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    p.scrollTo({ top: line.offsetTop + line.offsetHeight / 2 - p.clientHeight / 2, behavior: calm ? 'auto' : 'smooth' });
  };
  const paint = () => {
    const a = audio.current, p = page.current;
    if (!a || !p) return;
    setAt(Math.floor(a.currentTime));
    const i = SAMPLE.words.findLastIndex((w) => w.t <= a.currentTime + 0.02);
    if (i === cur.current) return;
    const before = SAMPLE.words[cur.current]?.line;
    cur.current = i;
    const now = SAMPLE.words[Math.max(0, i)];
    p.querySelectorAll('.w').forEach((e, k) => {
      e.classList.toggle('cw', k === i);
      e.classList.toggle('sp', k <= i);
      e.classList.toggle('cs', SAMPLE.words[k].s === now.s);
    });
    p.querySelectorAll('.ln').forEach((e, k) => e.classList.toggle('cur', i >= 0 && k === now.line));
    if (now.line !== before) follow();
  };
  useEffect(() => {
    paint();
    if (!playing) return;
    let f = requestAnimationFrame(function step() { paint(); f = requestAnimationFrame(step); });
    return () => cancelAnimationFrame(f);
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(follow, [l.size, l.font]);

  const play = () => { audio.current?.play().catch(() => {}); };
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (!a.paused) { a.pause(); return; }
    onTry('play');
    play();
  };
  const jump = (t: number) => {
    const a = audio.current;
    if (!a) return;
    a.currentTime = t;
    onTry('jump');
    play();
    paint();
  };
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== ' ' || (e.target as HTMLElement).closest?.('button, input')) return;
      e.preventDefault();
      toggleRef.current();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const item = (t: Tried, text: string, more?: React.ReactNode) => (
    <li>
      {tried.includes(t) ? <Icon n="circle-check" /> : <span className="ring"></span>}
      <span>{text}{tried.includes(t) && <span className="in-sr"> (done)</span>}</span>
      {more}
    </li>
  );
  return (
    <>
      <div>
        <h1 tabIndex={-1}>Read along with the voice</h1>
        <p className="in-lead">Fonema turns an audiobook into text and lights each word as it is spoken. Try it on this page.</p>
        <ul className="in-try">
          {item('play', 'Press Play, or the Space key')}
          {item('jump', 'Click any word to jump there')}
          {item('size', 'Make the text your size', <Range label="Text size" min={16} max={48} value={l.size} show={SHOW.size} onChange={(v) => { setLook('size', v); onTry('size'); }} />)}
        </ul>
      </div>
      <div className="in-stage">
        <div className="in-page lines" ref={page} onClick={(e) => {
          const t = (e.target as HTMLElement).closest<HTMLElement>('[data-at]')?.dataset.at;
          if (t) jump(+t);
        }}>
          <div className="voice" style={VOICE}><span></span><span className="vname">{SAMPLE_READER}</span></div>
          {SAMPLE.lines.map((L, i) => (
            <div className="ln" key={i} style={{ ...VOICE, '--ind': L.ind } as React.CSSProperties}>
              <button className="gut" tabIndex={-1} data-at={L.t0} aria-label={`Play from ${clock(L.t0)}`}>{clock(L.t0)}</button>
              <p className="txt">{SAMPLE.words.slice(L.from, L.to).map((w, k) => <span key={k}><span className="w" data-at={w.t}>{w.w}</span>{' '}</span>)}</p>
            </div>
          ))}
        </div>
        <div className="in-play">
          <button className="s-resume" onClick={toggle}><span className="dot"><Icon n={playing ? 'pause' : 'play'} /></span><span>{playing ? 'Pause' : ended ? 'Play again' : 'Play'}</span></button>
          <span className="in-clock">{clock(at)} / {clock(SAMPLE_SECONDS)}</span>
        </div>
        <audio ref={audio} src={sample} preload="auto" onPlay={() => { setPlaying(true); setEnded(false); }} onPause={() => setPlaying(false)} onEnded={() => setEnded(true)} />
      </div>
    </>
  );
}
