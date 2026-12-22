import { useCallback, useEffect, useState } from 'react';
import { api, on, type Book, type Now, type Settings as S } from './shared/api';
import { initLook } from './shared/look';
import { Library } from './library/Library';
import { AddBook } from './add/AddBook';
import { Reader } from './reader/Reader';
import { FirstOpen } from './first/FirstOpen';
import { Settings } from './settings/Settings';

type Screen = { s: 'library' } | { s: 'reader'; id: string } | { s: 'settings'; back: Screen };

export function App() {
  const [settings, setSettings] = useState<S | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [now, setNow] = useState<Now>({ book: '', phase: 'idle', note: '' });
  const [screen, setScreen] = useState<Screen>({ s: 'library' });
  const [adding, setAdding] = useState<{ link?: string } | null>(null);
  const [autoplay, setAutoplay] = useState(false);
  const [first, setFirst] = useState(false);

  useEffect(() => {
    api.settings().then((s) => {
      setSettings(s);
      initLook(s.look, (look) => api.settings().then((cur) => api.saveSettings({ ...cur, look })));
    });
    api.books().then(setBooks);
    api.now().then(setNow);
    const un = [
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

  const open = (id: string, play = false) => {
    setAutoplay(play);
    api.updateBook(id, { opened: true });
    setScreen({ s: 'reader', id });
  };
  const onFirstOpen = useCallback(() => setFirst(true), []);

  if (!settings) return null;
  const current = screen.s === 'reader' ? books.find((b) => b.id === screen.id) : undefined;
  const lastOpened = [...books].sort((a, b) => b.openedAt - a.openedAt)[0];

  if (screen.s === 'settings') {
    const back = screen.back;
    const bk = back.s === 'reader' ? books.find((b) => b.id === back.id) : lastOpened?.openedAt ? lastOpened : undefined;
    return <Settings settings={settings} book={bk} backLabel={back.s === 'reader' && bk ? bk.title : 'Library'} onSettings={(s) => { setSettings(s); api.books().then(setBooks); }} onBack={() => setScreen(back)} />;
  }
  if (screen.s === 'reader' && current) {
    return (
      <>
        <Reader key={current.id} book={current} now={now} ahead={books.find((b) => b.id === now.book)}
          autoplay={autoplay} booksDir={settings.booksDir} onLibrary={() => setScreen({ s: 'library' })} onSettings={() => setScreen({ s: 'settings', back: screen })} onFirstOpen={onFirstOpen} />
        {first && <div className="overlay"><FirstOpen book={current} onDone={() => setFirst(false)} /></div>}
      </>
    );
  }
  return (
    <>
      <Library books={books} now={now} booksDir={settings.booksDir} onOpen={open} onAdd={(link) => setAdding({ link })} onSettings={() => setScreen({ s: 'settings', back: { s: 'library' } })} />
      {adding && <div className="overlay"><AddBook startDefault={settings.startDefault} link={adding.link} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); api.books().then(setBooks); }} /></div>}
    </>
  );
}
