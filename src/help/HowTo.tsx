import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Segmented } from '../shared/ui';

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
      <Segmented label="Words" value={is} options={[['heard', 'As heard'], ['book', 'With the book’s text']]} onChange={set} />
      <p>“Is not that <mark>{book ? 'rather a' : 'a rather'}</mark> large thing to expect us to begin upon?” said <mark>{book ? 'Filby' : 'Philby'}</mark>, an argumentative person with red hair.</p>
    </div>
  );
}

// each picture is made of the app's own parts, so a change of look changes it too; only Compare can be used
const HOW: { title: string; picture: ReactNode; live?: boolean; say: ReactNode }[] = [
  {
    title: 'Add a book',
    picture: <>
      <div className="s-find"><Icon n="link" c="icon-sm" /><span style={{ flex: 1 }}>https://youtu.be/…</span><span className="hp-kbd">Enter</span></div>
      <div className="found"><span className="cover" style={tone('violet')}>TM</span><span className="fd-main"><span className="list-title">The Time Machine</span><span className="list-sub">H. G. Wells · 3:39:46 · 12 chapters found</span></span></div>
    </>,
    say: <><b>Paste a link in the library’s search box and press Enter.</b> For a podcast, press Add book and type its name; for an audio file, drop it there. You can start listening after about a minute, while the rest is transcribed.</>,
  },
  {
    title: 'Read while you listen',
    picture: <div className="lines" data-screen="listen">
      <Line t="0:07" ind={0} heard text="His gray eyes shone and twinkled," />
      <Line t="0:09" ind={1} heard cur text="and his usually pale face was *flushed." />
      <Line t="0:13" ind={0} text="The fire burned brightly," />
      <Line t="0:15" ind={1} text="and the soft radiance of the lights" />
    </div>,
    say: <><b>Click any word to play from it.</b> Space plays and pauses. Switch to Read at the top to go on without the voice; Fonema keeps your place in both.</>,
  },
  {
    title: 'Fix wrong words and names',
    picture: <Compare />,
    live: true,
    say: <><b>Misheard names are normal, not a bug:</b> Fonema writes what it hears. Right-click the book and pick Add book text (EPUB, PDF or TXT), and the words become exactly the book’s.</>,
  },
  {
    title: 'Fix a glow that runs early or late',
    picture: <div className="hp-side"><div className="menu"><Item icon="play" label="Play from this line" /><Item icon="bookmark" label="Bookmark this line" /><Item icon="copy" label="Copy this line" /><Item icon="clock" label="Fix sync here…" on /></div></div>,
    say: <><b>Off in one spot: right-click the line and pick Fix sync here.</b> Off everywhere: move Glow timing in Settings › Glow. Bluetooth headphones need about +150 to +250 ms.</>,
  },
  {
    title: 'Name the voices',
    picture: <div className="hp-voice">
      <span className="hp-note">Name</span>
      <span className="input" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span className="vdot" style={tone('info')}></span>Mark Nelson</span>
      <div className="ve-alike"><span><Icon n="user" c="icon-sm" /> Sounds like <b>Voice 2</b> <span className="muted tnum">94% alike</span></span><span className="ve-acts"><span className="btn btn-sm">Same reader</span><span className="btn btn-ghost btn-sm">Different</span></span></div>
    </div>,
    say: <><b>Click a voice’s name beside the text to rename or recolor it.</b> If one reader was split in two, answer Same reader and every line joins; you can split them again later.</>,
  },
];

/** Help › How to: tabs down the side; the arrows, Home and End move between them. */
export function HowTo() {
  const [on, setOn] = useState(0);
  const tabs = useRef<HTMLDivElement>(null);
  const key = (e: KeyboardEvent) => {
    const n = HOW.length, to = ({ ArrowDown: (on + 1) % n, ArrowUp: (on + n - 1) % n, Home: 0, End: n - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setOn(to);
    (tabs.current?.children[to] as HTMLElement).focus();
  };
  const h = HOW[on];
  return (
    <div className="hp-how">
      <div className="hp-tabs" ref={tabs} role="tablist" aria-label="How to" aria-orientation="vertical" onKeyDown={key}>
        {HOW.map((x, i) => <button key={i} id={`how-${i}`} className="hp-tab" role="tab" aria-controls="how-panel" aria-selected={i === on} tabIndex={i === on ? 0 : -1} onClick={() => setOn(i)}>{x.title}</button>)}
      </div>
      <div className="hp-panel" id="how-panel" role="tabpanel" aria-labelledby={`how-${on}`} tabIndex={0}>
        {/* a drawing to a screen reader, which gets the same from the sentences under it */}
        <div className="hp-pic" key={on} aria-hidden={h.live ? undefined : true}>{h.picture}</div>
        <p className="hp-say">{h.say}</p>
      </div>
    </div>
  );
}
