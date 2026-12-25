import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Segmented } from '../shared/ui';
import { T } from '../text';

const tone = (c: string, more = {}) => ({ '--tone': `var(--color-${c})`, ...more }) as CSSProperties;

/** A reader line as the reader draws it; a word starting with * is the one being read. */
const Line = (p: { t: string; ind: number; text: string; heard?: boolean; cur?: boolean }) => (
  <div className={`ln${p.cur ? ' cur' : ''}`} style={tone('info', { '--ind': p.ind })}>
    <span className="gut">{p.t}</span>
    <p className="txt">{p.text.split(' ').map((w, i) => <span key={i}><span className={`w${p.heard ? ' cs' : ''}${w[0] === '*' ? ' cw lit' : ''}`}>{w.replace('*', '')}</span> </span>)}</p>
  </div>
);
const Item = (p: { icon: string; label: string; on?: boolean }) => <div className={`menu-item${p.on ? ' active' : ''}`}><Icon n={p.icon} c="icon-sm" /><span className="menu-label">{p.label}</span></div>;

function Compare() {
  const [is, set] = useState<'heard' | 'book'>('heard');
  const book = is === 'book';
  return (
    <div className={`hp-cmp${book ? ' is-book' : ''}`}>
      <Segmented label={T.help.wordsName} value={is} options={[['heard', T.help.heard], ['book', T.help.withText]]} onChange={set} />
      <p>“Is not that <mark>{book ? 'rather a' : 'a rather'}</mark> large thing to expect us to begin upon?” said <mark>{book ? 'Filby' : 'Philby'}</mark>, an argumentative person with red hair.</p>
    </div>
  );
}

// each picture is made of the app's own parts, so a change of look changes it too; only Compare can be used
const HOW = (): { title: string; picture: ReactNode; live?: boolean; say: ReactNode }[] => [
  {
    title: T.help.how.add[0],
    picture: <>
      <div className="s-find"><Icon n="link" c="icon-sm" /><span style={{ flex: 1 }}>https://youtu.be/…</span><span className="hp-kbd">Enter</span></div>
      <div className="found"><span className="cover" style={tone('violet')}>TM</span><span className="fd-main"><span className="list-title">The Time Machine</span><span className="list-sub">H. G. Wells · 3:39:46 · {T.help.how.found}</span></span></div>
    </>,
    say: <><b>{T.help.how.add[1]}</b>{T.help.how.add[2]}</>,
  },
  {
    title: T.help.how.read[0],
    picture: <div className="lines" data-screen="listen">
      <Line t="0:07" ind={0} heard text="His gray eyes shone and twinkled," />
      <Line t="0:09" ind={1} heard cur text="and his usually pale face was *flushed." />
      <Line t="0:13" ind={0} text="The fire burned brightly," />
      <Line t="0:15" ind={1} text="and the soft radiance of the lights" />
    </div>,
    say: <><b>{T.help.how.read[1]}</b>{T.help.how.read[2]}</>,
  },
  {
    title: T.help.how.fix[0],
    picture: <Compare />,
    live: true,
    say: <><b>{T.help.how.fix[1]}</b>{T.help.how.fix[2]}</>,
  },
  {
    title: T.help.how.sync[0],
    picture: <div className="hp-side"><div className="menu"><Item icon="play" label={T.read.playLine} /><Item icon="bookmark" label={T.read.markLine} /><Item icon="copy" label={T.read.copyLine} /><Item icon="clock" label={T.read.fixSync} on /></div></div>,
    say: <><b>{T.help.how.sync[1]}</b>{T.help.how.sync[2]}</>,
  },
  {
    title: T.help.how.voices[0],
    picture: <div className="hp-voice">
      <span className="hp-note">{T.help.how.name}</span>
      <span className="input" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span className="vdot" style={tone('info')}></span>Mark Nelson</span>
      <div className="ve-alike"><span><Icon n="user" c="icon-sm" /> {T.voice.sounds} <b>{T.book.voice(2)}</b> <span className="muted tnum">{T.voice.alike(94)}</span></span><span className="ve-acts"><span className="btn btn-sm">{T.voice.same}</span><span className="btn btn-ghost btn-sm">{T.voice.different}</span></span></div>
    </div>,
    say: <><b>{T.help.how.voices[1]}</b>{T.help.how.voices[2]}</>,
  },
];

/** Help › How to: tabs down the side; the arrows, Home and End move between them. */
export function HowTo() {
  const [on, setOn] = useState(0);
  const tabs = useRef<HTMLDivElement>(null);
  const key = (e: KeyboardEvent) => {
    const n = HOW().length, to = ({ ArrowDown: (on + 1) % n, ArrowUp: (on + n - 1) % n, Home: 0, End: n - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setOn(to);
    (tabs.current?.children[to] as HTMLElement).focus();
  };
  const how = HOW(), h = how[on];
  return (
    <div className="hp-how">
      <div className="hp-tabs" ref={tabs} role="tablist" aria-label={T.help.howTo} aria-orientation="vertical" onKeyDown={key}>
        {how.map((x, i) => <button key={i} id={`how-${i}`} className="hp-tab" role="tab" aria-controls="how-panel" aria-selected={i === on} tabIndex={i === on ? 0 : -1} onClick={() => setOn(i)}>{x.title}</button>)}
      </div>
      <div className="hp-panel" id="how-panel" role="tabpanel" aria-labelledby={`how-${on}`} tabIndex={0}>
        {/* a drawing to a screen reader, which gets the same from the sentences under it */}
        <div className="hp-pic" key={on} aria-hidden={h.live ? undefined : true}>{h.picture}</div>
        <p className="hp-say">{h.say}</p>
      </div>
    </div>
  );
}
