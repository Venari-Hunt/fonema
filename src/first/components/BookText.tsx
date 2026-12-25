import { useEffect, useState } from 'react';
import { TextField, type Source } from '../../add/Source';
import { Segmented } from '../../shared/ui';
import { BOOK_LINE, HEARD_LINE } from '../domain/sample';
import { T } from '../../text';

const marked = (line: string) => line.split(/[[\]]/).map((t, i) => (i % 2 ? <mark key={i}>{t}</mark> : t));

/** Intro, third screen: what the book's text fixes, on a sentence Fonema really misheard, then the file. */
export function BookText({ s, title, ready }: { s: Source; title: string; ready: boolean }) {
  const [side, setSide] = useState<'heard' | 'book'>('heard');
  useEffect(() => { if (s.text) setSide('book'); }, [s.text]);
  return (
    <>
      <div>
        <h1 tabIndex={-1}>{T.intro.text[0]}</h1>
        <p className="in-lead">{T.intro.text[1]}</p>
        {title && <p className="in-lead">{T.intro.for}<b>{title}</b></p>}
      </div>
      <div className="in-stage in-form">
        <div className={`in-cmp is-${side}`}>
          <Segmented label={T.intro.sample} value={side} onChange={setSide} options={[['heard', T.help.heard], ['book', T.help.withText]]} />
          <p aria-live="polite">{marked(side === 'heard' ? HEARD_LINE : BOOK_LINE)}</p>
        </div>
        {title && s.picks.length < 2 && <TextField s={s} later={T.intro.later} />}
        <p className="in-note">{!title ? T.intro.noBook
          : T.intro.finds(ready)}</p>
      </div>
    </>
  );
}
