import { toggleFullscreen, useFullscreen } from './fullscreen';
import { useEffect, useState, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';

export const Icon = ({ n, c = '' }: { n: string; c?: string }) => (
  <svg className={`icon ${c}`} aria-hidden="true"><use href={`#i-${n}`} /></svg>
);

export function Segmented<T extends string>(p: {
  label: string; value: T; options: [T, ReactNode][]; onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={p.label}>
      {p.options.map(([v, n]) => (
        <button key={v} aria-pressed={v === p.value} onClick={() => p.onChange(v)}>{n}</button>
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
export function TitleBar() {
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
        <span className="caps">
          <button className="cap" aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen (F11)' : 'Full screen (F11)'} onClick={toggleFullscreen}>{full ? '\uE73F' : '\uE740'}</button>
          <button className="cap" aria-label="Minimize" onClick={() => w.minimize()}>{'\uE921'}</button>
          <button className="cap" aria-label={max ? 'Restore' : 'Maximize'} onClick={() => w.toggleMaximize()}>{max ? '\uE923' : '\uE922'}</button>
          <button className="cap close" aria-label="Close" onClick={() => w.close()}>{'\uE8BB'}</button>
        </span>
      </div>
    </div>
  );
}

export type NavItem = { label: ReactNode; on?: boolean; onClick?: () => void; title?: string };

/** Stark nav: words with a small light, lit on the current one. */
export const Nav = ({ items, label }: { items: NavItem[]; label: string }) => (
  <nav className="s-nav" aria-label={label}>
    {items.map((it, i) => (
      <button key={i} className={(it.on ? 'on' : '') + (typeof it.label === 'string' && it.label.length > 14 ? ' long' : '')} aria-current={it.on ? 'page' : undefined} title={it.title ?? (typeof it.label === 'string' ? it.label : undefined)} onClick={it.onClick}><span className="s-nav-t">{it.label}</span></button>
    ))}
  </nav>
);

/** The Stark top row: logo, nav, then whatever the screen puts on the right. */
export const Top = ({ nav, children }: { nav: NavItem[]; children?: ReactNode }) => (
  <header className="s-top bar">
    <span className="s-logo" aria-hidden="true"><i></i>FONEMA</span>
    <Nav items={nav} label="Screens" />
    <span className="grow"></span>
    {children}
  </header>
);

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
