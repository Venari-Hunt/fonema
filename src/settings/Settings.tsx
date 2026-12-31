import { useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api, type Book, type Settings as S } from '../shared/api';
import { getLook, setColor, setLook, useLook, SHOW, PAGES, LAYOUTS, PAGE_FONTS, TEXT, WORD } from '../shared/look';
import { PageColors } from './PageColors';
import { BOOK_FILES } from '../shared/files';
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
import { Dictionaries } from './Dictionaries';
import { plain } from '../shared/errors';
import { isPhone } from '../shared/phone';
import { T } from '../text';

/** Settings: one page, four groups. Taste is never asked anywhere else; it lives here and in the reader's Reading look. */
const ACCENTS = ['yellow', 'amber', 'green', 'cyan', 'violet', 'red', 'white', 'custom'] as const;
const STATS = ['statChap', 'statBook', 'statPage', 'statVoices', 'statMatch'] as const;

export function Settings(p: { settings: S; book?: Book; backLabel: string; onSettings: (s: S) => void; onBack: () => void; onDiary: () => void; onHelp: () => void; onDeleted: (s: S) => void }) {
  const full = useFullscreen();
  const l = useLook();
  const [gpu, setGpu] = useState('');
  const [err, setErr] = useState('');
  const [say, setSay] = useState('');
  const [defaults, setDefaults] = useState<S | null>(null);
  useEffect(() => { if (!isPhone) api.gpu().then(setGpu); api.defaultSettings().then(setDefaults); }, []);
  const set = (patch: Partial<S>) => {
    setSay('');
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
    if (typeof f !== 'string') return;
    // the two folders are easy to mix up: the read-aloud engine goes where it belongs
    const engine = await api.engineFolder(f);
    if (engine) { set({ aloudDir: engine }); setSay(T.set.aloudMoved); } else set({ modelsDir: f });
  };
  const pickAloud = async () => {
    const f = await open({ directory: true, defaultPath: p.settings.aloudDir || undefined });
    if (typeof f !== 'string') return;
    const engine = await api.engineFolder(f);
    if (engine) set({ aloudDir: engine }); else setErr(T.set.aloudNone);
  };
  const pickPython = async () => {
    const f = await open({ multiple: false, filters: [{ name: 'Python', extensions: ['exe'] }] });
    if (typeof f === 'string') set({ python: f });
  };

  const head = (id: SectionId, title: string, note?: string) => <SectionHead id={id} title={title} note={note} settings={p.settings} defaults={defaults} set={set} />;

  return (
    <div className="app lib-app set-app stark s-set-app">
      <TitleBar />
      <Top nav={[{ label: p.backLabel, onClick: p.onBack }, { label: T.diary.name, onClick: p.onDiary }, { label: isPhone ? T.phone.settings : T.common.settings, on: true }, { label: T.common.help, onClick: p.onHelp }]} />
      <div className="lib thin-scroll"><div className="set-col">
        {head('reading', T.set.h.reading)}
        <div className="list">
          <Row title={T.set.layout[0]} sub={T.set.layout[1]}><Segmented label={T.set.layout[0]} value={l.layout} options={LAYOUTS()} onChange={(v) => setLook('layout', v)} /></Row>
          {isPhone && <Row title={T.phone.set.turn[0]} sub={T.phone.set.turn[1]}><Toggle label={T.phone.set.turn[0]} on={l.turn} onChange={(v) => setLook('turn', v)} /></Row>}
          {isPhone && <Row title={T.phone.set.sideways[0]} sub={T.phone.set.sideways[1]}>
            <span className="select-wrap"><select className="input" aria-label={T.phone.set.sideways[0]} value={l.sideways} onChange={(e) => setLook('sideways', e.target.value as typeof l.sideways)}><option value="same">{T.phone.set.sideways[2]}</option>{LAYOUTS().map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select><Icon n="chevron-down" c="icon-sm" /></span>
          </Row>}
          <Row title={T.set.size[0]} sub={isPhone ? T.phone.set.size : T.set.size[1]}><Range label={T.set.size[0]} min={TEXT[0]} max={TEXT[1]} value={l.size} show={SHOW.size} onChange={(v) => setLook('size', v)} /></Row>
          <Row title={T.set.bedSize[0]} sub={isPhone ? T.phone.set.bedSize : T.set.bedSize[1]}><Range label={T.set.bedSize[0]} min={TEXT[0]} max={TEXT[1]} value={l.bedSize} show={SHOW.bedSize} onChange={(v) => setLook('bedSize', v)} /></Row>
          <Row title={T.set.font}><Segmented label={T.set.font} value={l.font} options={[['sans', T.look.fonts.sans], ['serif', T.look.fonts.serif], ['mono', T.look.fonts.mono]]} onChange={(v) => setLook('font', v)} /></Row>
          <Row title={T.set.lh[0]} sub={T.set.lh[1]}><Range label={T.set.lh[0]} min={130} max={220} step={5} value={l.lh} show={SHOW.lh} onChange={(v) => setLook('lh', v)} /></Row>
          <Row title={T.set.pageFont[0]} sub={T.set.pageFont[1]}><Segmented label={T.set.pageFont[0]} value={l.pageFont} options={PAGE_FONTS()} onChange={(v) => setLook('pageFont', v)} /></Row>
          <Row title={T.set.pageLh[0]} sub={T.set.pageLh[1]}><Segmented label={T.set.pageLh[0]} value={l.pageLh} options={[['book', T.look.fonts.book], ['own', T.set.mine]]} onChange={(v) => setLook('pageLh', v)} /></Row>
          <Row title={T.set.screenon[0]} sub={isPhone ? T.phone.set.screenon : T.set.screenon[1]}><Toggle label={T.set.screenon[0]} on={l.screenon} onChange={(v) => setLook('screenon', v)} /></Row>
          <Row title={T.set.marks[0]} sub={T.set.marks[1]}><Segmented label={T.set.marks[0]} value={l.mkStyle} options={[['tint', T.set.tint], ['line', T.set.underline]]} onChange={(v) => setLook('mkStyle', v)} /></Row>
          <Row title={T.set.notes[0]} sub={T.set.notes[1]}><Toggle label={T.set.notes[0]} on={l.mkNotes} onChange={(v) => setLook('mkNotes', v)} /></Row>
          <Row title={T.set.ink[0]} sub={T.set.ink[1]}><Toggle label={T.set.ink[0]} on={l.mkInk} onChange={(v) => setLook('mkInk', v)} /></Row>
          <Row title={T.set.ticks[0]} sub={T.set.ticks[1]}><Toggle label={T.set.ticks[0]} on={l.mkTicks} onChange={(v) => setLook('mkTicks', v)} /></Row>
          <Row title={T.set.neg[0]} sub={T.set.neg[1]}><Toggle label={T.set.neg[0]} on={l.neg} onChange={(v) => setLook('neg', v)} /></Row>
        </div>
        {head('look', T.set.h.look)}
        <div className="list">
          <Row title={T.set.page[0]} sub={T.set.page[1]}><Segmented label={T.set.page[0]} value={l.page} options={PAGES()} onChange={(v) => setLook('page', v)} /></Row>
          <PageColors />
          <Row title={T.set.accent[0]} sub={T.set.accent[1]}>
            <span className="color-row">
              <span className="select-wrap"><select className="input" aria-label={T.set.accent[0]} value={l.accent} onChange={(e) => setLook('accent', e.target.value as typeof l.accent)}>{ACCENTS.map((k) => <option key={k} value={k}>{T.look.accents[k]}</option>)}</select><Icon n="chevron-down" c="icon-sm" /></span>
              <ColorPick label={T.set.accentWell} value={l.cAccent} onChange={(v) => setColor('cAccent', v)} />
            </span>
          </Row>
          {!isPhone && <Row title={T.set.density[0]} sub={T.set.density[1]}><Segmented label={T.set.density[0]} value={l.density} options={[['comfortable', T.set.comfortable], ['compact', T.set.compact]]} onChange={(v) => setLook('density', v)} /></Row>}
          <Row title={T.set.covers[0]} sub={isPhone ? T.phone.set.covers : T.set.covers[1]}><Toggle label={T.set.covers[0]} on={l.covers} onChange={(v) => setLook('covers', v)} /></Row>
          <Row title={T.set.wash[0]} sub={T.set.wash[1]}><Range label={T.set.wash[0]} min={0} max={30} value={l.wash} show={SHOW.wash} onChange={(v) => setLook('wash', v)} /></Row>
          {!isPhone && <Row title={T.set.hero[0]} sub={T.set.hero[1]}><Range label={T.set.hero[0]} min={48} max={160} value={l.hero} show={SHOW.hero} onChange={(v) => setLook('hero', v)} /></Row>}
          <Row title={T.set.ruler[0]} sub={T.set.ruler[1]}><Toggle label={T.set.ruler[0]} on={l.ruler} onChange={(v) => setLook('ruler', v)} /></Row>
          <Row title={T.set.dots[0]} sub={T.set.dots[1]}><Toggle label={T.set.dots[0]} on={l.dots} onChange={(v) => setLook('dots', v)} /></Row>
          <Row title={T.set.leds[0]} sub={T.set.leds[1]}><Toggle label={T.set.leds[0]} on={l.leds} onChange={(v) => setLook('leds', v)} /></Row>
          <Row title={T.set.keylabels[0]} sub={isPhone ? T.phone.set.keylabels : T.set.keylabels[1]}><Toggle label={T.set.keylabels[0]} on={l.keylabels} onChange={(v) => setLook('keylabels', v)} /></Row>
          {!isPhone && <Row title={T.set.readout[0]} sub={T.set.readout[1]}><Toggle label={T.set.readout[0]} on={l.readout} onChange={(v) => setLook('readout', v)} /></Row>}
          {!isPhone && <Row title={T.set.sidepanel[0]} sub={T.set.sidepanel[1]}><Toggle label={T.set.sidepanel[0]} on={l.sidepanel} onChange={(v) => setLook('sidepanel', v)} /></Row>}
          {!isPhone && <Row title={T.set.rail[0]} sub={T.set.rail[1]}><Toggle label={T.set.rail[0]} on={l.rail} onChange={(v) => setLook('rail', v)} /></Row>}
          {!isPhone && <Row title={T.set.colw[0]} sub={T.set.colw[1]}><Range label={T.set.colw[0]} min={60} max={140} step={5} value={l.colw} show={SHOW.colw} onChange={(v) => setLook('colw', v)} /></Row>}
          {!isPhone && <Row title={T.set.stats[0]} sub={T.set.stats[1]}><span className="stat-picks">{STATS.map((k) => <label key={k} className="check"><input type="checkbox" checked={l[k]} disabled={!l.sidepanel} onChange={(e) => setLook(k, e.target.checked)} /> {T.set.stat[k]}</label>)}</span></Row>}
        </div>
        {head('glow', T.set.h.glow)}
        <div className="list">
          <Row title={T.set.bright[0]} sub={T.set.bright[1]}><Segmented label={T.set.bright[0]} value={l.bright} options={[['line', T.set.line], ['sentence', T.set.sentence], ['spoken', T.set.spokenLong], ['all', T.set.all]]} onChange={(v) => setLook('bright', v)} /></Row>
          <Row title={T.set.dim[0]} sub={T.set.dim[1]}><Range label={T.set.dimName} min={10} max={100} value={l.dim} show={SHOW.dim} onChange={(v) => setLook('dim', v)} /></Row>
          <Row title={T.set.h.glow} sub={T.set.glow[1]}><Segmented label={T.set.h.glow} value={l.v} options={[['A', T.set.fades], ['C', T.set.currentOnly]]} onChange={(v) => setLook('v', v)} /></Row>
          <Row title={T.set.strength[0]} sub={T.set.strength[1]}><Range label={T.set.strength[0]} min={0} max={150} value={l.glow} show={SHOW.glow} onChange={(v) => setLook('glow', v)} /></Row>
          <Row title={T.set.trail[0]} sub={T.set.trail[1]}><Range label={T.set.trail[0]} min={2} max={40} value={l.trail} show={SHOW.trail} onChange={(v) => setLook('trail', v)} /></Row>
          <Row title={T.set.timing[0]} sub={T.set.timing[1]}><Range label={T.set.timing[0]} min={-500} max={500} step={25} value={l.syncms} show={SHOW.syncms} onChange={(v) => setLook('syncms', v)} /></Row>
          <Row title={T.set.guessed[0]} sub={T.set.guessed[1]}><Toggle label={T.set.guessed[0]} on={l.guessed} onChange={(v) => setLook('guessed', v)} /></Row>
          <Row title={T.set.vtext[0]} sub={isPhone ? T.phone.set.vtext : T.set.vtext[1]}><Toggle label={T.set.vtext[0]} on={l.vtext} onChange={(v) => setLook('vtext', v)} /></Row>
          <Row title={T.set.characters[0]} sub={T.set.characters[1]}><Toggle label={T.set.characters[0]} on={l.characters} onChange={(v) => setLook('characters', v)} /></Row>
        </div>
        {head('focus', T.set.h.focus)}
        <div className="list">
          <Row title={T.set.focus[0]} sub={T.set.focus[1]}><Toggle label={T.set.h.focus} on={l.focus} onChange={(v) => setLook('focus', v)} /></Row>
          <Row title={T.set.chrome[0]} sub={isPhone ? T.phone.set.chrome : T.set.chrome[1]}><Toggle label={T.set.chrome[0]} on={l.chrome} onChange={(v) => setLook('chrome', v)} /></Row>
          <Row title={T.set.glide[0]} sub={T.set.glide[1]}><Toggle label={T.set.glide[0]} on={l.glide} onChange={(v) => setLook('glide', v)} /></Row>
          <Row title={T.set.band[0]} sub={T.set.band[1]}><Toggle label={T.set.band[0]} on={l.band} onChange={(v) => setLook('band', v)} /></Row>
          <Row title={T.set.bandH[0]}><Range label={T.set.bandH[1]} min={64} max={480} value={l.bandH} show={SHOW.bandH} onChange={(v) => setLook('bandH', v)} /></Row>
          <Row title={T.set.follow[0]} sub={T.set.follow[1]}><Toggle label={T.set.follow[0]} on={l.follow} onChange={(v) => setLook('follow', v)} /></Row>
        </div>
        {head('word', T.set.h.word, T.set.wordNote)}
        <div className="list">
          <Row title={T.set.wsize[0]} sub={isPhone ? '' : T.set.wsize[1]}><Range label={T.set.wsize[0]} min={WORD[0]} max={WORD[1]} value={l.wsize} show={SHOW.wsize} onChange={(v) => setLook('wsize', v)} /></Row>
          <Row title={T.set.bedWsize[0]} sub={T.set.bedWsize[1]}><Range label={T.set.bedWsize[0]} min={WORD[0]} max={WORD[1]} value={l.bedWsize} show={SHOW.bedWsize} onChange={(v) => setLook('bedWsize', v)} /></Row>
          <Row title={T.set.past[0]} sub={T.set.past[1]}><Toggle label={T.set.past[2]} on={l.past} onChange={(v) => setLook('past', v)} /></Row>
          <Row title={T.set.pastn[0]}><Range label={T.set.pastn[1]} min={1} max={5} value={l.pastn} show={SHOW.pastn} onChange={(v) => setLook('pastn', v)} /></Row>
          <Row title={T.set.next[0]} sub={T.set.next[1]}><Toggle label={T.set.next[2]} on={l.next} onChange={(v) => setLook('next', v)} /></Row>
          <Row title={T.set.nextn[0]}><Range label={T.set.nextn[1]} min={1} max={5} value={l.nextn} show={SHOW.nextn} onChange={(v) => setLook('nextn', v)} /></Row>
          <Row title={T.set.side[0]}><Range label={T.set.side[1]} min={10} max={100} value={l.side} show={SHOW.side} onChange={(v) => setLook('side', v)} /></Row>
          {!isPhone && <Row title={T.set.hover[0]} sub={T.set.hover[1]}><Toggle label={T.set.hover[2]} on={l.hoverpause} onChange={(v) => setLook('hoverpause', v)} /></Row>}
          {!isPhone && <Row title={T.set.resume[0]} sub={T.set.resume[1]}><Range label={T.set.resume[2]} min={1} max={10} value={l.resume} show={SHOW.resume} onChange={(v) => setLook('resume', v)} /></Row>}
        </div>
        {!isPhone && <>
        {p.book && !p.book.textOnly && <Speakers book={p.book} />}
        {head('transcribing', T.set.h.transcribing)}
        <div className="list">
          <Row title={T.set.when[0]} sub={T.set.when[1]}><Segmented label={T.set.when[0]} value={p.settings.startDefault} options={[['stream', T.set.stream], ['all', T.set.waitAll]]} onChange={(v) => set({ startDefault: v })} /></Row>
          <Row title={T.set.engine} sub={T.set.engineOn(gpu)} />
          <Row title={T.set.program[0]} sub={p.settings.python ? <span className="path">{p.settings.python}</span> : T.set.program[1]}>
            {p.settings.python && <button className="btn btn-ghost btn-sm" onClick={() => set({ python: '' })}>{T.set.own}</button>}
            <button className="btn btn-sm" onClick={pickPython}><Icon n="folder" c="icon-sm" /> {T.set.change}</button>
          </Row>
          <Row title={T.set.models[0]} sub={p.settings.modelsDir ? <span className="path">{p.settings.modelsDir}</span> : T.set.models[1]}>
            {p.settings.modelsDir && <button className="btn btn-ghost btn-sm" onClick={() => set({ modelsDir: '' })}>{T.set.own}</button>}
            <button className="btn btn-sm" onClick={pickModels}><Icon n="folder" c="icon-sm" /> {T.set.change}</button>
          </Row>
          <Row title={T.set.aloud[0]} sub={p.settings.aloudDir ? <span className="path">{p.settings.aloudDir}</span> : T.set.aloud[1]}>
            {p.settings.aloudDir && <button className="btn btn-ghost btn-sm" onClick={() => set({ aloudDir: '' })}>{T.set.own}</button>}
            <button className="btn btn-sm" onClick={pickAloud}><Icon n="folder" c="icon-sm" /> {T.set.change}</button>
          </Row>
          <Row title={T.set.games[0]} sub={T.set.games[1]}><Toggle label={T.set.games[0]} on={p.settings.pauseForGames} onChange={(v) => set({ pauseForGames: v })} /></Row>
        </div>
        {head('storage', T.set.h.storage)}
        <div className="list">
          <Storage settings={p.settings} set={set} />
        </div>
        <h3 className="sec-h">{T.set.h.setup}</h3>
        <div className="list">
          <SetupList repair />
        </div>
        </>}
        <h3 className="sec-h">{T.set.h.words}</h3>
        <div className="list">
          <Dictionaries />
        </div>
        {!isPhone && <>
        {head('sources', T.set.h.sources)}
        <div className="list">
          <Row title={T.set.login[0]} sub={T.set.login[1]}>
            <span className="select-wrap"><select className="input" aria-label={T.set.login[0]} value={p.settings.cookiesFrom} onChange={(e) => set({ cookiesFrom: e.target.value })}><option value="">{T.set.noLogin}</option><option value="firefox">Firefox</option><option value="edge">Edge</option><option value="chrome">Chrome</option></select><Icon n="chevron-down" c="icon-sm" /></span>
          </Row>
        </div>
        <h3 className="sec-h">{T.set.h.sync}</h3>
        <div className="list">
          <Row title={T.set.folder[0]} sub={<><span className="path">{p.settings.booksDir}</span>{T.set.folder[1]}</>}><button className="btn btn-sm" onClick={pickFolder}><Icon n="folder" c="icon-sm" /> {T.set.change}</button></Row>
          <Row title={T.set.wifi[0]} sub={T.set.wifi[1]}><Toggle label={T.set.wifi[0]} on={false} disabled onChange={() => {}} /></Row>
        </div>
        {head('presence', T.set.h.presence)}
        <div className="list">
          <Row title={T.set.ask[0]} sub={T.set.ask[1]}><Toggle label={T.set.ask[0]} on={l.askIdle} onChange={(v) => setLook('askIdle', v)} /></Row>
          <Row title={T.set.askAfter[0]}><Range label={T.set.askAfter[1]} min={5} max={90} step={5} value={l.askAfter} show={SHOW.askAfter} onChange={(v) => setLook('askAfter', v)} /></Row>
          <Row title={T.set.answer[0]} sub={T.set.answer[1]}><Range label={T.set.answer[2]} min={15} max={180} step={15} value={l.askAnswer} show={SHOW.askAnswer} onChange={(v) => setLook('askAnswer', v)} /></Row>
          <Row title={T.set.chime}><Toggle label={T.set.chime} on={l.askChime} onChange={(v) => setLook('askChime', v)} /></Row>
          <Row title={T.set.back[0]} sub={T.set.back[1]}><Toggle label={T.set.back[0]} on={l.askBack} onChange={(v) => setLook('askBack', v)} /></Row>
        </div>
        </>}
        {head('window', isPhone ? T.set.language[0] : T.set.h.window)}
        <div className="list">
          <Row title={T.set.language[0]} sub={isPhone ? T.phone.set.language : T.set.language[1]}><Segmented label={T.set.language[0]} value={l.lang} options={[['auto', isPhone ? T.phone.set.langAuto : T.set.langAuto], ['en', 'English'], ['pt', 'Português']]} onChange={(v) => setLook('lang', v)} /></Row>
          {!isPhone && <Row title={T.set.remember[0]} sub={T.set.remember[1]}><Toggle label={T.set.remember[0]} on={p.settings.rememberWindow} onChange={(v) => set({ rememberWindow: v })} /></Row>}
          {!isPhone && <Row title={T.window.fullIn} sub={<>{T.set.full[0]}<kbd>F11</kbd>{T.set.full[1]}<kbd>Esc</kbd>{T.set.full[2]}</>}><button className="btn btn-sm" onClick={toggleFullscreen}>{full ? T.window.fullOut : T.window.fullIn}</button></Row>}
        </div>
        {!isPhone && <>
        <Updates head={head('updates', T.set.h.updates)} auto={p.settings.autoUpdate} onAuto={(v) => set({ autoUpdate: v })} />
        <Privacy settings={p.settings} set={set} onDeleted={p.onDeleted} />
        </>}
        {isPhone && <>
          <Updates head={<h3 className="sec-h">{T.set.h.updates}</h3>} auto={p.settings.autoUpdate} onAuto={(v) => set({ autoUpdate: v })} />
          <h3 className="sec-h">{T.set.data.h}</h3>
          <div className="list"><div className="set-prose">
            <p><b>{T.phone.here[0]}</b>{T.phone.here[1]}<span className="path">{p.settings.booksDir}</span>{T.phone.here[2]}</p>
            <p><b>{T.phone.online[0]}</b>{T.phone.online[1]}</p>
          </div></div>
        </>}
        {err && <p className="set-err" role="alert">{err}</p>}{say && <p className="set-err set-say" role="status">{say}</p>}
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
      <h3 className="sec-h">{T.set.speakers} <span className="muted">{book.title}</span></h3>
      <div className="list">
        <Row title={T.set.showNames}><Segmented label={T.set.showNames} value={book.showNames} options={[['change', T.set.whenChange], ['every', T.set.every], ['never', T.set.never]]} onChange={(v) => api.updateBook(book.id, { showNames: v })} /></Row>
        {book.voices.map((v, i) => v.secs <= 0 ? null : (
          <div className="list-row" key={i}>
            <span className="vdot big" style={{ '--tone': `var(--color-${v.color})` } as React.CSSProperties}></span>
            <span className="list-main"><input className="input name-in" value={names[i] ?? ''} placeholder={voiceName('', i)} aria-label={T.set.nameOf(i + 1)} onChange={(e) => setNames(names.map((n, k) => (k === i ? e.target.value : n)))} onBlur={() => saveVoices()} /></span>
            <span className="list-trail">
              <span className="muted tnum">{T.set.ofBook(Math.round((v.secs / total) * 100))}</span>
              <span className="select-wrap color-pick">
                <span className="vdot" style={{ '--tone': `var(--color-${v.color})` } as React.CSSProperties}></span>
                <select className="input" aria-label={T.set.colorOf(voiceName(v.name, i))} value={v.color} onChange={(e) => saveVoices(book.voices.map((x, k) => (k === i ? { ...x, name: names[k] ?? x.name, color: e.target.value } : { ...x, name: names[k] ?? x.name })))}>
                  {COLORS.map((k) => <option key={k} value={k}>{T.look.voices[k]}</option>)}
                </select><Icon n="chevron-down" c="icon-sm" />
              </span>
              <button className="btn btn-ghost btn-sm" disabled={v.sample < 0} onClick={() => hear(v.sample)}><Icon n="play" c="icon-sm" /> {T.set.hear}</button>
            </span>
          </div>
        ))}
        {live.length > 1 && (merging ? (
          <Row title={T.set.merge[0]} sub={T.set.merge[2]}>
            <VoicePick label={T.set.mergeFrom} value={from} onChange={setFrom} options={live} name={(i) => voiceName(names[i] ?? '', i)} />
            <span className="muted">{T.set.into}</span>
            <VoicePick label={T.set.mergeInto} value={into} onChange={setInto} options={live} name={(i) => voiceName(names[i] ?? '', i)} />
            <button className="btn btn-sm" onClick={() => setMerging(false)}>{T.common.cancel}</button>
            <button className="btn btn-primary btn-sm" disabled={from === into} onClick={() => api.mergeVoices(book.id, from, into).then(() => setMerging(false))}>{T.set.mergeGo}</button>
          </Row>
        ) : (
          <Row title={T.set.merge[0]} sub={T.set.merge[1]}><button className="btn btn-sm" onClick={() => { setFrom(live[live.length - 1]); setInto(live[0]); setMerging(true); }}><Icon n="user" c="icon-sm" /> {T.set.mergeAsk}</button></Row>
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
    const f = await open({ multiple: false, filters: [{ name: T.library.bookText, extensions: BOOK_FILES }] });
    if (typeof f === 'string') api.setBookText(book.id, f).then(() => setErr(''), (e) => setErr(plain(e).text));
  };
  const sub = err || textMatch(book).long;
  return (
    <Row title={T.library.bookText} sub={sub}>
      <button className="btn btn-sm" onClick={pick}><Icon n="file-text" c="icon-sm" /> {book.textFile ? T.set.change : T.set.addDots}</button>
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

