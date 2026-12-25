import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { bedPatch, patchLook, setLook, sizeKey, useLook, wordKey, SHOW, PAGES, LAYOUTS, PAGE_FONTS, TEXT, WORD, type Look } from '../../shared/look';
import { Icon, Range, Segmented, Toggle } from '../../shared/ui';

type Tab = 'text' | 'glow' | 'voices' | 'word' | 'around' | 'focus';
const TEXT_TABS: [Tab, string][] = [['text', 'Text'], ['glow', 'Spoken word'], ['voices', 'Voices and marks'], ['focus', 'Focus']];
const WORD_TABS: [Tab, string][] = [['word', 'Word'], ['around', 'Words around'], ['focus', 'Focus and pause']];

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
  <Segmented label={label} value={on ? String(n) : '0'} options={[['0', 'None'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]} onChange={(v) => set(v !== '0', +v || n)} />
);

/**
 * Reading look: the settings of Settings › Reading that change the layout on screen, live while playing.
 * `noPage`: why this book has no Book page. `many`: it has more than one voice. `reading`: Read mode, which has no One word.
 */
export function LookPanel({ noPage, many, reading, onClose }: { noPage: '' | 'epub' | 'match'; many: boolean; reading: boolean; onClose: () => void }) {
  const l = useLook();
  // on the Book page the book's own font and spacing are the start, and nothing is added to its words
  const book = l.layout === 'page' && !noPage;
  const word = l.layout === 'word' && !reading;
  const tabs = word ? WORD_TABS : TEXT_TABS;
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
  const page = <R label="Page color"><span className="select-wrap"><select className="input" aria-label="Page color" value={l.page} onChange={(e) => setLook('page', e.target.value as Look['page'])}>{PAGES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select><Icon n="chevron-down" c="icon-sm" /></span></R>;
  const font = book
    ? <R label="Font"><Segmented label="Font" value={l.pageFont} options={PAGE_FONTS} onChange={(v) => setLook('pageFont', v)} /></R>
    : <R label="Font"><Segmented label="Font" value={l.font} options={[['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']]} onChange={(v) => setLook('font', v)} /></R>;
  const bed = <R label="Read from bed"><Toggle label="Read from bed" on={l.bed} onChange={() => patchLook(bedPatch(l))} /></R>;
  const timing = <R label="Timing"><Range label="Timing of the spoken word" min={-500} max={500} step={25} value={l.syncms} show={SHOW.syncms} onChange={(v) => setLook('syncms', v)} /></R>;
  const colored = many && <R label="Colored letters"><Toggle label="Colored letters: each voice’s words in its color" on={l.vtext} onChange={(v) => setLook('vtext', v)} /></R>;
  const characters = <R label="Characters from quotes"><Toggle label="Characters from quotes" on={l.characters} onChange={(v) => setLook('characters', v)} /></R>;
  return (
    <div className="sleep-pop look look-panel" role="dialog" aria-label="Reading look" onClick={(e) => e.stopPropagation()}>
      <span className="look-arrow" aria-hidden="true"></span>
      <div className="look-head">
        <h3>Reading look</h3>
        <button className="btn btn-ghost btn-sm btn-icon" aria-label="Close Reading look" onClick={onClose}><Icon n="x" /></button>
      </div>
      <div className="look-layouts" role="group" aria-label="Layout">
        {LAYOUTS.map(([k, n]) => <button key={k} className="look-layout" aria-pressed={l.layout === k} onClick={() => setLook('layout', k)}><Picture k={k} />{n}</button>)}
      </div>
      {l.layout === 'page' && noPage && <p className="look-note">{noPage === 'epub' ? 'This book has no EPUB, so it shows as Paragraphs. Add one with a right-click on the text.' : 'The EPUB isn’t matched to the audio yet, so the book shows as Paragraphs.'}</p>}
      {l.layout === 'word' && reading && <p className="look-note">One word needs the voice, so Read mode shows Lines.</p>}
      <div className="tabs" role="tablist" aria-label="Settings for this layout" onKeyDown={arrows}>
        {tabs.map(([k, n]) => <button key={k} id={`look-tab-${k}`} className="tab" role="tab" aria-selected={k === tab} aria-controls="look-pane" tabIndex={k === tab ? 0 : -1} onClick={() => setPicked(k)}>{n}</button>)}
      </div>
      <div className="look-pane thin-scroll" id="look-pane" role="tabpanel" aria-labelledby={`look-tab-${tab}`}>
        {tab === 'text' && <>
          <R label={l.bed ? 'Text size in bed' : 'Text size'}><Range label={l.bed ? 'Text size in bed' : 'Text size'} min={TEXT[0]} max={TEXT[1]} value={l[sizeKey(l)]} show={SHOW.size} onChange={(v) => setLook(sizeKey(l), v)} /></R>
          {bed}
          {font}
          {book && <R label="Line spacing"><Segmented label="Line spacing" value={l.pageLh} options={[['book', 'Book’s'], ['own', 'Mine']]} onChange={(v) => setLook('pageLh', v)} /></R>}
          {(!book || l.pageLh === 'own') && <R label={book ? 'My spacing' : 'Line spacing'}><Range label={book ? 'My line spacing' : 'Line spacing'} min={130} max={220} step={5} value={l.lh} show={SHOW.lh} onChange={(v) => setLook('lh', v)} /></R>}
          {page}
        </>}
        {tab === 'glow' && <>
          <R label="Bright words"><Segmented label="Bright words" value={l.bright} options={[['line', 'Line'], ['sentence', 'Sentence'], ['spoken', 'Spoken'], ['all', 'All']]} onChange={(v) => setLook('bright', v)} /></R>
          {l.bright !== 'all' && <R label="Other words"><Range label="Brightness of the other words" min={10} max={100} value={l.dim} show={SHOW.dim} onChange={(v) => setLook('dim', v)} /></R>}
          <R label="Glow"><Segmented label="Glow" value={l.v} options={[['A', 'Fades'], ['C', 'Current word']]} onChange={(v) => setLook('v', v)} /></R>
          <R label="Glow strength"><Range label="Glow strength" min={0} max={150} value={l.glow} show={SHOW.glow} onChange={(v) => setLook('glow', v)} /></R>
          {l.v === 'A' && <R label="Fades over"><Range label="Glow fades over" min={2} max={40} value={l.trail} show={SHOW.trail} onChange={(v) => setLook('trail', v)} /></R>}
          {timing}
        </>}
        {tab === 'voices' && <>
          {!book && <R label="Voice names"><Toggle label="Voice names" on={l.voices} onChange={(v) => setLook('voices', v)} /></R>}
          {colored}
          {characters}
          <R label="Highlights"><Segmented label="Highlights" value={l.mkStyle} options={[['tint', 'Tint'], ['line', 'Underline']]} onChange={(v) => setLook('mkStyle', v)} /></R>
          <R label="Notes on the page"><Toggle label="Notes on the page" on={l.mkNotes} onChange={(v) => setLook('mkNotes', v)} /></R>
          {!book && <R label="Flag words"><Toggle label="Flag words that flip the meaning" on={l.neg} onChange={(v) => setLook('neg', v)} /></R>}
        </>}
        {tab === 'word' && <>
          <R label={l.bed ? 'Word size in bed' : 'Word size'}><Range label={l.bed ? 'Word size in bed' : 'Word size'} min={WORD[0]} max={WORD[1]} value={l[wordKey(l)]} show={SHOW.wsize} onChange={(v) => setLook(wordKey(l), v)} /></R>
          {bed}
          {font}
          {page}
          {colored}
          <R label="Voice under the word"><Toggle label="Voice under the word" on={l.wvoice} onChange={(v) => setLook('wvoice', v)} /></R>
          {l.wvoice && characters}
          <R label="Fixation marks"><Toggle label="Fixation marks" on={l.marks} onChange={(v) => setLook('marks', v)} /></R>
          {timing}
        </>}
        {tab === 'around' && <>
          <R label="Words before"><Around label="Words before" on={l.past} n={l.pastn} set={(past, pastn) => patchLook({ past, pastn })} /></R>
          <R label="Words after"><Around label="Words after" on={l.next} n={l.nextn} set={(next, nextn) => patchLook({ next, nextn })} /></R>
          {(l.past || l.next) && <R label="Their brightness"><Range label="Brightness of words before and after" min={10} max={100} value={l.side} show={SHOW.side} onChange={(v) => setLook('side', v)} /></R>}
        </>}
        {tab === 'focus' && <>
          <R label="Focus mode"><Toggle label="Focus mode" on={l.focus} onChange={(v) => setLook('focus', v)} /></R>
          {l.focus && <R label="Hide edges while playing"><Toggle label="Hide edges while playing" on={l.chrome} onChange={(v) => setLook('chrome', v)} /></R>}
          {l.focus && !word && <>
            <R label="Glide with the voice"><Toggle label="Glide with the voice" on={l.glide} onChange={(v) => setLook('glide', v)} /></R>
            <R label="Focus band"><Toggle label="Focus band" on={l.band} onChange={(v) => setLook('band', v)} /></R>
            {l.band && <R label="Band height"><Range label="Focus band height" min={64} max={480} value={l.bandH} show={SHOW.bandH} onChange={(v) => setLook('bandH', v)} /></R>}
          </>}
          {word && <R label="Pause on mouse move"><Toggle label="Pause when the mouse moves" on={l.hoverpause} onChange={(v) => setLook('hoverpause', v)} /></R>}
          {word && l.hoverpause && <R label="Resume after"><Range label="Resume after seconds" min={1} max={10} value={l.resume} show={SHOW.resume} onChange={(v) => setLook('resume', v)} /></R>}
        </>}
      </div>
    </div>
  );
}
