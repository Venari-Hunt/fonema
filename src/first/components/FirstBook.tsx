import { ReadCard, SourceFields, TextField, type Source } from '../../add/Source';
import { clock } from '../../shared/format';
import { Icon } from '../../shared/ui';
import { FREE, type FreeBook } from '../domain/sample';
import { T } from '../../text';

/** Intro, second screen: the first book, by link or file, or a free one for someone with none at hand. */
export function FirstBook({ s, free, onAddAgain }: { s: Source; free?: FreeBook; onAddAgain: () => void }) {
  return (
    <>
      <div>
        <h1 tabIndex={-1}>{T.library.first}</h1>
        <p className="in-lead">{T.intro.first}</p>
      </div>
      <div className="in-stage in-form">
        <SourceFields s={s} named={free} onAddAgain={onAddAgain} />
        {s.reading && <><TextField s={s} /><ReadCard s={s} /></>}
        {s.kind === 'link' && !s.reading && !s.show && !s.hits && (
          <div>
            <div className="s-hd s-k"><span>{T.intro.free}</span><span>LibriVox</span></div>
            {FREE.map((f) => (
              <button key={f.url} className="s-bk" aria-pressed={f === free} onClick={() => s.setLink(f.url)}>
                <span className="gen cover" aria-hidden="true" style={{ '--tone': `var(--color-${f.tone})` } as React.CSSProperties}><i></i><span>{f.title}</span></span>
                <b>{f.title}</b><span className="m">{clock(f.seconds)}</span><small>{[f.author, f.lang === 'pt' ? T.intro.inPt : T.intro.inEn].filter(Boolean).join(' · ')}</small>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The same screen on a PC without an NVIDIA card, which reads book files and opens books made on another PC. */
export function NoCard({ s, onFolder, err }: { s: Source; onFolder: () => void; err: string }) {
  return (
    <>
      <div>
        <h1 tabIndex={-1}>{T.library.cannot}</h1>
        <p className="in-lead">{T.library.cannotSub}</p>
      </div>
      <div className="in-stage in-form">
        <TextField s={s} alone />
        <ReadCard s={s} />
        {s.addFailed && <p className="set-err" role="alert">{s.why.text}</p>}
        <div className="field"><label>{T.intro.other}</label>
          <button className="drop" onClick={onFolder}><Icon n="folder" /><span className="fd-main"><span className="list-title">{T.intro.folder[0]}</span><span className="list-sub">{T.intro.folder[1]}</span></span></button>
        </div>
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
    </>
  );
}
