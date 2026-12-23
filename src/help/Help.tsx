import { useEffect, useRef } from 'react';
import { Icon, Row, TitleBar, Top, type NavItem } from '../shared/ui';
import { About } from './About';
import { Feedback } from './Feedback';
import { HowTo } from './HowTo';
import { openShortcuts } from './Shortcuts';
import { WhatsNew } from './WhatsNew';

/** Help (approved mock: proto/mock-help.src.html): how to, more help, Tell us, what's new and about. `jump` (a new object each time) scrolls to a section. */
export function Help(p: { nav: NavItem[]; jump?: { at?: 'news' }; onIntro: () => void }) {
  const news = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (p.jump?.at !== 'news') return;
    news.current?.scrollIntoView();
    // the next Tab goes on from there, not from the top
    news.current?.focus({ preventScroll: true });
  }, [p.jump]);
  return (
    <div className="app lib-app set-app stark s-set-app">
      <TitleBar />
      <Top nav={p.nav} />
      <main className="lib thin-scroll"><div className="set-col">
        <h1 className="hp-sr">Help</h1>
        <h2 className="sec-h">How to</h2>
        <HowTo />
        <h2 className="sec-h">More help</h2>
        <div className="list">
          <Row title="Keyboard shortcuts" sub="Every key, from any screen: press ? or Ctrl /"><button className="btn btn-sm" onClick={openShortcuts}><Icon n="list" c="icon-sm" /> Show</button></Row>
          <Row title="First-run intro" sub="Three short screens: read along, add a book, add its text"><button className="btn btn-sm" onClick={p.onIntro}><Icon n="play" c="icon-sm" /> Replay</button></Row>
        </div>
        <h2 className="sec-h">Tell us</h2>
        <Feedback />
        <h2 className="sec-h hp-at" ref={news} tabIndex={-1}>What’s new</h2>
        <WhatsNew />
        <h2 className="sec-h">About</h2>
        <About />
      </div></main>
    </div>
  );
}
