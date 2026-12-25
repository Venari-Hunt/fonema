import { useEffect, useState } from 'react';
import { TextField, type Source } from '../../add/Source';
import { Segmented } from '../../shared/ui';
import { BOOK_LINE, HEARD_LINE } from '../domain/sample';

const marked = (line: string) => line.split(/[[\]]/).map((t, i) => (i % 2 ? <mark key={i}>{t}</mark> : t));

/** Intro, third screen: what the book's text fixes, on a sentence Fonema really misheard, then the file. */
export function BookText({ s, title, ready }: { s: Source; title: string; ready: boolean }) {
  const [side, setSide] = useState<'heard' | 'book'>('heard');
  useEffect(() => { if (s.text) setSide('book'); }, [s.text]);
  return (
    <>
      <div>
        <h1 tabIndex={-1}>Give it the book’s text</h1>
        <p className="in-lead">Optional. Without it, words are as heard and names can come out misspelled. With it, they match the book.</p>
        {title && <p className="in-lead">For <b>{title}</b></p>}
      </div>
      <div className="in-stage in-form">
        <div className={`in-cmp is-${side}`}>
          <Segmented label="Sample sentence" value={side} onChange={setSide} options={[['heard', 'As heard'], ['book', 'With the book’s text']]} />
          <p aria-live="polite">{marked(side === 'heard' ? HEARD_LINE : BOOK_LINE)}</p>
        </div>
        {title && s.picks.length < 2 && <TextField s={s} later="You can add it later: right-click the book in the library" />}
        <p className="in-note">{!title ? 'No book added yet. You can add one from the library at any time.'
          : `Fonema finds the language and the voices by itself. ${ready ? 'You can start listening in about a minute.' : 'It starts when setup is done.'}`}</p>
      </div>
    </>
  );
}
