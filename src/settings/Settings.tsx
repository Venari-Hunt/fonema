import { useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api, type Book, type Settings as S } from '../shared/api';
import { getLook, setColor, setLook, useLook, SHOW, PAGES, LAYOUTS, PAGE_FONTS, TEXT, WORD } from '../shared/look';
import { PageColors } from './PageColors';
import { textMatch, voiceName } from '../shared/format';
import { ColorPick, Icon, Range, Row, Segmented, TitleBar, Toggle, Top } from '../shared/ui';
import { COLORS, useHear } from '../first/FirstOpen';
import { Updates } from './Updates';
import { Storage } from './Storage';
import { Privacy } from './Privacy';
import { SectionHead } from './SectionHead';
import type { SectionId } from './domain/sections';
import { setAuto } from '../shared/updates';
import { toggleFullscreen, useFullscreen } from '../shared/fullscreen';
import { refreshSetup, SetupList } from '../shared/setup';
import { plain } from '../shared/errors';

/** Settings: one page, four groups. Taste is never asked anywhere else; it lives here and in the reader's Reading look. */
const ACCENTS: [string, string][] = [['yellow', 'Yellow'], ['amber', 'Amber'], ['green', 'Green'], ['cyan', 'Cyan'], ['violet', 'Violet'], ['red', 'Red'], ['white', 'White'], ['custom', 'Custom']];
const STATS = [['statChap', 'Chapter time'], ['statBook', 'Book %'], ['statPage', 'Page'], ['statVoices', 'Voices here'], ['statMatch', 'Text match']] as const;

export function Settings(p: { settings: S; book?: Book; backLabel: string; onSettings: (s: S) => void; onBack: () => void; onHelp: () => void; onDeleted: (s: S) => void }) {
  const full = useFullscreen();
  const l = useLook();
  const [gpu, setGpu] = useState('');
  const [err, setErr] = useState('');
  const [defaults, setDefaults] = useState<S | null>(null);
  useEffect(() => { api.gpu().then(setGpu); api.defaultSettings().then(setDefaults); }, []);
  const set = (patch: Partial<S>) => {
    // the look lives in its own store: p.settings still has the one from the app's start, and saving it would undo look changes
    const s = { ...p.settings, look: getLook(), ...patch };
    if (patch.autoUpdate !== undefined) setAuto(patch.autoUpdate);
    api.saveSettings(s).then(() => { setErr(''); p.onSettings(s); refreshSetup(); }).catch((e) => setErr(plain(e).text));
  };
  const pickFolder = async () => {
    const f = await open({ directory: true, defaultPath: p.settings.booksDir });
    if (typeof f === 'string') set({ booksDir: f });
  };
  const pickModels = async () => {
    const f = await open({ directory: true, defaultPath: p.settings.modelsDir || undefined });
    if (typeof f === 'string') set({ modelsDir: f });
  };
  const pickPython = async () => {
    const f = await open({ multiple: false, filters: [{ name: 'Python', extensions: ['exe'] }] });
    if (typeof f === 'string') set({ python: f });
  };

  const head = (id: SectionId, title: string, note?: string) => <SectionHead id={id} title={title} note={note} settings={p.settings} defaults={defaults} set={set} />;

  return (
    <div className="app lib-app set-app stark s-set-app">
      <TitleBar />
      <Top nav={[{ label: p.backLabel, onClick: p.onBack }, { label: 'Settings', on: true }, { label: 'Help', onClick: p.onHelp }]} />
      <div className="lib thin-scroll"><div className="set-col">
        {head('reading', 'Reading')}
        <div className="list">
          <Row title="Text layout" sub="Lines: one idea per line, stepped like code. Paragraphs: plain text. Book page: the EPUB’s own look. One word: a word at a time, in the same spot."><Segmented label="Text layout" value={l.layout} options={LAYOUTS} onChange={(v) => setLook('layout', v)} /></Row>
          <Row title="Text size" sub="Every layout but One word; Ctrl + and Ctrl − change it while reading"><Range label="Text size" min={TEXT[0]} max={TEXT[1]} value={l.size} show={SHOW.size} onChange={(v) => setLook('size', v)} /></Row>
          <Row title="Text size in bed" sub="The BED key on the player, or B, switches to it: big text with the whole window to itself. Press again for your usual size."><Range label="Text size in bed" min={TEXT[0]} max={TEXT[1]} value={l.bedSize} show={SHOW.bedSize} onChange={(v) => setLook('bedSize', v)} /></Row>
          <Row title="Font"><Segmented label="Font" value={l.font} options={[['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']]} onChange={(v) => setLook('font', v)} /></Row>
          <Row title="Line spacing" sub="Room between lines of text"><Range label="Line spacing" min={130} max={220} step={5} value={l.lh} show={SHOW.lh} onChange={(v) => setLook('lh', v)} /></Row>
          <Row title="Book page font" sub="Book’s: the one the EPUB asks for"><Segmented label="Book page font" value={l.pageFont} options={PAGE_FONTS} onChange={(v) => setLook('pageFont', v)} /></Row>
          <Row title="Book page line spacing" sub="Mine: the Line spacing above"><Segmented label="Book page line spacing" value={l.pageLh} options={[['book', 'Book’s'], ['own', 'Mine']]} onChange={(v) => setLook('pageLh', v)} /></Row>
          <Row title="Keep screen on while playing" sub="Also the SCREEN key on the player"><Toggle label="Keep screen on while playing" on={l.screenon} onChange={(v) => setLook('screenon', v)} /></Row>
          <Row title="Highlights" sub="How marked words look on the page"><Segmented label="Highlights" value={l.mkStyle} options={[['tint', 'Tint'], ['line', 'Underline']]} onChange={(v) => setLook('mkStyle', v)} /></Row>
          <Row title="Notes on the page" sub="Beside the text when there is room, else under their line"><Toggle label="Notes on the page" on={l.mkNotes} onChange={(v) => setLook('mkNotes', v)} /></Row>
          <Row title="Marks on the progress line" sub="A tick for every highlight and bookmark"><Toggle label="Marks on the progress line" on={l.mkTicks} onChange={(v) => setLook('mkTicks', v)} /></Row>
          <Row title="Flag words that flip the meaning" sub="not, never, seldom… in red"><Toggle label="Flag words that flip the meaning" on={l.neg} onChange={(v) => setLook('neg', v)} /></Row>
        </div>
        {head('look', 'Look')}
        <div className="list">
          <Row title="Page" sub="Pick one, or change a color below to make your own"><Segmented label="Page" value={l.page} options={PAGES} onChange={(v) => setLook('page', v)} /></Row>
          <PageColors />
          <Row title="Accent color" sub="Logo, lights, the play key and the bright word's glow; the well picks any color">
            <span className="color-row">
              <span className="select-wrap"><select className="input" aria-label="Accent color" value={l.accent} onChange={(e) => setLook('accent', e.target.value as typeof l.accent)}>{ACCENTS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select><Icon n="chevron-down" c="icon-sm" /></span>
              <ColorPick label="Custom accent color" value={l.cAccent} onChange={(v) => setColor('cAccent', v)} />
            </span>
          </Row>
          <Row title="Density" sub="Compact makes buttons, menus and labels smaller; the book text keeps its size"><Segmented label="Density" value={l.density} options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]} onChange={(v) => setLook('density', v)} /></Row>
          <Row title="Covers" sub="On the library, the book list and beside the text; books without one get a generated cover"><Toggle label="Covers" on={l.covers} onChange={(v) => setLook('covers', v)} /></Row>
          <Row title="Cover color" sub="How much of the cover's color tints the page"><Range label="Cover color" min={0} max={30} value={l.wash} show={SHOW.wash} onChange={(v) => setLook('wash', v)} /></Row>
          <Row title="Book title size" sub="The big title on the library"><Range label="Book title size" min={48} max={160} value={l.hero} show={SHOW.hero} onChange={(v) => setLook('hero', v)} /></Row>
          <Row title="Chapter ruler" sub="A tick per chapter under the title, the heard part in the accent color"><Toggle label="Chapter ruler" on={l.ruler} onChange={(v) => setLook('ruler', v)} /></Row>
          <Row title="Library dots" sub="How much of the whole library you have heard"><Toggle label="Library dots" on={l.dots} onChange={(v) => setLook('dots', v)} /></Row>
          <Row title="Nav lights" sub="A small light beside the screen you are on"><Toggle label="Nav lights" on={l.leds} onChange={(v) => setLook('leds', v)} /></Row>
          <Row title="Key labels" sub="PLAY, -15S, MARK under the player keys"><Toggle label="Key labels" on={l.keylabels} onChange={(v) => setLook('keylabels', v)} /></Row>
          <Row title="Engine readout" sub="What the graphics card is doing, on the library's player"><Toggle label="Engine readout" on={l.readout} onChange={(v) => setLook('readout', v)} /></Row>
          <Row title="Side panel" sub="Cover, chapter time and the voices in this part, right of the text"><Toggle label="Side panel" on={l.sidepanel} onChange={(v) => setLook('sidepanel', v)} /></Row>
          <Row title="Chapter list" sub="Left of the text; the chapter is still on the player"><Toggle label="Chapter list" on={l.rail} onChange={(v) => setLook('rail', v)} /></Row>
          <Row title="Text width" sub="How wide the column of text can get"><Range label="Text width" min={60} max={140} step={5} value={l.colw} show={SHOW.colw} onChange={(v) => setLook('colw', v)} /></Row>
          <Row title="Side panel shows" sub="Pick the numbers beside the text"><span className="stat-picks">{STATS.map(([k, n]) => <label key={k} className="check"><input type="checkbox" checked={l[k]} disabled={!l.sidepanel} onChange={(e) => setLook(k, e.target.checked)} /> {n}</label>)}</span></Row>
        </div>
        {head('glow', 'Glow')}
        <div className="list">
          <Row title="Bright words" sub="The rest stay muted while you listen"><Segmented label="Bright words" value={l.bright} options={[['line', 'Line'], ['sentence', 'Sentence'], ['spoken', 'Spoken so far'], ['all', 'All']]} onChange={(v) => setLook('bright', v)} /></Row>
          <Row title="Other words" sub="How bright the words outside the bright set stay"><Range label="Brightness of the other words" min={10} max={100} value={l.dim} show={SHOW.dim} onChange={(v) => setLook('dim', v)} /></Row>
          <Row title="Glow" sub="How the spoken word lights up"><Segmented label="Glow" value={l.v} options={[['A', 'Fades'], ['C', 'Current word only']]} onChange={(v) => setLook('v', v)} /></Row>
          <Row title="Glow strength" sub="Drawn behind the letters"><Range label="Glow strength" min={0} max={150} value={l.glow} show={SHOW.glow} onChange={(v) => setLook('glow', v)} /></Row>
          <Row title="Trail" sub="How long a spoken word keeps its glow"><Range label="Trail" min={2} max={40} value={l.trail} show={SHOW.trail} onChange={(v) => setLook('trail', v)} /></Row>
          <Row title="Glow timing" sub="Move it later if the glow runs ahead of the voice; Bluetooth headphones need about +150 to +250 ms"><Range label="Glow timing" min={-500} max={500} step={25} value={l.syncms} show={SHOW.syncms} onChange={(v) => setLook('syncms', v)} /></Row>
          <Row title="Mark guessed timing" sub="A dotted line under words the audio didn't clearly say; the glow can drift there"><Toggle label="Mark guessed timing" on={l.guessed} onChange={(v) => setLook('guessed', v)} /></Row>
          <Row title="Colored letters" sub="In books with more than one voice, each voice’s words take its color; pick the colors under Voices, or click a name in the text"><Toggle label="Colored letters" on={l.vtext} onChange={(v) => setLook('vtext', v)} /></Row>
          <Row title="Characters from quotes" sub="When one narrator reads the book, quoted lines take the color and name of the person who says them, worked out from the book text"><Toggle label="Characters from quotes" on={l.characters} onChange={(v) => setLook('characters', v)} /></Row>
        </div>
        {head('focus', 'Focus mode')}
        <div className="list">
          <Row title="Use Focus mode" sub="Keeps your eye on the spoken line; each part below has its own switch"><Toggle label="Focus mode" on={l.focus} onChange={(v) => setLook('focus', v)} /></Row>
          <Row title="Hide edges while playing" sub="Rail, player and time stamps fade out; the mouse brings them back"><Toggle label="Hide edges while playing" on={l.chrome} onChange={(v) => setLook('chrome', v)} /></Row>
          <Row title="Glide with the voice" sub="The text moves up slowly and evenly instead of a step per line"><Toggle label="Glide with the voice" on={l.glide} onChange={(v) => setLook('glide', v)} /></Row>
          <Row title="Focus band" sub="Lines fade the farther they are from the center"><Toggle label="Focus band" on={l.band} onChange={(v) => setLook('band', v)} /></Row>
          <Row title="Band height"><Range label="Focus band height" min={64} max={480} value={l.bandH} show={SHOW.bandH} onChange={(v) => setLook('bandH', v)} /></Row>
          <Row title="Follow the voice" sub="Keeps the spoken line at the center"><Toggle label="Follow the voice" on={l.follow} onChange={(v) => setLook('follow', v)} /></Row>
        </div>
        {head('word', 'One word', 'when Text layout is One word')}
        <div className="list">
          <Row title="Word size" sub="Ctrl + and Ctrl − change it while One word shows"><Range label="Word size" min={WORD[0]} max={WORD[1]} value={l.wsize} show={SHOW.wsize} onChange={(v) => setLook('wsize', v)} /></Row>
          <Row title="Word size in bed" sub="While the BED key is on"><Range label="Word size in bed" min={WORD[0]} max={WORD[1]} value={l.bedWsize} show={SHOW.bedWsize} onChange={(v) => setLook('bedWsize', v)} /></Row>
          <Row title="Words before" sub="Already said, dimmed, left of the word"><Toggle label="Show words before" on={l.past} onChange={(v) => setLook('past', v)} /></Row>
          <Row title="How many before"><Range label="How many words before" min={1} max={5} value={l.pastn} show={SHOW.pastn} onChange={(v) => setLook('pastn', v)} /></Row>
          <Row title="Words after" sub="Coming next, dimmed, right of the word"><Toggle label="Show words after" on={l.next} onChange={(v) => setLook('next', v)} /></Row>
          <Row title="How many after"><Range label="How many words after" min={1} max={5} value={l.nextn} show={SHOW.nextn} onChange={(v) => setLook('nextn', v)} /></Row>
          <Row title="Brightness of words around"><Range label="Brightness of words before and after" min={10} max={100} value={l.side} show={SHOW.side} onChange={(v) => setLook('side', v)} /></Row>
          <Row title="Pause on mouse" sub="Moving the mouse pauses and shows what was just said"><Toggle label="Pause when the mouse moves" on={l.hoverpause} onChange={(v) => setLook('hoverpause', v)} /></Row>
          <Row title="Resume after" sub="Seconds without mouse movement"><Range label="Resume after seconds" min={1} max={10} value={l.resume} show={SHOW.resume} onChange={(v) => setLook('resume', v)} /></Row>
        </div>
        {p.book && <Speakers book={p.book} />}
        {head('transcribing', 'Transcribing')}
        <div className="list">
          <Row title="When to start" sub="Default for new books"><Segmented label="When to start" value={p.settings.startDefault} options={[['stream', 'Play while it transcribes'], ['all', 'Wait for all']]} onChange={(v) => set({ startDefault: v })} /></Row>
          <Row title="Engine" sub={`Parakeet v3 with speakers, on ${gpu || 'the graphics card'}`} />
          <Row title="Engine program" sub={p.settings.python ? <span className="path">{p.settings.python}</span> : 'Fonema’s own, set up by itself'}>
            {p.settings.python && <button className="btn btn-ghost btn-sm" onClick={() => set({ python: '' })}>Use Fonema’s own</button>}
            <button className="btn btn-sm" onClick={pickPython}><Icon n="folder" c="icon-sm" /> Change</button>
          </Row>
          <Row title="Voice models folder" sub={p.settings.modelsDir ? <span className="path">{p.settings.modelsDir}</span> : 'Fonema’s own folder · about 4.8 GB'}>
            {p.settings.modelsDir && <button className="btn btn-ghost btn-sm" onClick={() => set({ modelsDir: '' })}>Use Fonema’s own</button>}
            <button className="btn btn-sm" onClick={pickModels}><Icon n="folder" c="icon-sm" /> Change</button>
          </Row>
          <Row title="Pause while a game runs" sub="Frees the graphics card for the game; the library offers Start anyway"><Toggle label="Pause while a game runs" on={p.settings.pauseForGames} onChange={(v) => set({ pauseForGames: v })} /></Row>
        </div>
        {head('storage', 'Storage')}
        <div className="list">
          <Storage settings={p.settings} set={set} />
        </div>
        <h3 className="sec-h">Setup</h3>
        <div className="list">
          <SetupList repair />
        </div>
        {head('sources', 'Sources')}
        <div className="list">
          <Row title="YouTube login" sub="When YouTube asks this PC to sign in, Fonema can borrow your browser’s login to get the audio">
            <span className="select-wrap"><select className="input" aria-label="YouTube login" value={p.settings.cookiesFrom} onChange={(e) => set({ cookiesFrom: e.target.value })}><option value="">Don’t use</option><option value="firefox">Firefox</option><option value="edge">Edge</option><option value="chrome">Chrome</option></select><Icon n="chevron-down" c="icon-sm" /></span>
          </Row>
        </div>
        <h3 className="sec-h">Sync</h3>
        <div className="list">
          <Row title="Books folder" sub={<><span className="path">{p.settings.booksDir}</span> · Syncthing can mirror it to your phone</>}><button className="btn btn-sm" onClick={pickFolder}><Icon n="folder" c="icon-sm" /> Change</button></Row>
          <Row title="Wi-Fi sync" sub="Comes with the phone app"><Toggle label="Wi-Fi sync" on={false} disabled onChange={() => {}} /></Row>
        </div>
        {head('presence', 'Are you still there')}
        <div className="list">
          <Row title="Ask if I'm still listening" sub="While a book plays and no key or mouse is used anywhere on the PC. Never while a sleep timer runs"><Toggle label="Ask if I'm still listening" on={l.askIdle} onChange={(v) => setLook('askIdle', v)} /></Row>
          <Row title="Ask after"><Range label="Ask after minutes" min={5} max={90} step={5} value={l.askAfter} show={SHOW.askAfter} onChange={(v) => setLook('askAfter', v)} /></Row>
          <Row title="Time to answer" sub="Then the voice fades out and it pauses"><Range label="Time to answer in seconds" min={15} max={180} step={15} value={l.askAnswer} show={SHOW.askAnswer} onChange={(v) => setLook('askAnswer', v)} /></Row>
          <Row title="Soft chime when it asks"><Toggle label="Soft chime when it asks" on={l.askChime} onChange={(v) => setLook('askChime', v)} /></Row>
          <Row title="Go back to where things went quiet" sub="Instead of staying where it paused"><Toggle label="Go back to where things went quiet" on={l.askBack} onChange={(v) => setLook('askBack', v)} /></Row>
        </div>
        {head('window', 'Window')}
        <div className="list">
          <Row title="Remember size and place" sub="Fonema opens where and as big as it was when you closed it"><Toggle label="Remember size and place" on={p.settings.rememberWindow} onChange={(v) => set({ rememberWindow: v })} /></Row>
          <Row title="Full screen" sub={<>Only the book, edge to edge. <kbd>F11</kbd> goes in and out, <kbd>Esc</kbd> leaves</>}><button className="btn btn-sm" onClick={toggleFullscreen}>{full ? 'Leave full screen' : 'Full screen'}</button></Row>
        </div>
        <Updates head={head('updates', 'Updates')} auto={p.settings.autoUpdate} onAuto={(v) => set({ autoUpdate: v })} />
        <Privacy settings={p.settings} set={set} onDeleted={p.onDeleted} />
        {err && <p className="set-err" role="alert">{err}</p>}
      </div></div>
    </div>
  );
}

function Speakers({ book }: { book: Book }) {
  const hear = useHear(book);
  const total = book.voices.reduce((s, v) => s + v.secs, 0) || 1;
  const [names, setNames] = useState(book.voices.map((v) => v.name));
  useEffect(() => { setNames(book.voices.map((v) => v.name)); }, [book.id, book.voices.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = book.voices.map((v, i) => [v, i] as const).filter(([v]) => v.secs > 0).map(([, i]) => i);
  const [merging, setMerging] = useState(false);
  const [from, setFrom] = useState(0);
  const [into, setInto] = useState(0);
  const saveVoices = (voices = book.voices.map((v, i) => ({ ...v, name: names[i] ?? v.name }))) => api.updateBook(book.id, { voices });
  return (
    <>
      <h3 className="sec-h">Speakers <span className="muted">{book.title}</span></h3>
      <div className="list">
        <Row title="Show names"><Segmented label="Show names" value={book.showNames} options={[['change', 'When the voice changes'], ['every', 'Every line'], ['never', 'Never']]} onChange={(v) => api.updateBook(book.id, { showNames: v })} /></Row>
        {book.voices.map((v, i) => v.secs <= 0 ? null : (
          <div className="list-row" key={i}>
            <span className="vdot big" style={{ '--tone': `var(--color-${v.color})` } as React.CSSProperties}></span>
            <span className="list-main"><input className="input name-in" value={names[i] ?? ''} placeholder={voiceName('', i)} aria-label={`Name of voice ${i + 1}`} onChange={(e) => setNames(names.map((n, k) => (k === i ? e.target.value : n)))} onBlur={() => saveVoices()} /></span>
            <span className="list-trail">
              <span className="muted tnum">{Math.round((v.secs / total) * 100)}% of the book</span>
              <span className="select-wrap color-pick">
                <span className="vdot" style={{ '--tone': `var(--color-${v.color})` } as React.CSSProperties}></span>
                <select className="input" aria-label={`Color of ${voiceName(v.name, i)}`} value={v.color} onChange={(e) => saveVoices(book.voices.map((x, k) => (k === i ? { ...x, name: names[k] ?? x.name, color: e.target.value } : { ...x, name: names[k] ?? x.name })))}>
                  {COLORS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select><Icon n="chevron-down" c="icon-sm" />
              </span>
              <button className="btn btn-ghost btn-sm" disabled={v.sample < 0} onClick={() => hear(v.sample)}><Icon n="play" c="icon-sm" /> Hear</button>
            </span>
          </div>
        ))}
        {live.length > 1 && (merging ? (
          <Row title="Merge two voices" sub="Every word of the first voice goes to the second">
            <VoicePick label="Voice to merge" value={from} onChange={setFrom} options={live} name={(i) => voiceName(names[i] ?? '', i)} />
            <span className="muted">into</span>
            <VoicePick label="Voice that keeps the words" value={into} onChange={setInto} options={live} name={(i) => voiceName(names[i] ?? '', i)} />
            <button className="btn btn-sm" onClick={() => setMerging(false)}>Cancel</button>
            <button className="btn btn-primary btn-sm" disabled={from === into} onClick={() => api.mergeVoices(book.id, from, into).then(() => setMerging(false))}>Merge</button>
          </Row>
        ) : (
          <Row title="Merge two voices" sub="When one narrator was split by mistake"><button className="btn btn-sm" onClick={() => { setFrom(live[live.length - 1]); setInto(live[0]); setMerging(true); }}><Icon n="user" c="icon-sm" /> Merge…</button></Row>
        ))}
        <BookText book={book} />
      </div>
    </>
  );
}

/** The book's own text: its words replace the transcript's, keeping the timing. */
function BookText({ book }: { book: Book }) {
  const [err, setErr] = useState('');
  const pick = async () => {
    const f = await open({ multiple: false, filters: [{ name: 'Book text', extensions: ['epub', 'pdf', 'txt'] }] });
    if (typeof f === 'string') api.setBookText(book.id, f).then(() => setErr(''), (e) => setErr(plain(e).text));
  };
  const sub = err || textMatch(book).long;
  return (
    <Row title="Book text" sub={sub}>
      <button className="btn btn-sm" onClick={pick}><Icon n="file-text" c="icon-sm" /> {book.textFile ? 'Change' : 'Add…'}</button>
    </Row>
  );
}

const VoicePick = (p: { label: string; value: number; options: number[]; name: (i: number) => string; onChange: (i: number) => void }) => (
  <span className="select-wrap voice-pick">
    <select className="input" aria-label={p.label} value={p.value} onChange={(e) => p.onChange(+e.target.value)}>
      {p.options.map((i) => <option key={i} value={i}>{p.name(i)}</option>)}
    </select><Icon n="chevron-down" c="icon-sm" />
  </span>
);

