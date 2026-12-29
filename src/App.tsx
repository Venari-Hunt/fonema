import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getVersion, onBackButtonPress } from '@tauri-apps/api/app';
import { ReadyToast } from './shared/ReadyToast';
import { UpdateToast, UpdatedToast } from './shared/UpdateToast';
import { setBugPlace } from './shared/bug';
import { setScreenSource, type ReaderPlace, type Restore } from './shared/updates';
import { whereIn } from './shared/where';
import { api, on, type Book, type Now, type Settings as S } from './shared/api';
import { initLook, useLang } from './shared/look';
import { initLabels } from './shared/labels';
import { Library } from './library/Library';
import { matesOf } from './library/domain/collections';
import { apart } from './library/domain/coming';
import { AddBook } from './add/AddBook';
import { ReadAloud } from './add/ReadAloud';
import { Reader } from './reader/Reader';
import { LinkBar } from './reader/components/LinkBar';
import { FirstOpen } from './first/FirstOpen';
import { Intro } from './first/Intro';
import { Settings } from './settings/Settings';
import { Help } from './help/Help';
import { Shortcuts } from './help/Shortcuts';
import { refreshSetup, runSetup, setupDone } from './shared/setup';
import { closeTop } from './shared/back';
import { isPhone, phone } from './shared/phone';
import { PhoneFiles } from './first/PhoneFiles';
import { T } from './text';

type Screen = { s: 'library' } | { s: 'diary' } | { s: 'intro' } | { s: 'reader'; id: string; at?: number } | { s: 'settings'; back: Screen } | { s: 'help'; back: Screen; at?: 'news' };

/** Where a book is on its way to being heard; a text whose audio comes in gets there too. */
const stateOf = (b: Book) => (b.joins || b.textOnly ? 'text' : b.status);

/** The shortcuts sheet stays through every change of screen. */
export function App() {
  useLang();
  return <><Screens /><Shortcuts /></>;
}

function Screens() {
  const [settings, setSettings] = useState<S | null>(null);
  const [booksIn, setBooksIn] = useState(false);
  const [all, setBooks] = useState<Book[]>([]);
  const { books, coming } = useMemo(() => apart(all), [all]);
  const [now, setNow] = useState<Now>({ book: '', phase: 'idle', note: '' });
  const [screen, setScreen] = useState<Screen>({ s: 'library' });
  const [aloud, setAloud] = useState<Book | null>(null);
  // MOCK: ?aloud opens the window by itself, so its link needs no hunting for the book's menu
  const showAloud = useRef(new URLSearchParams(location.search).has('aloud'));
  useEffect(() => {
    const text = books.find((b) => b.textOnly);
    if (showAloud.current && text) { showAloud.current = false; setAloud(text); }
  }, [books]);
  const [adding, setAdding] = useState<{ link?: string; into?: Book; files?: string[] } | null>(null);
  // files dropped on the library open Add book; once it is open, they are its own to take
  const dropped = useCallback((files: string[]) => setAdding((a) => a ?? { files }), []);
  const [autoplay, setAutoplay] = useState(false);
  const [first, setFirst] = useState(false);
  const [readyId, setReadyId] = useState('');
  const status = useRef(new Map<string, string>());
  /** the book open as a text, to go on reading in when its audio comes */
  const asText = useRef('');
  const closeReady = useCallback(() => setReadyId(''), []);
  const [resume, setResume] = useState<ReaderPlace | null>(null);
  const [updated, setUpdated] = useState<{ version: string; where: string } | null>(null);
  const closeUpdated = useCallback(() => setUpdated(null), []);
  // the screen an update comes back to
  const screenRef = useRef(screen);
  screenRef.current = screen;
  useEffect(() => { setScreenSource(() => screenRef.current); setBugPlace(() => screenRef.current.s); }, []);

  // the phone (docs/phone.md): whether it lets Fonema into the books folder, and its Back button
  const [files, setFiles] = useState<boolean | null>(isPhone ? null : true);
  useEffect(() => {
    if (!isPhone) return;
    phone.files().then(setFiles, () => setFiles(false));
    const listening = [
      // on screen again: the switch may have been turned on, and books may have come from the PC
      phone.onBack((ok) => { setFiles(ok); if (ok) api.books().then(setBooks).catch(() => {}); }),
      onBackButtonPress(() => {
        if (closeTop()) return;
        const s = screenRef.current;
        if (s.s === 'library' || s.s === 'intro') phone.leave(); else setScreen('back' in s ? s.back : { s: 'library' });
      }),
    ];
    return () => { listening.forEach((l) => l.then((x) => x.unregister()).catch(() => {})); };
  }, []);

  // no books on the PC: maybe their folder can't be reached (a drive unplugged). Looks again by itself until it is back.
  const [lost, setLost] = useState(false);
  const bare = !isPhone && booksIn && !books.length;
  const lookForFolder = useCallback(async () => {
    const there = await api.booksFolderThere();
    if (there) setBooks(await api.books());
    setLost(!there);
    return there;
  }, []);
  useEffect(() => {
    if (!bare) { setLost(false); return; }
    lookForFolder().catch(() => {});
    const look = setInterval(() => { if (!document.hidden) lookForFolder().catch(() => {}); }, 3000);
    return () => clearInterval(look);
  }, [bare, settings?.booksDir, lookForFolder]);

  // the first books on their way from the PC show up by themselves
  const none = isPhone && !!files && !books.length;
  useEffect(() => {
    if (!none) return;
    const look = setInterval(() => { if (!document.hidden) api.books().then((all) => { if (all.length) setBooks(all); }).catch(() => {}); }, 5000);
    return () => clearInterval(look);
  }, [none]);

  useEffect(() => {
    const loaded = api.settings();
    loaded.then((s) => {
      setSettings(s);
      initLabels(s.labels);
      initLook(s.look, (look) => api.settings().then((cur) => api.saveSettings({ ...cur, look })));
    });
    // a new PC gets what it lacks by itself (docs/setup.md)
    if (!isPhone) refreshSetup().then((st) => { if (!setupDone(st)) runSetup(); }).catch(() => {});
    // After an update (shared/updates.ts): the place first, saved on the book again in case the last save was lost, then
    // the books, then the screen it was on. A normal start has no restore.json and opens the library as always.
    (async () => {
      const r = (await api.takeRestore().catch(() => null)) as Restore | null;
      const place = r?.reader ?? null;
      if (place) await api.updateBook(place.book, { position: place.position }).catch(() => {});
      const all = await api.books();
      all.forEach((b) => status.current.set(b.id, stateOf(b)));
      setBooks(all);
      const s = await loaded;
      if (!s.introDone) {
        // someone who already has books knows Fonema: never show it later, when their library happens to be empty
        if (all.length || isPhone) introDone(); else if (!r) setScreen({ s: 'intro' });
      }
      setBooksIn(true);
      if (!r) return;
      const was = r.screen as Screen | null;
      const known = (s: Screen | null): s is Screen =>
        !!s && (s.s === 'library' || s.s === 'diary' || (s.s === 'reader' && all.some((b) => b.id === s.id)) || ((s.s === 'settings' || s.s === 'help') && known(s.back)));
      if (place && all.some((b) => b.id === place.book)) setResume(place);
      if (known(was)) { if (was.s === 'reader') setAutoplay(!!place?.playing); setScreen(was); }
      if (r.from === 'mock') return; // mock mode's ?open= jump (src/dev/mock.ts) is no update
      const bk = place ? all.find((b) => b.id === place.book) : undefined;
      const version = await getVersion().catch(() => '');
      setUpdated({ version, where: bk ? T.app.backAt(bk.title, whereIn(bk, place!.position), place!.playing) : T.app.asLeft });
    })();
    api.now().then(setNow);
    const un = [
      on.book((b) => {
        // the moment a book finishes transcribing (not on first sight, so an old ready book never toasts)
        const was = status.current.get(b.id), is = stateOf(b);
        if (was && was !== 'ready' && is === 'ready') setReadyId(b.id);
        status.current.set(b.id, is);
      }),
      on.book((b) => setBooks((all) => {
        const i = all.findIndex((x) => x.id === b.id);
        if (i < 0) return [b, ...all];
        const next = all.slice();
        next[i] = b;
        return next;
      })),
      on.bookRemoved((id) => setBooks((all) => all.filter((x) => x.id !== id))),
      on.now(setNow),
    ];
    return () => { un.forEach((p) => p.then((f) => f())); };
  }, []);

  // marks, stars and reviews made on the phone come through the shared folder while this window waits behind others (docs/phone.md)
  useEffect(() => {
    if (isPhone) return;
    const back = () => {
      const s = screenRef.current;
      // the open book keeps its place: the reader has a newer one than any file
      if (s.s === 'reader') api.book(s.id).then((b) => setBooks((all) => all.map((x) => (x.id === b.id ? { ...x, marks: b.marks, grade: b.grade, liked: b.liked, diary: b.diary } : x))), () => {});
      else if (s.s === 'library' || s.s === 'diary') api.books().then(setBooks, () => {});
    };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, []);

  const introDone = () => api.settings().then((cur) => { const s = { ...cur, introDone: true }; setSettings(s); return api.saveSettings(s); }).catch(() => {});
  /** `at` = a mark's time, from the library's find box; else the book's own place */
  const open = (id: string, play = false, at?: number) => {
    setAutoplay(play);
    // the reader starts from what this gives back: the place may be newer than the list, from the other device
    api.updateBook(id, { opened: true }).then((b) => setBooks((all) => all.map((x) => (x.id === id ? b : x))), () => {}).then(() => setScreen({ s: 'reader', id, at }));
  };
  // what it asks (names, where to start) is kept in the book, which only the PC changes
  const onFirstOpen = useCallback(() => { if (!isPhone) setFirst(true); }, []);
  // the library row carries it from here, so a toast never comes back stale
  useEffect(() => { if (screen.s === 'library' || screen.s === 'diary') { setReadyId(''); setResume(null); asText.current = ''; } }, [screen.s]);

  // before the first intro the books decide the first screen; anyone else gets the library at once
  if (!settings || (!settings.introDone && !booksIn)) return null;
  if (files === null) return null;
  if (!files) return <PhoneFiles />;
  const current = screen.s === 'reader' ? books.find((b) => b.id === screen.id) : undefined;
  const toDiary = () => setScreen({ s: 'diary' });
  const lastOpened = [...books].sort((a, b) => b.openedAt - a.openedAt)[0];

  // The library shows "ready" in the book's own row (NEW tag); elsewhere the moment is a toast.
  const readyBook = screen.s !== 'library' ? books.find((b) => b.id === readyId) : undefined;
  const ready = readyBook && (
    <ReadyToast key={readyBook.id} book={readyBook} current={screen.s === 'reader' && screen.id === readyBook.id} audio={asText.current === readyBook.id}
      onOpen={() => { closeReady(); open(readyBook.id); }} onClose={closeReady} />
  );

  const toasts = <><LinkBar books={books} /><UpdateToast />{updated && <UpdatedToast version={updated.version} where={updated.where} onNews={() => setScreen({ s: 'help', back: screen.s === 'help' || screen.s === 'settings' ? screen.back : screen, at: 'news' })} onClose={closeUpdated} />}</>;

  if (screen.s === 'intro') {
    return <>{toasts}<Intro startDefault={settings.startDefault} onDone={() => { introDone(); api.books().then(setBooks); setScreen({ s: 'library' }); }} /></>;
  }
  if (screen.s === 'settings' || screen.s === 'help') {
    const back = screen.back;
    const bk = back.s === 'reader' ? books.find((b) => b.id === back.id) : lastOpened?.openedAt ? lastOpened : undefined;
    const backLabel = back.s === 'reader' && bk ? bk.title : T.common.library;
    if (screen.s === 'help') {
      return <>{ready}{toasts}<Help jump={screen} onIntro={() => setScreen({ s: 'intro' })}
        nav={[{ label: backLabel, onClick: () => setScreen(back) }, { label: T.diary.name, onClick: toDiary }, { label: isPhone ? T.phone.settings : T.common.settings, onClick: () => setScreen({ s: 'settings', back }) }, { label: T.common.help, on: true }]} /></>;
    }
    return <>{ready}{toasts}<Settings settings={settings} book={bk} backLabel={backLabel} onSettings={(s) => { setSettings(s); api.books().then(setBooks); }} onBack={() => setScreen(back)} onDiary={toDiary} onHelp={() => setScreen({ s: 'help', back })}
      onDeleted={(s) => { setSettings(s); initLabels(s.labels); setBooks([]); setScreen({ s: 'library' }); }} /></>;
  }
  if (screen.s === 'reader' && current) {
    if (current.textOnly) asText.current = current.id;
    // another clock, another reader: every time the page holds is on the old one
    const turned = !current.textOnly && asText.current === current.id;
    return (
      <>
        <Reader key={`${current.id}${current.textOnly ? ' text' : ''}`} turned={turned} book={current} now={now} ahead={all.find((b) => b.id === now.book)}
          autoplay={autoplay && !turned} at={turned ? undefined : screen.at} resume={resume?.book === current.id ? resume : undefined} booksDir={settings.booksDir} mates={matesOf(books, current)} books={books} onOpen={(id, at) => open(id, false, at)} onLibrary={() => setScreen({ s: 'library' })} onDiary={toDiary} onSettings={(playing) => { setAutoplay(playing); setScreen({ s: 'settings', back: { s: 'reader', id: current.id } }); }} onFirstOpen={onFirstOpen} />
        {ready}
        {toasts}
        {first && <div className="overlay"><FirstOpen book={current} onDone={() => setFirst(false)} /></div>}
      </>
    );
  }
  return (
    <>
      <Library books={books} diary={screen.s === 'diary'} onLibrary={() => setScreen({ s: 'library' })} onDiary={toDiary} lost={lost ? lookForFolder : undefined} coming={coming} now={now} booksDir={settings.booksDir} onOpen={open} onAdd={(link) => setAdding({ link })} onReadAloud={setAloud} onAddAudio={(into) => setAdding({ into })} onDrop={dropped} onSettings={() => setScreen({ s: 'settings', back: { s: 'library' } })} onHelp={() => setScreen({ s: 'help', back: { s: 'library' } })} />
      {ready}
      {toasts}
      {aloud && <div className="overlay"><ReadAloud b={aloud} onClose={() => setAloud(null)} /></div>}
      {adding && <div className="overlay"><AddBook startDefault={settings.startDefault} link={adding.link} into={adding.into} files={adding.files} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); api.books().then(setBooks); }} /></div>}
    </>
  );
}
