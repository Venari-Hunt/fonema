import { toggleFullscreen, useFullscreen } from './fullscreen';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BugButton } from './bug';
import { isPhone } from './phone';
import { T } from '../text';

export const Icon = ({ n, c = '' }: { n: string; c?: string }) => (
  <svg className={`icon ${c}`} aria-hidden="true"><use href={`#i-${n}`} /></svg>
);

/** One of a few. tabs: for a pick that changes what a list shows, not one that sets something (a line under the word). */
export function Segmented<T extends string>(p: {
  label: string; value: T; options: [T, ReactNode][]; onChange: (v: T) => void; /** as wide as its place */ block?: boolean; /** bare: beside a title, with no line under the row */ tabs?: boolean | 'bare';
}) {
  return (
    <div className={p.tabs ? `tabs${p.tabs === 'bare' ? ' bare' : ''}` : `segmented${p.block ? ' block' : ''}`} role="group" aria-label={p.label}>
      {p.options.map(([v, n]) => (
        <button key={v} type="button" className={p.tabs ? 'tab' : undefined} aria-pressed={v === p.value} onClick={() => p.onChange(v)}>{n}</button>
      ))}
    </div>
  );
}

/** One choice of a few, as rows: one Tab stop, the arrow keys move the choice (like native radio buttons). */
export function Radios<T extends string>(p: { label: string; value: T; options: [T, ReactNode, ReactNode][]; onChange: (v: T) => void }) {
  const key = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = ['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = p.options.length, i = (p.options.findIndex(([v]) => v === p.value) + step + n) % n;
    p.onChange(p.options[i][0]);
    (e.currentTarget.children[i] as HTMLElement).focus();
  };
  return (
    <div className="radio-list" role="radiogroup" aria-label={p.label} onKeyDown={key}>
      {p.options.map(([v, title, sub]) => (
        <button key={v} type="button" className="list-row radio-row interactive no-lead" role="radio" aria-checked={v === p.value} tabIndex={v === p.value ? 0 : -1} onClick={() => p.onChange(v)}>
          <span className="list-main"><span className="list-title">{title}</span><span className="list-sub">{sub}</span></span><span className="radio-dot"></span>
        </button>
      ))}
    </div>
  );
}

export const Toggle = (p: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) => (
  <label className="toggle">
    <input type="checkbox" role="switch" checked={p.on} disabled={p.disabled} aria-label={p.label}
      onChange={(e) => p.onChange(e.target.checked)} />
    <span className="track"></span>
  </label>
);

/** A slider with its value written next to it ("60%", "20 px", "4.0 s"); `show` formats the value. */
export const Range = (p: { label: string; min: number; max: number; step?: number; value: number; onChange: (v: number) => void; show?: (v: number) => string }) => {
  const text = p.show ? p.show(p.value) : String(p.value);
  return (
    <span className="range-row">
      <input className="range" type="range" min={p.min} max={p.max} step={p.step} value={p.value} aria-label={p.label} aria-valuetext={text}
        onChange={(e) => p.onChange(+e.target.value)} />
      <output className="range-val tnum" aria-hidden="true">{text}</output>
    </span>
  );
};

export const Row = (p: { title: ReactNode; sub?: ReactNode; children?: ReactNode; lead?: ReactNode }) => (
  <div className={`list-row${p.lead ? '' : ' no-lead'}`}>
    {p.lead}
    <span className="list-main"><span className="list-title">{p.title}</span>{p.sub ? <span className="list-sub" title={typeof p.sub === 'string' ? p.sub : undefined}>{p.sub}</span> : null}</span>
    <span className="list-trail">{p.children}</span>
  </div>
);

export const Arc = ({ sm }: { sm?: boolean }) => <span className={`arc${sm ? ' sm' : ''}`}></span>;

/** The window's own title bar (the app draws it: decorations are off). The three caps are minimize, maximize, close. */
export const TitleBar = () => (isPhone ? null : <WindowBar />);

function WindowBar() {
  const w = getCurrentWindow();
  const full = useFullscreen();
  const [max, setMax] = useState(false);
  useEffect(() => {
    const sync = () => { w.isMaximized().then(setMax); };
    sync();
    const off = w.onResized(sync);
    return () => { off.then((u) => u()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="title-bar" data-tauri-drag-region>
      <div className="title-bar-start" data-tauri-drag-region><Icon n="file-text" c="title-bar-icon" /><span className="title-bar-name" data-tauri-drag-region>Fonema</span></div>
      <span data-tauri-drag-region></span>
      <div className="title-bar-end">
        {!full && <BugButton />}
        <span className="caps">
          <button className="cap" aria-label={T.window.minimize} onClick={() => w.minimize()}>{'\uE921'}</button>
          <button className="cap" aria-label={max ? T.window.restore : T.window.maximize} onClick={() => w.toggleMaximize()}>{max ? '\uE923' : '\uE922'}</button>
          <button className="cap close" aria-label={T.common.close} onClick={() => w.close()}>{'\uE8BB'}</button>
        </span>
      </div>
    </div>
  );
}

export type NavItem = { label: ReactNode; on?: boolean; onClick?: () => void; title?: string };

/** Stark nav: words with a small light, lit on the current one. */
export const Nav = ({ items, label, after }: { items: NavItem[]; label: string; /** right after the current one */ after?: ReactNode }) => (
  <nav className="s-nav" aria-label={label}>
    {items.map((it, i) => (
      <Fragment key={i}><button className={(it.on ? 'on' : '') + (typeof it.label === 'string' && it.label.length > 14 ? ' long' : '')} aria-current={it.on ? 'page' : undefined} title={it.title ?? (typeof it.label === 'string' ? it.label : undefined)} onClick={it.onClick}><span className="s-nav-t">{it.label}</span></button>{it.on && after}</Fragment>
    ))}
  </nav>
);

/** Full screen, in and out: at the end of every screen's top row, so it is also there once the title bar is gone. */
function FullButton() {
  const full = useFullscreen();
  const name = full ? T.window.fullOut : T.window.fullIn;
  return <button className="btn btn-ghost btn-sm btn-icon" aria-label={name} title={`${name} (F11)`} onClick={toggleFullscreen}><Icon n={full ? 'corners-in' : 'corners-out'} /></button>;
}

/** The Stark top row: logo, nav, whatever the screen puts on the right, and full screen. The bug button stands here where there is no title bar. */
export const Top = ({ nav, after, children }: { nav: NavItem[]; /** right after the screen's name */ after?: ReactNode; children?: ReactNode }) => {
  const full = useFullscreen();
  return (
  <header className="s-top bar">
    <span className="s-logo" aria-hidden="true"><i></i>FONEMA</span>
    <Nav items={nav} label={T.common.screens} after={after} />
    <span className="grow"></span>
    {children}
    {(isPhone || full) && <BugButton />}
    {!isPhone && <FullButton />}
  </header>
  );
};

/** A color well: the swatch and its hex; the whole control opens the system color picker. */
export function ColorPick(p: { label: string; value: string; onChange: (hex: string) => void }) {
  return (
    <label className="input color-in">
      <span className="vdot big" style={{ '--tone': p.value } as React.CSSProperties}></span>
      <span className="tnum">{p.value.toUpperCase()}</span>
      <input type="color" aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
    </label>
  );
}
