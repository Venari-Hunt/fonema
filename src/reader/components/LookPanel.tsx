import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { bedPatch, patchLook, upright, setLook, sizeKey, useLook, wordKey, SHOW, PAGES, LAYOUTS, PAGE_FONTS, TEXT, WORD, type Look } from '../../shared/look';
import { isPhone } from '../../shared/phone';
import { Icon, Range, Segmented, Toggle } from '../../shared/ui';
import { T } from '../../text';

type Tab = 'text' | 'glow' | 'voices' | 'word' | 'around' | 'focus';
const TEXT_TABS = (): [Tab, string][] => [['text', T.panel.tabs.text], ['glow', T.panel.tabs.glow], ['voices', T.panel.tabs.voices], ['focus', T.panel.tabs.focus]];
const READ_TABS = (): [Tab, string][] => [['text', T.panel.tabs.text], ['voices', T.panel.tabs.marks]];
const WORD_TABS = (): [Tab, string][] => [['word', T.panel.tabs.word], ['around', T.panel.tabs.around], ['focus', T.panel.tabs.focusWord]];

/** What each layout looks like, drawn small: [x, y, width] of its strokes in a 48 × 28 box; `on` is the spoken word. */
const PICTURES: Record<Look['layout'], { bars: [number, number, number][]; on: [number, number, number] }> = {
  lines: { bars: [[4, 5, 20], [10, 11, 26], [28, 17, 12], [4, 23, 24]], on: [10, 17, 14] },
  book: { bars: [[4, 5, 40], [4, 11, 12], [32, 11, 12], [4, 17, 40], [4, 23, 26]], on: [19, 11, 10] },
  page: { bars: [[16, 5, 16], [12, 12, 32], [4, 18, 10], [28, 18, 16], [4, 24, 40]], on: [17, 18, 8] },
  word: { bars: [], on: [12, 14, 24] },
};

const Picture = ({ k }: { k: Look['layout'] }) => {
  const { bars, on } = PICTURES[k];
  return (
    <svg viewBox="0 0 48 28" aria-hidden="true">
      {bars.map(([x, y, w]) => <path key={`${x}-${y}`} d={`M${x} ${y}h${w}`} />)}
      <path className="on" d={`M${on[0]} ${on[1]}h${on[2]}`} strokeWidth={k === 'word' ? 5 : undefined} />
    </svg>
  );
};

const R = ({ label, children }: { label: string; children: ReactNode }) => <div className="look-row"><span>{label}</span>{children}</div>;

/** How many words show before or after the spoken one: none is off. */
const Around = ({ label, on, n, set }: { label: string; on: boolean; n: number; set: (on: boolean, n: number) => void }) => (
  <Segmented label={label} value={on ? String(n) : '0'} options={[['0', T.panel.none], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]} onChange={(v) => set(v !== '0', +v || n)} />
);

/**
 * Reading look: the settings of Settings › Reading that change the layout on screen, live while playing.
 * `noPage`: why this book has no Book page. `many`: it has more than one voice. `reading`: Read mode, which has no One word. `textOnly`: a book without audio, which
 * has no spoken word, no voices and nothing to keep the eye on either.
 */
export function LookPanel({ noPage, many, reading, textOnly, onClose }: { noPage: '' | 'epub' | 'match'; many: boolean; reading: boolean; textOnly: boolean; onClose: () => void }) {
  const l = useLook();
  // on the Book page the book's own font and spacing are the start, and nothing is added to its words
  const book = l.layout === 'page' && !noPage;
  const word = l.layout === 'word' && !reading;
  const tabs = textOnly ? READ_TABS() : word ? WORD_TABS() : TEXT_TABS();
  const [picked, setPicked] = useState<Tab>(tabs[0][0]);
  const tab = tabs.some(([k]) => k === picked) ? picked : tabs[0][0];
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (tabs.findIndex(([k]) => k === tab) + step + tabs.length) % tabs.length;
    setPicked(tabs[n][0]);
    (e.currentTarget.children[n] as HTMLElement).focus();
  };
  const page = <R label={T.panel.page}><span className="select-wrap"><select className="input" aria-label={T.panel.page} value={l.page} onChange={(e) => setLook('page', e.target.value as Look['page'])}>{PAGES().map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select><Icon n="chevron-down" c="icon-sm" /></span></R>;
  const font = book
    ? <R label={T.set.font}><Segmented label={T.set.font} value={l.pageFont} options={PAGE_FONTS()} onChange={(v) => setLook('pageFont', v)} /></R>
    : <R label={T.set.font}><Segmented label={T.set.font} value={l.font} options={[['sans', T.look.fonts.sans], ['serif', T.look.fonts.serif], ['mono', T.look.fonts.mono]]} onChange={(v) => setLook('font', v)} /></R>;
  const bed = <R label={T.panel.bed}><Toggle label={T.panel.bed} on={l.bed} onChange={() => patchLook(bedPatch(l))} /></R>;
  const timing = <R label={T.panel.timing}><Range label={T.panel.timingLong} min={-500} max={500} step={25} value={l.syncms} show={SHOW.syncms} onChange={(v) => setLook('syncms', v)} /></R>;
  const colored = many && <R label={T.set.vtext[0]}><Toggle label={T.panel.coloredLong} on={l.vtext} onChange={(v) => setLook('vtext', v)} /></R>;
  const characters = <R label={T.set.characters[0]}><Toggle label={T.set.characters[0]} on={l.characters} onChange={(v) => setLook('characters', v)} /></R>;
  return (
    <div className="sleep-pop look look-panel" role="dialog" aria-label={T.panel.h} onClick={(e) => e.stopPropagation()}>
      <span className="look-arrow" aria-hidden="true"></span>
      <div className="look-head">
        <h3>{T.panel.h}</h3>
        <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.panel.close} onClick={onClose}><Icon n="x" /></button>
      </div>
      <div className="look-layouts" role="group" aria-label={T.panel.layout}>
        {LAYOUTS().filter(([k]) => !textOnly || k !== 'word').map(([k, n]) => <button key={k} className="look-layout" aria-pressed={(textOnly && l.layout === 'word' ? 'lines' : l.layout) === k} onClick={() => setLook('layout', k)}><Picture k={k} />{n}</button>)}
      </div>
      {upright() && <p className="look-note">{T.phone.onSide(T.look.layouts[upright() || 'lines'])}</p>}
      {l.layout === 'page' && noPage && <p className="look-note">{textOnly ? T.panel.noPages : noPage === 'epub' ? (isPhone ? T.phone.noEpub : T.panel.noEpub) : T.panel.noMatch}</p>}
      {l.layout === 'word' && reading && !textOnly && <p className="look-note">{T.panel.noVoice}</p>}
      <div className="tabs" role="tablist" aria-label={T.panel.settings} onKeyDown={arrows}>
        {tabs.map(([k, n]) => <button key={k} id={`look-tab-${k}`} className="tab" role="tab" aria-selected={k === tab} aria-controls="look-pane" tabIndex={k === tab ? 0 : -1} onClick={() => setPicked(k)}>{n}</button>)}
      </div>
      <div className="look-pane thin-scroll" id="look-pane" role="tabpanel" aria-labelledby={`look-tab-${tab}`}>
        {tab === 'text' && <>
          <R label={l.bed ? T.set.bedSize[0] : T.set.size[0]}><Range label={l.bed ? T.set.bedSize[0] : T.set.size[0]} min={TEXT[0]} max={TEXT[1]} value={l[sizeKey(l)]} show={SHOW.size} onChange={(v) => setLook(sizeKey(l), v)} /></R>
          {bed}
          {font}
          {book && <R label={T.set.lh[0]}><Segmented label={T.set.lh[0]} value={l.pageLh} options={[['book', T.panel.bookLh], ['own', T.set.mine]]} onChange={(v) => setLook('pageLh', v)} /></R>}
          {(!book || l.pageLh === 'own') && <R label={book ? T.panel.mySpacing : T.set.lh[0]}><Range label={book ? T.panel.myLh : T.set.lh[0]} min={130} max={220} step={5} value={l.lh} show={SHOW.lh} onChange={(v) => setLook('lh', v)} /></R>}
          {page}
        </>}
        {tab === 'glow' && <>
          <R label={T.set.bright[0]}><Segmented label={T.set.bright[0]} value={l.bright} options={[['line', T.set.line], ['sentence', T.set.sentence], ['spoken', T.panel.spoken], ['all', T.set.all]]} onChange={(v) => setLook('bright', v)} /></R>
          {l.bright !== 'all' && <R label={T.set.dim[0]}><Range label={T.set.dimName} min={10} max={100} value={l.dim} show={SHOW.dim} onChange={(v) => setLook('dim', v)} /></R>}
          <R label={T.set.h.glow}><Segmented label={T.set.h.glow} value={l.v} options={[['A', T.set.fades], ['C', T.panel.current]]} onChange={(v) => setLook('v', v)} /></R>
          <R label={T.set.strength[0]}><Range label={T.set.strength[0]} min={0} max={150} value={l.glow} show={SHOW.glow} onChange={(v) => setLook('glow', v)} /></R>
          {l.v === 'A' && <R label={T.panel.fades}><Range label={T.panel.fadesLong} min={2} max={40} value={l.trail} show={SHOW.trail} onChange={(v) => setLook('trail', v)} /></R>}
          {timing}
        </>}
        {tab === 'voices' && <>
          {!book && !textOnly && <R label={T.panel.names}><Toggle label={T.panel.names} on={l.voices} onChange={(v) => setLook('voices', v)} /></R>}
          {colored}
          {!textOnly && characters}
          <R label={T.set.marks[0]}><Segmented label={T.set.marks[0]} value={l.mkStyle} options={[['tint', T.set.tint], ['line', T.set.underline]]} onChange={(v) => setLook('mkStyle', v)} /></R>
          <R label={T.set.notes[0]}><Toggle label={T.set.notes[0]} on={l.mkNotes} onChange={(v) => setLook('mkNotes', v)} /></R>
          <R label={T.set.ink[0]}><Toggle label={T.set.ink[0]} on={l.mkInk} onChange={(v) => setLook('mkInk', v)} /></R>
          {!book && !textOnly && <R label={T.panel.flag}><Toggle label={T.set.neg[0]} on={l.neg} onChange={(v) => setLook('neg', v)} /></R>}
        </>}
        {tab === 'word' && <>
          <R label={l.bed ? T.set.bedWsize[0] : T.set.wsize[0]}><Range label={l.bed ? T.set.bedWsize[0] : T.set.wsize[0]} min={WORD[0]} max={WORD[1]} value={l[wordKey(l)]} show={SHOW.wsize} onChange={(v) => setLook(wordKey(l), v)} /></R>
          {bed}
          {font}
          {page}
          {colored}
          <R label={T.panel.under}><Toggle label={T.panel.under} on={l.wvoice} onChange={(v) => setLook('wvoice', v)} /></R>
          {l.wvoice && characters}
          <R label={T.panel.fixation}><Toggle label={T.panel.fixation} on={l.marks} onChange={(v) => setLook('marks', v)} /></R>
          {timing}
        </>}
        {tab === 'around' && <>
          <R label={T.set.past[0]}><Around label={T.set.past[0]} on={l.past} n={l.pastn} set={(past, pastn) => patchLook({ past, pastn })} /></R>
          <R label={T.set.next[0]}><Around label={T.set.next[0]} on={l.next} n={l.nextn} set={(next, nextn) => patchLook({ next, nextn })} /></R>
          {(l.past || l.next) && <R label={T.panel.bright}><Range label={T.set.side[1]} min={10} max={100} value={l.side} show={SHOW.side} onChange={(v) => setLook('side', v)} /></R>}
        </>}
        {tab === 'focus' && <>
          <R label={T.panel.focus}><Toggle label={T.panel.focus} on={l.focus} onChange={(v) => setLook('focus', v)} /></R>
          {l.focus && <R label={T.set.chrome[0]}><Toggle label={T.set.chrome[0]} on={l.chrome} onChange={(v) => setLook('chrome', v)} /></R>}
          {l.focus && !word && <>
            <R label={T.set.glide[0]}><Toggle label={T.set.glide[0]} on={l.glide} onChange={(v) => setLook('glide', v)} /></R>
            <R label={T.set.band[0]}><Toggle label={T.set.band[0]} on={l.band} onChange={(v) => setLook('band', v)} /></R>
            {l.band && <R label={T.set.bandH[0]}><Range label={T.set.bandH[1]} min={64} max={480} value={l.bandH} show={SHOW.bandH} onChange={(v) => setLook('bandH', v)} /></R>}
          </>}
          {word && !isPhone && <R label={T.panel.mouse}><Toggle label={T.set.hover[2]} on={l.hoverpause} onChange={(v) => setLook('hoverpause', v)} /></R>}
          {word && !isPhone && l.hoverpause && <R label={T.set.resume[0]}><Range label={T.set.resume[2]} min={1} max={10} value={l.resume} show={SHOW.resume} onChange={(v) => setLook('resume', v)} /></R>}
        </>}
      </div>
    </div>
  );
}
