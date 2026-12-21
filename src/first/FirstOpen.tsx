import { useEffect, useRef, useState } from 'react';
import { api, type Book, type Voice } from '../shared/api';
import { clock } from '../shared/format';
import { setLook } from '../shared/look';
import { Icon, Segmented } from '../shared/ui';

export const COLORS: [string, string][] = [['info', 'Blue'], ['violet', 'Violet'], ['teal', 'Teal'], ['warning', 'Amber'], ['positive', 'Green'], ['negative', 'Red'], ['accent', 'Accent']];
const nextColor = (c: string) => COLORS[(COLORS.findIndex(([k]) => k === c) + 1) % COLORS.length][0];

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
  const voices: Voice[] = book.voices.map((v, i) => ({ ...v, name: v.name || (i === big ? 'Narrator' : ''), ...edits[i] }));
  const edit = (i: number, e: Partial<Voice>) => setEdits({ ...edits, [i]: { ...edits[i], ...e } });
  const shown = voices.map((v, i) => [v, i] as const).filter(([v]) => v.secs > 0);
  const [names, setNames] = useState<'change' | 'never'>(book.showNames === 'never' ? 'never' : 'change');
  const [layout, setLayout] = useState<'lines' | 'book'>(book.layout === 'book' ? 'book' : 'lines');
  const ch1 = book.chapters.length > 1 && book.chapters[0].start < 1 && /intro|opening|welcome|channel|abertura/i.test(book.chapters[0].title) ? book.chapters[1] : null;
  const [from, setFrom] = useState<'ch' | 'zero'>(ch1 ? 'ch' : 'zero');
  const hear = useHear(book);

  const save = async (skip: boolean) => {
    await api.updateBook(book.id, skip ? { firstOpened: true } : {
      firstOpened: true, voices, showNames: names, layout,
      startAt: from === 'ch' && ch1 ? ch1.start : 0, ...(book.position < 1 && from === 'ch' && ch1 ? { position: ch1.start } : {}),
    });
    if (!skip) setLook('layout', layout);
    onDone();
  };

  return (
    <>
      <div className="scrim"></div>
      <div className="dlg" role="dialog" aria-label="Before you start" aria-modal="true">
        <div className="dialog-head"><h2>Before you start</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label="Close" onClick={() => save(true)}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll">
          <p className="muted intro-p">{shown.length > 1
            ? `Fonema found ${shown.length} voices${book.status === 'ready' ? '' : ' so far'}. Name them so the text shows who is talking.`
            : `Fonema found one voice${book.status === 'ready' ? '' : ' so far'}. Name it, or keep “Narrator”.`}</p>
          <div className="list voices">
            {shown.map(([v, i]) => (
              <div className="list-row" key={i}>
                <button className="btn btn-ghost btn-sm swatch" aria-label={`Color of voice ${i + 1}: ${COLORS.find(([k]) => k === v.color)?.[1] ?? v.color}. Click for the next color`}
                  onClick={() => edit(i, { color: nextColor(v.color) })}>
                  <span className="vdot big" style={{ '--tone': `var(--color-${v.color})` } as React.CSSProperties}></span><Icon n="chevron-down" c="icon-sm" />
                </button>
                <span className="list-main"><input className="input" value={v.name} placeholder={i === 0 ? 'Narrator' : `Voice ${i + 1}`} aria-label={`Name of voice ${i + 1}`}
                  onChange={(e) => edit(i, { name: e.target.value })} /></span>
                <span className="list-trail"><span className="muted tnum">{Math.round((v.secs / total) * 100)}%</span><button className="btn btn-ghost btn-sm" disabled={v.sample < 0} onClick={() => hear(v.sample)}><Icon n="play" c="icon-sm" /> Hear</button></span>
              </div>
            ))}
          </div>
          <div className="two">
            <div className="field"><label>Show names</label><Segmented label="Show names" value={names} onChange={setNames} options={[['change', 'When the voice changes'], ['never', 'Never']]} /></div>
            <div className="field"><label>Text layout</label><Segmented label="Text layout" value={layout} onChange={setLayout} options={[['lines', 'Lines'], ['book', 'Book']]} /></div>
          </div>
          <div className="field"><label>Start from</label>
            <div className="radio-list" role="radiogroup">
              {ch1 && (
                <button className="list-row radio-row interactive no-lead" role="radio" aria-checked={from === 'ch'} onClick={() => setFrom('ch')}><span className="list-main"><span className="list-title">{ch1.title}</span><span className="list-sub">Skips the {clock(ch1.start)} {book.chapters[0].title.toLowerCase()}</span></span><span className="radio-dot"></span></button>
              )}
              <button className="list-row radio-row interactive no-lead" role="radio" aria-checked={from === 'zero'} onClick={() => setFrom('zero')}><span className="list-main"><span className="list-title">The very start</span><span className="list-sub">0:00</span></span><span className="radio-dot"></span></button>
            </div>
          </div>
        </div>
        <div className="dialog-foot"><span className="muted foot-hint">You can change these in Settings</span><button className="btn" onClick={() => save(true)}>Skip</button><button className="btn btn-primary" onClick={() => save(false)}><Icon n="play" /> Start listening</button></div>
      </div>
    </>
  );
}
