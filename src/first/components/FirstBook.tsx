import { SourceFields, type Source } from '../../add/Source';
import { clock } from '../../shared/format';
import { Icon } from '../../shared/ui';
import { FREE, type FreeBook } from '../domain/sample';

/** Intro, second screen: the first book, by link or file, or a free one for someone with none at hand. */
export function FirstBook({ s, free, onAddAgain }: { s: Source; free?: FreeBook; onAddAgain: () => void }) {
  return (
    <>
      <div>
        <h1 tabIndex={-1}>Add your first book</h1>
        <p className="in-lead">Paste a link from YouTube or most video and podcast sites, type a podcast’s name, or pick an audio file. The book stays on this PC.</p>
      </div>
      <div className="in-stage in-form">
        <SourceFields s={s} named={free} onAddAgain={onAddAgain} />
        {s.kind === 'link' && !s.show && !s.hits && (
          <div>
            <div className="s-hd s-k"><span>No audiobook at hand? These are free</span><span>LibriVox</span></div>
            {FREE.map((f) => (
              <button key={f.url} className="s-bk" aria-pressed={f === free} onClick={() => s.setLink(f.url)}>
                <span className="gen cover" aria-hidden="true" style={{ '--tone': `var(--color-${f.tone})` } as React.CSSProperties}><i></i><span>{f.title}</span></span>
                <b>{f.title}</b><span className="m">{clock(f.seconds)}</span><small>{[f.author, f.note].filter(Boolean).join(' · ')}</small>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The same screen on a PC without an NVIDIA card, which can only open books made on another one. */
export function NoCard({ onFolder, err }: { onFolder: () => void; err: string }) {
  return (
    <>
      <div>
        <h1 tabIndex={-1}>This PC can’t transcribe</h1>
        <p className="in-lead">Fonema turns speech into text on an NVIDIA graphics card, and this PC has none. Books transcribed on another PC open and play here.</p>
      </div>
      <div className="in-stage in-form">
        <div className="field"><label>Books from another PC</label>
          <button className="drop" onClick={onFolder}><Icon n="folder" /><span className="fd-main"><span className="list-title">Open the books folder</span><span className="list-sub">Copy a book’s folder into it from the PC that transcribed it</span></span></button>
        </div>
        {err && <p className="set-err" role="alert">{err}</p>}
      </div>
    </>
  );
}
