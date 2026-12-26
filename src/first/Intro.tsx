import { useEffect, useRef, useState } from 'react';
import { pickLine } from '../add/domain/shows';
import { useSource } from '../add/Source';
import { api, type Settings } from '../shared/api';
import { plain } from '../shared/errors';
import { setupDone, useSetup } from '../shared/setup';
import { Icon, TitleBar, Top } from '../shared/ui';
import { BookText } from './components/BookText';
import { FirstBook, NoCard } from './components/FirstBook';
import { SetupFoot } from './components/SetupFoot';
import { TryReading, type Tried } from './components/TryReading';
import { FREE } from './domain/sample';
import { T } from '../text';

/**
 * First start (approved mock: proto/mock-intro.src.html, 2026-12-23): three screens that teach by doing, while setup
 * downloads. Help replays it.
 */
export function Intro({ startDefault, onDone }: { startDefault: Settings['startDefault']; onDone: () => void }) {
  const [step, setStep] = useState(1);
  const [tried, setTried] = useState<Tried[]>([]);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState('');
  const { status } = useSetup();
  const src = useSource();
  const noCard = !!status && !status.gpu;
  // a book file on its own has no use for the third screen, which is about giving the audio its text
  const last = noCard || (step < 3 && src.reading) ? 2 : 3;
  const free = src.kind === 'link' ? FREE.find((f) => f.url === src.link.trim()) : undefined;
  const title = src.reading ? src.read?.title ?? '' : src.found ? free?.title ?? src.found.title : '';
  const can = !noCard || src.reading;

  // each screen starts on its title, so the keyboard and a screen reader start there too
  const main = useRef<HTMLElement>(null);
  useEffect(() => { main.current?.querySelector('h1')?.focus({ preventScroll: true }); main.current?.scrollTo(0, 0); }, [step]);

  const add = async () => {
    setAdding(true);
    const ok = await src.add({ language: 'auto', findSpeakers: true, waitAll: startDefault === 'all' }, free ? { title: free.title, author: free.author } : {});
    setAdding(false);
    // the reason and Try again are with the link or file
    if (ok) onDone(); else setStep(2);
  };
  // a show's episodes are ticked on the second screen; Next takes them first
  const picking = step === 2 && src.picking && src.picks.length > 0;
  const next = () => { if (picking) src.takePicks(); else if (step < last) setStep(step + 1); else if (title && can) add(); else onDone(); };
  const primary = step === 1 ? tried.length > 0 : step === last || !!title || picking;
  const arrow = <Icon n="arrow-right" c="icon-sm" />;

  return (
    <div className="app stark in-app" data-screen="listen">
      <TitleBar />
      <Top nav={T.intro.steps.slice(0, last).map((label, i) => ({ label, on: step === i + 1, onClick: () => setStep(i + 1) }))}>
        <button className="s-alt in-skip" onClick={onDone}>{T.intro.skip}</button>
      </Top>
      <main className="in-step thin-scroll" key={step} ref={main}>
        {step === 1 && <TryReading tried={tried} onTry={(t) => setTried((all) => (all.includes(t) ? all : [...all, t]))} />}
        {step === 2 && (noCard ? <NoCard s={src} err={err} onFolder={() => { api.openBooksFolder().then(() => setErr(''), (e) => setErr(plain(e).text)); }} /> : <FirstBook s={src} free={free} onAddAgain={add} />)}
        {step === 3 && <BookText s={src} title={title} ready={!!status && setupDone(status)} />}
      </main>
      <footer className="in-foot">
        <SetupFoot />
        <div className="in-go">
          {step > 1 && <button className="btn" onClick={() => setStep(step - 1)}><Icon n="arrow-left" c="icon-sm" /> {T.intro.back}</button>}
          <button className={`btn${primary ? ' btn-primary' : ''}${step < last ? ' icon-after' : ''}`} disabled={adding} onClick={next}>
            {step === last ? (title && can ? <><Icon n={src.reading ? 'book-open-text' : 'sparkles'} c="icon-sm" /> {src.reading ? T.library.add : T.add.go}</> : T.intro.openLibrary)
              : step === 2 ? <>{picking ? T.intro.use(pickLine(src.show!, src.picks).split(' · ')[0]) : title ? T.intro.addText : T.intro.notNow} {arrow}</>
                : <>{noCard ? T.add.next : T.library.first} {arrow}</>}
          </button>
        </div>
      </footer>
    </div>
  );
}
