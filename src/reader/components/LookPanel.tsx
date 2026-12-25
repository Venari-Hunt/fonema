import { useState, type ReactNode } from 'react';
import { setLook, sizeKey, useLook, wordKey, SHOW, PAGES, LAYOUTS, PAGE_FONTS, TEXT, WORD } from '../../shared/look';
import { Icon, Range, Segmented, Toggle } from '../../shared/ui';

const R = ({ label, children }: { label: string; children: ReactNode }) => <div className="look-row"><span>{label}</span>{children}</div>;

/** Reading look: same controls as Settings › Reading, changed live while playing. `noPage`: why this book has no Book page.
 * `many`: it has more than one voice. */
export function LookPanel({ noPage, many }: { noPage: '' | 'epub' | 'match'; many: boolean }) {
  const l = useLook();
  // on the Book page the book's own font and spacing are the start, and nothing is added to its words
  const book = l.layout === 'page' && !noPage;
  const [tab, setTab] = useState<'text' | 'focus' | 'word'>(l.layout === 'word' ? 'word' : 'text');
  return (
    <div className="sleep-pop look thin-scroll" role="dialog" aria-label="Reading look" onClick={(e) => e.stopPropagation()}>
      <h3>Reading look</h3>
      <div className="look-body">
        <R label="Layout"><Segmented label="Layout" value={l.layout} options={LAYOUTS} onChange={(v) => setLook('layout', v)} /></R>
        {l.layout === 'page' && noPage && <p className="look-note">{noPage === 'epub' ? 'This book has no EPUB, so it shows as Paragraphs. Add one with a right-click on the text.' : 'The EPUB isn’t matched to the audio yet, so the book shows as Paragraphs.'}</p>}
        <div className="look-sep"><Segmented label="Settings group" value={tab} options={[['text', 'Text'], ['focus', 'Focus'], ['word', 'One word']]} onChange={setTab} /></div>
        {tab === 'text' && (
          <div className="look-pane">
            <R label="Page"><span className="select-wrap"><select className="input" aria-label="Page" value={l.page} onChange={(e) => setLook('page', e.target.value as typeof l.page)}>{PAGES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select><Icon n="chevron-down" c="icon-sm" /></span></R>
            <R label="Bright words"><Segmented label="Bright words" value={l.bright} options={[['line', 'Line'], ['sentence', 'Sentence'], ['spoken', 'Spoken'], ['all', 'All']]} onChange={(v) => setLook('bright', v)} /></R>
            <R label="Other words"><Range label="Brightness of the other words" min={10} max={100} value={l.dim} show={SHOW.dim} onChange={(v) => setLook('dim', v)} /></R>
            <R label="Glow"><Segmented label="Glow" value={l.v} options={[['A', 'Fades'], ['C', 'Current word']]} onChange={(v) => setLook('v', v)} /></R>
            <R label="Glow strength"><Range label="Glow strength" min={0} max={150} value={l.glow} show={SHOW.glow} onChange={(v) => setLook('glow', v)} /></R>
            <R label="Trail"><Range label="Trail" min={2} max={40} value={l.trail} show={SHOW.trail} onChange={(v) => setLook('trail', v)} /></R>
            <R label="Glow timing"><Range label="Glow timing" min={-500} max={500} step={25} value={l.syncms} show={SHOW.syncms} onChange={(v) => setLook('syncms', v)} /></R>
            <R label={l.bed ? 'Text size in bed' : 'Text size'}><Range label={l.bed ? 'Text size in bed' : 'Text size'} min={TEXT[0]} max={TEXT[1]} value={l[sizeKey(l)]} show={SHOW.size} onChange={(v) => setLook(sizeKey(l), v)} /></R>
            {book
              ? <R label="Font"><Segmented label="Font" value={l.pageFont} options={PAGE_FONTS} onChange={(v) => setLook('pageFont', v)} /></R>
              : <R label="Font"><Segmented label="Font" value={l.font} options={[['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']]} onChange={(v) => setLook('font', v)} /></R>}
            {book && <R label="Line spacing"><Segmented label="Line spacing" value={l.pageLh} options={[['book', 'Book’s'], ['own', 'Mine']]} onChange={(v) => setLook('pageLh', v)} /></R>}
            {book && l.pageLh === 'own' && <R label="Mine"><Range label="My line spacing" min={130} max={220} step={5} value={l.lh} show={SHOW.lh} onChange={(v) => setLook('lh', v)} /></R>}
            {!book && <R label="Voice names"><Toggle label="Voice names" on={l.voices} onChange={(v) => setLook('voices', v)} /></R>}
            {many && <R label="Colored letters"><Toggle label="Colored letters: each voice’s words in its color" on={l.vtext} onChange={(v) => setLook('vtext', v)} /></R>}
            <R label="Characters"><Toggle label="Characters from quotes" on={l.characters} onChange={(v) => setLook('characters', v)} /></R>
            <R label="Highlights"><Segmented label="Highlights" value={l.mkStyle} options={[['tint', 'Tint'], ['line', 'Underline']]} onChange={(v) => setLook('mkStyle', v)} /></R>
            <R label="Notes"><Toggle label="Notes on the page" on={l.mkNotes} onChange={(v) => setLook('mkNotes', v)} /></R>
            {!book && <R label="Flag words"><Toggle label="Flag words that flip the meaning" on={l.neg} onChange={(v) => setLook('neg', v)} /></R>}
          </div>
        )}
        {tab === 'focus' && (
          <div className="look-pane">
            <R label="Focus mode"><Toggle label="Focus mode" on={l.focus} onChange={(v) => setLook('focus', v)} /></R>
            <div className="focus-parts">
              <R label="Hide edges while playing"><Toggle label="Hide edges while playing" on={l.chrome} onChange={(v) => setLook('chrome', v)} /></R>
              <R label="Glide with the voice"><Toggle label="Glide with the voice" on={l.glide} onChange={(v) => setLook('glide', v)} /></R>
              <R label="Focus band"><Toggle label="Focus band" on={l.band} onChange={(v) => setLook('band', v)} /></R>
              <R label="Band height"><Range label="Focus band height" min={64} max={480} value={l.bandH} show={SHOW.bandH} onChange={(v) => setLook('bandH', v)} /></R>
            </div>
          </div>
        )}
        {tab === 'word' && (
          <div className="look-pane">
            <R label={l.bed ? 'Word size in bed' : 'Word size'}><Range label={l.bed ? 'Word size in bed' : 'Word size'} min={WORD[0]} max={WORD[1]} value={l[wordKey(l)]} show={SHOW.wsize} onChange={(v) => setLook(wordKey(l), v)} /></R>
            <R label="Words before"><Toggle label="Show words before" on={l.past} onChange={(v) => setLook('past', v)} /></R>
            <R label="How many before"><Range label="How many words before" min={1} max={5} value={l.pastn} show={SHOW.pastn} onChange={(v) => setLook('pastn', v)} /></R>
            <R label="Words after"><Toggle label="Show words after" on={l.next} onChange={(v) => setLook('next', v)} /></R>
            <R label="How many after"><Range label="How many words after" min={1} max={5} value={l.nextn} show={SHOW.nextn} onChange={(v) => setLook('nextn', v)} /></R>
            <R label="Their brightness"><Range label="Brightness of words before and after" min={10} max={100} value={l.side} show={SHOW.side} onChange={(v) => setLook('side', v)} /></R>
            <R label="Voice under word"><Toggle label="Voice under the word" on={l.wvoice} onChange={(v) => setLook('wvoice', v)} /></R>
            <R label="Fixation marks"><Toggle label="Fixation marks" on={l.marks} onChange={(v) => setLook('marks', v)} /></R>
            <R label="Pause on mouse"><Toggle label="Pause when the mouse moves" on={l.hoverpause} onChange={(v) => setLook('hoverpause', v)} /></R>
            <R label="Resume after"><Range label="Resume after seconds" min={1} max={10} value={l.resume} show={SHOW.resume} onChange={(v) => setLook('resume', v)} /></R>
          </div>
        )}
      </div>
    </div>
  );
}
