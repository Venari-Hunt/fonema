import { useEffect, useRef, useState } from 'react';
import { api, type Book, type Voice } from '../shared/api';
import { clock } from '../shared/format';
import { setLook } from '../shared/look';
import { useModal } from '../shared/focus';
import { Icon, Radios, Segmented } from '../shared/ui';
import { T } from '../text';

/** A voice's colors, named in T.look.voices; 'text' is the page's own, for a voice that should not stand out. */
export const COLORS = ['info', 'violet', 'teal', 'warning', 'positive', 'negative', 'accent', 'text'];
const nextColor = (c: string) => COLORS[(COLORS.indexOf(c) + 1) % COLORS.length];

/** Plays a few seconds of one voice from the book's audio, for "Hear". */
export function useHear(book: Book) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const stop = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    let a: HTMLAudioElement | null = null;
    if (book.audio) api.audioUrl(book.id).then((u) => { a = new Audio(u); audio.current = a; });
    return () => { a?.pause(); clearTimeout(stop.current); };
  }, [book.id, book.audio]);
  return (t: number) => {
    const a = audio.current;
    if (!a || t < 0) return;
    clearTimeout(stop.current);
    a.currentTime = t;
    a.play();
    stop.current = setTimeout(() => a.pause(), 5000);
  };
}

/** Asked the first time a book opens: what only exists after transcribing (the voices) and how to read this book. */
export function FirstOpen({ book, onDone }: { book: Book; onDone: () => void }) {
  const total = book.voices.reduce((s, v) => s + v.secs, 0) || 1;
  const big = book.voices.reduce((b, v, i) => (v.secs > book.voices[b].secs ? i : b), 0);
  // edits by voice index over the live list: transcription can find more voices while this is open
  const [edits, setEdits] = useState<Record<number, Partial<Voice>>>({});
  const voices: Voice[] = book.voices.map((v, i) => ({ ...v, name: v.name || (i === big ? T.book.narrator : ''), ...edits[i] }));
  const edit = (i: number, e: Partial<Voice>) => setEdits({ ...edits, [i]: { ...edits[i], ...e } });
  const shown = voices.map((v, i) => [v, i] as const).filter(([v]) => v.secs > 0);
  const [names, setNames] = useState<'change' | 'never'>(book.showNames === 'never' ? 'never' : 'change');
  const epub = book.textFile.endsWith('.epub');
  const [layout, setLayout] = useState<'lines' | 'book' | 'page'>(book.layout === 'book' || (epub && book.layout === 'page') ? book.layout as 'book' | 'page' : 'lines');
  const ch1 = book.chapters.length > 1 && book.chapters[0].start < 1 && /intro|opening|welcome|channel|abertura/i.test(book.chapters[0].title) ? book.chapters[1] : null;
  const [from, setFrom] = useState<'ch' | 'zero'>(ch1 ? 'ch' : 'zero');
  const hear = useHear(book);

  const save = async (skip: boolean) => {
    await api.updateBook(book.id, skip ? { firstOpened: true } : {
      firstOpened: true, voices, showNames: names, layout,
      startAt: from === 'ch' && ch1 ? ch1.start : 0, ...(from === 'ch' && ch1 && book.position < ch1.start ? { position: ch1.start } : {}),
    });
    if (!skip) setLook('layout', layout);
    onDone();
  };

  const dlg = useRef<HTMLDivElement>(null);
  useModal(dlg, () => save(true));

  return (
    <>
      <div className="scrim"></div>
      <div className="dlg" ref={dlg} tabIndex={-1} role="dialog" aria-label={T.intro.before} aria-modal="true">
        <div className="dialog-head"><h2>{T.intro.before}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={() => save(true)}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll">
          <p className="muted intro-p">{T.intro.voices(shown.length, book.status !== 'ready')}</p>
          <div className="list voices">
            {shown.map(([v, i]) => (
              <div className="list-row" key={i}>
                <button className="btn btn-ghost btn-sm swatch" aria-label={T.intro.colorOf(i + 1, T.look.voices[v.color] ?? v.color)}
                  onClick={() => edit(i, { color: nextColor(v.color) })}>
                  <span className="vdot big" style={{ '--tone': `var(--color-${v.color})` } as React.CSSProperties}></span><Icon n="chevron-down" c="icon-sm" />
                </button>
                <span className="list-main"><input className="input" value={v.name} placeholder={i === 0 ? T.book.narrator : T.book.voice(i + 1)} aria-label={T.set.nameOf(i + 1)}
                  onChange={(e) => edit(i, { name: e.target.value })} /></span>
                <span className="list-trail"><span className="muted tnum">{Math.round((v.secs / total) * 100)}%</span><button className="btn btn-ghost btn-sm" disabled={v.sample < 0} onClick={() => hear(v.sample)}><Icon n="play" c="icon-sm" /> {T.set.hear}</button></span>
              </div>
            ))}
          </div>
          <div className="two">
            <div className="field"><label>{T.set.showNames}</label><Segmented label={T.set.showNames} value={names} onChange={setNames} options={[['change', T.set.whenChange], ['never', T.set.never]]} /></div>
            <div className="field"><label>{T.set.layout[0]}</label><Segmented label={T.set.layout[0]} value={layout} onChange={setLayout} options={[['lines', T.look.layouts.lines], ['book', T.look.layouts.book], ...(epub ? [['page', T.look.layouts.page] as ['page', string]] : [])]} /></div>
          </div>
          <div className="field"><label>{T.intro.from}</label>
            <Radios label={T.intro.from} value={from} onChange={setFrom} options={[
              ...(ch1 ? [['ch', ch1.title, T.intro.skips(clock(ch1.start), book.chapters[0].title.toLowerCase())] as ['ch', string, string]] : []),
              ['zero', T.intro.veryStart, '0:00'],
            ]} />
          </div>
        </div>
        <div className="dialog-foot"><span className="muted foot-hint">{T.intro.hint}</span><button className="btn" onClick={() => save(true)}>{T.intro.skipBtn}</button><button className="btn btn-primary" onClick={() => save(false)}><Icon n="play" /> {T.intro.go}</button></div>
      </div>
    </>
  );
}
