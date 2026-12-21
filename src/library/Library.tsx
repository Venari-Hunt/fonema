import { api, type Book, type Now } from '../shared/api';
import { clock, initials, span } from '../shared/format';
import { Arc, Icon, TitleBar } from '../shared/ui';

const tone = (t: string) => ({ '--tone': `var(--color-${t})` }) as React.CSSProperties;

/** The badge text for a book's state, like the mock's ("Transcribing · 38% · playable to 3:41:00"). */
export function statusOf(b: Book, now: Now, books: Book[]): { kind: 'run' | 'done' | 'wait' | 'fail'; text: string } {
  const pct = b.duration ? Math.floor((b.transcribedTo / b.duration) * 100) : 0;
  if (b.status === 'failed') return { kind: 'fail', text: `Couldn’t finish · ${b.error}` };
  if (b.status === 'ready') {
    const n = b.voices.length;
    return { kind: 'done', text: b.textFile ? 'Ready · book text saved' : n > 1 ? `Ready · ${n} speakers` : 'Ready' };
  }
  if (b.status === 'downloading') {
    if (now.book === b.id) return { kind: 'run', text: `Getting the audio · ${Math.floor(b.progress * 100)}%` };
  } else if (now.book === b.id && now.phase !== 'paused') {
    return { kind: 'run', text: b.waitAll ? `Transcribing · ${pct}%` : `Transcribing · ${pct}% · playable to ${clock(b.transcribedTo)}` };
  }
  if (now.phase === 'paused') return { kind: 'wait', text: `Paused · ${pct}%` };
  if (now.phase === 'game') return { kind: 'wait', text: now.note };
  const ahead = books.find((x) => x.id === now.book);
  return { kind: 'wait', text: ahead ? `Waiting · after ${ahead.title}` : 'Waiting' };
}

const ICON = { done: 'circle-check', wait: 'clock', fail: 'triangle-alert' } as const;
const TONE = { run: '', done: 'positive', wait: 'neutral', fail: 'negative' } as const;

export function Library(p: { books: Book[]; now: Now; booksDir: string; onOpen: (id: string) => void; onAdd: () => void; onSettings: () => void }) {
  const { books, now } = p;
  const last = [...books].filter((b) => b.openedAt).sort((a, b) => b.openedAt - a.openedAt)[0];
  const lastChap = last ? [...last.chapters].reverse().find((c) => c.start <= last.position) : undefined;
  return (
    <div className="app">
      <TitleBar />
      <header className="bar">
        <h1 className="lib-title">Library</h1><span className="grow"></span>
        <div className="bar-tools"><button className="btn btn-ghost btn-sm btn-icon" aria-label="Settings" onClick={p.onSettings}><Icon n="settings" /></button></div>
        <button className="btn btn-primary btn-sm" onClick={p.onAdd}><Icon n="plus" /> Add book</button>
      </header>
      <div className="lib thin-scroll">
        {!books.length ? (
          <div className="empty-lib">
            <Icon n="file-text" c="big-ic" />
            <h2>No books yet</h2>
            <p className="muted">Paste a link to an audiobook (YouTube and most video or podcast sites) or pick an audio file. Add the book’s text too if you have it.</p>
            <button className="btn btn-primary" onClick={p.onAdd}><Icon n="plus" /> Add your first book</button>
          </div>
        ) : (
          <>
            {last && (
              <section className="cont">
                <div className="cover big" style={tone(last.tone)}>{initials(last.title)}</div>
                <div className="cont-main">
                  <p className="muted cont-k">Continue</p>
                  <h2>{last.title}</h2>
                  <p className="muted">{lastChap ? `${lastChap.title} · ` : ''}{clock(last.position)} of {clock(last.duration)}</p>
                  <div className="cont-bar"><span style={{ width: (last.duration ? (last.position / last.duration) * 100 : 0) + '%' }}></span></div>
                </div>
                <button className="btn btn-primary" onClick={() => p.onOpen(last.id)}><Icon n="play" /> Resume</button>
              </section>
            )}
            <h3 className="sec-h">All books <span className="muted">{books.length}</span></h3>
            <div className="list books">
              {books.map((b) => {
                const s = statusOf(b, now, books);
                const by = [b.author, b.site].filter(Boolean).join(' · ');
                return (
                  <div key={b.id} className="list-row interactive" role="button" tabIndex={0} onClick={() => p.onOpen(b.id)} onKeyDown={(e) => { if (e.key === 'Enter') p.onOpen(b.id); }}>
                    <span className="cover" style={tone(b.tone)}>{initials(b.title)}</span>
                    <span className="list-main"><span className="list-title">{b.title}</span><span className="list-sub">{by}</span></span>
                    <span className="list-trail">
                      <span className="badge" style={tone(TONE[s.kind] || 'neutral')} title={s.text}>{s.kind === 'run' ? <Arc sm /> : <Icon n={ICON[s.kind]} c="icon-sm" />}<span className="badge-text">{s.text}</span></span>
                      <span className="len tnum">{b.duration ? span(b.duration) : ''}</span>
                      {s.kind === 'fail'
                        ? <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); api.updateBook(b.id, { retry: true }); }}><Icon n="refresh-cw" c="icon-sm" /> Try again</button>
                        : <span className="row-gap"></span>}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="foot-note muted"><Icon n="folder" c="icon-sm" /><span>Books live in <span className="path">{p.booksDir}</span>; Syncthing can mirror the folder to your phone.</span></p>
          </>
        )}
      </div>
    </div>
  );
}
