import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api, on, type LeftOut } from '../shared/api';
import { AUDIO_FILES, BOOK_FILES } from '../shared/files';
import { initials, span, speedOf } from '../shared/format';
import { plain, type Plain } from '../shared/errors';
import { ReportError } from '../shared/FailNote';
import { Menu, type MenuItem } from '../shared/Menu';
import { Icon, Segmented } from '../shared/ui';
import { apart, asNew, hadAlready, join, length, put, sortFiles, type NewOne } from './domain/many';
import { T } from '../text';

const TONES = ['violet', 'info', 'warning', 'positive', 'negative'];

const why = (l: LeftOut) => (l.why === 'error' ? plain(l.text).text : l.why === 'twice' ? T.many.twice(l.of ?? '') : T.many.why[l.why]);
/** What the book is made of, in words. */
const made = (b: NewOne) => {
  const text = b.text?.ext.toUpperCase();
  return [b.here && T.many.here, b.author, b.audio.length > 0 && span(length(b)), b.audio.length > 1 && T.many.inOrder(b.audio.length),
    !b.audio.length ? T.many.toRead(text!) : text ? T.many.withText(text) : T.many.audioOnly].filter(Boolean).join(' · ');
};

/** Many files or a folder: what Fonema made of them, to look over before anything is added (approved mock: proto/mock-many.src.html). */
export function ManyBooks(p: { paths: string[]; dlg: RefObject<HTMLDivElement | null>; startDefault: 'stream' | 'all'; onClose: () => void; onAdded: () => void }) {
  const [paths, setPaths] = useState(p.paths);
  /** null: still looking */
  const [books, setBooks] = useState<NewOne[] | null>(null);
  const [left, setLeft] = useState<LeftOut[]>([]);
  const [files, setFiles] = useState(0);
  const [looked, setLooked] = useState<[number, number]>([0, 0]);
  const [off, setOff] = useState<number[]>([]);
  const [shown, setShown] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [lang, setLang] = useState('auto');
  const [voices, setVoices] = useState<'find' | 'one'>('find');
  const [err, setErr] = useState<{ title: string; what: string; why: Plain } | null>(null);
  /** which one is being added, of how many */
  const [adding, setAdding] = useState<[number, number] | null>(null);
  const [speed, setSpeed] = useState(speedOf());
  const next = useRef(1);
  const live = useRef(true);
  useEffect(() => { live.current = true; p.dlg.current?.focus({ preventScroll: true }); return () => { live.current = false; api.lookInto([]).catch(() => {}); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let mine = true;
    setBooks(null); setErr(null); setLooked([0, 0]);
    const un = on.looking((done, of) => { if (mine) setLooked([done, of]); });
    Promise.all([api.lookInto(paths), api.books()]).then(([l, library]) => {
      if (!mine) return;
      const s = sortFiles(l.files, l.left, library);
      next.current = Math.max(0, ...s.books.map((b) => b.id)) + 1;
      setBooks(s.books); setLeft(s.left); setFiles(l.files.length + l.left.length); setSpeed(speedOf(undefined, library));
      // nothing is added twice unless it is asked for
      setOff(hadAlready(s.books));
    }, (e) => { if (mine) { const x = plain(e); setBooks([]); setLeft([]); setFiles(0); setErr({ title: T.many.failLook, what: T.many.failLook, why: x }); } });
    return () => { mine = false; un.then((f) => f()); };
  }, [paths]);

  // it stands over the list, which may be scrolled
  useEffect(() => { if (err) { p.dlg.current?.querySelector('.dlg-body')?.scrollTo(0, 0); p.dlg.current?.focus({ preventScroll: true }); } }, [err]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The book whose answered question or files were just taken off the page, with the button that had the focus. */
  const to = useRef(0);
  useEffect(() => { if (to.current) document.getElementById(`mb-${to.current}`)?.focus(); to.current = 0; }, [books]);

  const pick = async () => {
    const f = await open({ multiple: true, filters: [{ name: T.add.either, extensions: [...AUDIO_FILES, ...BOOK_FILES] }] });
    const all = [f ?? []].flat();
    if (all.length) setPaths(all);
  };

  const ticked = books?.filter((b) => !off.includes(b.id)) ?? [];
  const tick = (b: NewOne) => setOff((x) => (x.includes(b.id) ? x.filter((i) => i !== b.id) : [...x, b.id]));
  /** Two of them as one, in the place of the first; `null` when both have a text. */
  const one = (a: NewOne, b: NewOne) => {
    const both = join(a, b);
    if (!both) return;
    setBooks((all) => all!.filter((x) => x !== b).map((x) => (x === a ? both : x.maybe === b.id ? { ...x, maybe: undefined } : x)));
    setOff((x) => [...x.filter((i) => i !== a.id && i !== b.id), ...(both.here ? [a.id] : [])]);
    setShown(to.current = a.id);
  };
  const split = (b: NewOne) => {
    const each = apart(b, next.current);
    next.current += each.length;
    setBooks((all) => all!.flatMap((x) => (x === b ? each : [x.maybe === b.id ? { ...x, maybe: undefined } : x])));
    if (off.includes(b.id)) setOff((x) => [...x, ...each.map((e) => e.id)]);
    setShown(0);
    to.current = each[0].id;
  };
  const two = (b: NewOne) => {
    setBooks((all) => all!.map((x) => (x === b ? { ...x, maybe: undefined } : x)));
    setOff((x) => x.filter((i) => i !== b.id));
    to.current = b.id;
  };
  const add = async () => {
    setErr(null);
    const done: number[] = [];
    for (const [i, b] of ticked.entries()) {
      if (!live.current) return;
      setAdding([i + 1, ticked.length]);
      try {
        if (b.audio.length) await api.addBook({ ...asNew(b), language: lang, findSpeakers: voices === 'find', waitAll: p.startDefault === 'all' });
        else await api.addTextBook(b.text!.path);
        done.push(b.id);
      } catch (e) {
        const x = plain(e);
        // those that went in leave the list: adding again goes on with the rest
        if (live.current) { setBooks((all) => all!.filter((x) => !done.includes(x.id))); setErr({ title: T.many.failAdd(b.title), what: T.add.failAdd, why: x }); setAdding(null); }
        return;
      }
    }
    if (live.current) p.onAdded();
  };

  const audio = ticked.reduce((s, b) => s + length(b), 0);
  const none = !!books && !books.length;
  const title = books?.length === 1 ? T.library.add : T.many.h;
  const used = books?.length === 1 ? books[0].audio.length + (books[0].text ? 1 : 0) : 0;
  const say = adding ? T.many.adding(...adding) : audio ? T.many.ready(span(audio), Math.max(1, Math.round(audio / speed / 60))) : '';

  const row = (b: NewOne) => {
    const mate = b.maybe ? books!.find((x) => x.id === b.maybe) : undefined;
    const rest = books!.filter((x) => x !== b && put(x, b));
    const isOff = off.includes(b.id), isOpen = shown === b.id;
    return (
      <li key={b.id}>
        <div className={`mb${isOff ? ' off' : ''}`}>
          <label className="check"><input type="checkbox" checked={!isOff} aria-label={T.many.addIt(b.title)} onChange={() => tick(b)} /></label>
          <span className="cover" style={{ '--tone': `var(--color-${TONES[b.id % TONES.length]})` } as React.CSSProperties} aria-hidden="true">{initials(b.title)}</span>
          <span className="fd-main"><span className="list-title" title={b.title}>{b.title}</span><span className="list-sub">{made(b)}</span></span>
          <button id={`mb-${b.id}`} className="btn btn-ghost btn-sm btn-icon" aria-expanded={isOpen} aria-label={T.many.filesOf(b.title)} onClick={() => setShown(isOpen ? 0 : b.id)}><Icon n="chevron-down" /></button>
        </div>
        {mate && put(mate, b) && (
          <div className="mb-ask" role="group" aria-label={T.many.ask.join(mate.title)}>
            <p><Icon n="circle-help" />{T.many.ask[0]}<b>{mate.title}</b>{T.many.ask[1]}</p>
            <button className="btn btn-sm" onClick={() => one(mate, b)}><Icon n="link" c="icon-sm" /> {T.many.yes}</button>
            <button className="btn btn-sm btn-ghost" onClick={() => two(b)}>{T.many.no}</button>
          </div>
        )}
        {isOpen && (
          <div className="mb-in">
            <ul className="mb-files thin-scroll">
              {[...b.audio, ...(b.text ? [b.text] : [])].map((f) => <li key={f.path}><Icon n={f.kind === 'text' ? 'file-text' : 'volume-2'} /><span title={f.path}>{f.name}</span><b>{f.kind === 'audio' && span(f.duration)}</b></li>)}
            </ul>
            <div className="mb-do">
              {b.audio.length + (b.text ? 1 : 0) > 1 && <button className="btn btn-sm" onClick={() => split(b)}><Icon n="x" c="icon-sm" /> {T.many.split}</button>}
              {rest.length > 0 && <button className="btn btn-sm" aria-haspopup="menu" onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4, items: rest.map((x) => ({ icon: x.audio.length ? 'volume-2' : 'file-text', label: x.title, onClick: () => one(b, x) })) });
              }}><Icon n="link" c="icon-sm" /> {T.many.join}</button>}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <div className="dlg" ref={p.dlg} tabIndex={-1} role="dialog" aria-label={title} aria-modal="true">
        <div className="dialog-head"><h2>{title}</h2><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={p.onClose}><Icon n="x" /></button></div>
        <div className="dlg-body thin-scroll" inert={!!adding}>
          {err && (
            <div className="alert" role="alert" style={{ '--tone': 'var(--color-negative)', '--tone-soft': 'var(--color-negative-soft)' } as React.CSSProperties}>
              <Icon n="circle-x" /><div className="alert-content"><p className="alert-title">{err.title}</p><p className="alert-body" title={err.why.detail || undefined}>{err.why.text}</p>
                <div className="alert-actions"><ReportError title={err.what} why={err.why} /></div></div>
            </div>
          )}
          {!books ? (
            <div className="field"><p className="many-say" role="status">{looked[1] ? T.many.looking(looked[1]) : T.many.lookingAt} {looked[1] > 0 && <span className="muted">{T.many.done(looked[0])}</span>}</p>
              <div className="many-bar" aria-hidden="true"><i style={{ transform: `scaleX(${looked[1] ? looked[0] / looked[1] : 0})` }}></i></div></div>
          ) : none ? files > 0 && <p className="many-say">{T.many.none(files)}</p>
            : <>{(books.length > 1 || used > 1) && <p className="muted many-say">{books.length > 1 ? T.many.sorted(files) : T.many.together(used)}</p>}<ul className="many">{books.map(row)}</ul></>}
          {books && left.length > 0 && (
            <details className="many-left" open={none}><summary>{T.many.left(left.length)}</summary><ul>{left.map((l, i) => <li key={i}><b>{l.name}</b>: {why(l)}</li>)}</ul></details>
          )}
          {!none && books?.some((b) => b.audio.length) && (
            <div className="two">
              <div className="field"><label htmlFor="lang">{T.add.language}</label><span className="select-wrap"><select id="lang" className="input" value={lang} onChange={(e) => setLang(e.target.value)}><option value="auto">{T.add.findIt}</option><option value="en">English</option><option value="pt">Português (Brasil)</option></select><Icon n="chevron-down" c="icon-sm" /></span></div>
              <div className="field"><label>{T.add.voices}</label><Segmented label={T.add.voices} value={voices} onChange={setVoices} options={[['find', <><Icon n="user" c="icon-sm" /> {T.add.findSpeakers}</>], ['one', T.add.one]]} /></div>
            </div>
          )}
        </div>
        <div className="dialog-foot">
          {say && <span className="foot-say" role="status">{say}</span>}
          <button className="btn" onClick={p.onClose}>{T.common.cancel}</button>
          {none ? <button className="btn btn-primary" onClick={pick}><Icon n="upload" /> {T.many.other}</button>
            : books && <button className="btn btn-primary" disabled={!ticked.length || !!adding} onClick={add}><Icon n="plus" /> {T.many.go(ticked.length)}</button>}
        </div>
      </div>
      {menu && <Menu x={menu.x} y={menu.y} label={T.many.join} onClose={closeMenu} items={menu.items} />}
    </>
  );
}
