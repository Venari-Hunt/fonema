import type { ReactNode, RefObject } from 'react';
import { BugButton } from '../../shared/bug';
import { Icon, Nav } from '../../shared/ui';
import { T } from '../../text';

/**
 * The reader's top row on the phone: back, Listen or Read, find, Reading look, and the rest in one menu. While finding, the
 * field has the row to itself.
 */
export function PhoneTop(p: {
  /** a book without audio: its title stands where the others have Listen and Read */
  title?: string;
  mode: 'listen' | 'read'; onListen: () => void; onRead: () => void; onLibrary: () => void;
  finding: boolean; field: RefObject<HTMLInputElement | null>; query: string; onQuery: (q: string) => void; onFind: (on: boolean) => void; onFirst: () => void;
  look: boolean; onLook: () => void; onMore: (at: DOMRect) => void; children?: ReactNode;
}) {
  if (p.finding) {
    return (
      <header className="s-top bar ph-top ph-find" onClick={(e) => e.stopPropagation()}>
        <label className="s-find">
          <Icon n="search" c="icon-sm" />
          <input ref={p.field} autoFocus enterKeyHint="search" autoComplete="off" placeholder={T.read.find} aria-label={T.read.find} value={p.query} onChange={(e) => p.onQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') p.onFind(false); if (e.key === 'Enter') p.onFirst(); }} />
        </label>
        <button className="btn btn-ghost btn-icon" aria-label={T.common.close} onClick={() => p.onFind(false)}><Icon n="x" /></button>
        {p.children}
      </header>
    );
  }
  return (
    <header className="s-top bar ph-top">
      {/* no room for it here: it is in the menu, and this is where Back finds the open form */}
      <span hidden><BugButton /></span>
      <button className="btn btn-ghost btn-icon" aria-label={T.common.library} onClick={p.onLibrary}><Icon n="arrow-left" /></button>
      {p.title ? <b className="ph-title grow">{p.title}</b> : <><Nav label={T.read.mode} items={[
        { label: T.read.listen, on: p.mode === 'listen', onClick: p.onListen },
        { label: T.read.read, on: p.mode === 'read', onClick: p.onRead },
      ]} />
      <span className="grow"></span></>}
      <div className="bar-tools" onClick={(e) => e.stopPropagation()}>
        <button className="btn btn-ghost btn-icon" aria-label={T.read.find} onClick={() => p.onFind(true)}><Icon n="search" /></button>
        <button className="btn btn-ghost btn-icon" aria-label={T.panel.h} aria-expanded={p.look} onClick={p.onLook}><Icon n="sliders-horizontal" /></button>
        <button className="btn btn-ghost btn-icon" aria-label={T.phone.more} aria-haspopup="menu" onClick={(e) => p.onMore(e.currentTarget.getBoundingClientRect())}><Icon n="ellipsis" /></button>
      </div>
    </header>
  );
}
