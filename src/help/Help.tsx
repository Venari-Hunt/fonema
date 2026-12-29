import { useEffect, useRef } from 'react';
import { Icon, Row, TitleBar, Top, type NavItem } from '../shared/ui';
import { About } from './About';
import { HowTo } from './HowTo';
import { openShortcuts } from './Shortcuts';
import { WhatsNew } from './WhatsNew';
import { api } from '../shared/api';
import { reportProblem } from '../shared/bug';
import { isPhone } from '../shared/phone';
import { T } from '../text';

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
        <h1 className="hp-sr">{T.common.help}</h1>
        {/* adding, shortcuts and news are the PC's */}
        {!isPhone && <>
        <h2 className="sec-h">{T.help.howTo}</h2>
        <HowTo />
        <h2 className="sec-h">{T.help.more}</h2>
        <div className="list">
          <Row title={T.help.keys[0]} sub={T.help.keys[1]}><button className="btn btn-sm" onClick={openShortcuts}><Icon n="list" c="icon-sm" /> {T.help.show}</button></Row>
          <Row title={T.help.intro[0]} sub={T.help.intro[1]}><button className="btn btn-sm" onClick={p.onIntro}><Icon n="play" c="icon-sm" /> {T.help.replay}</button></Row>
        </div>
        </>}
        <h2 className="sec-h">{T.help.tell}</h2>
        <div className="list">
          <Row title={T.help.question} sub={T.help.hint}><button className="btn btn-sm" onClick={() => reportProblem()}><Icon n="bug" c="icon-sm" /> {T.bug.name}</button></Row>
          {!isPhone && <Row title={T.help.logs[0]} sub={T.help.logs[1]}><button className="btn btn-sm" onClick={() => { api.openLogsFolder().catch(() => {}); }}><Icon n="folder" c="icon-sm" /> {T.help.openLogs}</button></Row>}
        </div>
        {!isPhone && <>
        <h2 className="sec-h hp-at" ref={news} tabIndex={-1}>{T.help.news}</h2>
        <WhatsNew />
        </>}
        <h2 className="sec-h">{T.help.about}</h2>
        <About />
      </div></main>
    </div>
  );
}
