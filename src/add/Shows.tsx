import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { api, type Episode, type ShowHit } from '../shared/api';
import { initials, span } from '../shared/format';
import { Lit } from '../shared/Lit';
import { Icon } from '../shared/ui';
import { bookName, epDate, findEpisodes, isBook, partWord, pickedLine, showLine, sources, wholeLine } from './domain/shows';
import type { Source } from './Source';

const seen = new Map<string, string>();

/** A show's picture, or its initials until it comes (and when it never does). */
function Pic({ url, title }: { url: string; title: string }) {
  const [src, setSrc] = useState(seen.get(url) ?? '');
  useEffect(() => {
    setSrc(seen.get(url) ?? '');
    if (!url || seen.has(url)) return;
    let gone = false;
    api.showPicture(url).then((d) => { seen.set(url, d); if (!gone) setSrc(d); }, () => {});
    return () => { gone = true; };
  }, [url]);
  if (src) return <span className="cover pic"><img src={src} alt="" width={40} height={40} /></span>;
  return <span className="cover" aria-hidden="true" style={{ '--tone': 'var(--color-violet)' } as React.CSSProperties}>{initials(title)}</span>;
}

/** Podcasts by name (approved mock: proto/mock-podcast.src.html): the question, then the shows Apple's list knows. */
export function ShowSearch({ s }: { s: Source }) {
  const list = useRef<HTMLUListElement>(null);
  const { hits } = s;
  const there = !!hits && !s.busy;
  // the button that asked, or the show just left, is gone by now
  useEffect(() => { if (there) list.current?.querySelector('button')?.focus({ preventScroll: true }); }, [there]);
  if (s.busy) return null;
  if (!hits) return s.err ? null : (
    <div className="eps">
      <button className="btn eps-ask" onClick={s.findShows}><Icon n="search" c="icon-sm" /> <span>Find podcasts named “{s.name}”</span></button>
      <p className="eps-say">Fonema sends the name to Apple’s free podcast list. Enter works too.</p>
    </div>
  );
  return (
    <div className="eps">
      {hits.length ? (
        <ul className="eps-list" ref={list} aria-label={`Podcasts named “${s.name}”`}>
          {hits.map((h) => <li key={h.url}><ShowRow h={h} onPick={() => s.openShow(h)} /></li>)}
        </ul>
      ) : <p className="eps-none" role="status">No podcast named “{s.name}”. Check the name, or paste the show’s link.</p>}
    </div>
  );
}

const ShowRow = ({ h, onPick }: { h: ShowHit; onPick: () => void }) => (
  <button className="show" onClick={onPick}>
    <Pic url={h.art} title={h.title} />
    <span className="fd-main"><span className="list-title">{h.title}</span><span className="list-sub">{[h.author, h.count ? `${h.count.toLocaleString('en')} ${h.count === 1 ? 'episode' : 'episodes'} on Apple Podcasts` : ''].filter(Boolean).join(' · ')}</span></span>
    <Icon n="chevron-right" c="icon-sm" />
  </button>
);

/** A show's episodes to tick, or what was ticked, folded into one row; a book in parts starts folded, as one book. */
export function Episodes({ s }: { s: Source }) {
  const show = s.show!;
  const [have, setHave] = useState<Set<string>>(new Set());
  const box = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const folded = !!s.found;
  useEffect(() => { api.books().then((b) => setHave(sources(b)), () => {}); }, []);
  // the list and the folded row take each other's place, and the focus goes along
  useEffect(() => {
    (folded ? change : box).current?.focus({ preventScroll: true });
    // the intro scrolls as a page: bring the whole list in, not just its find box
    box.current?.closest('.eps')?.scrollIntoView({ block: 'nearest' });
  }, [folded, show]);
  // a show can have thousands of episodes: typing stays quick while the list follows
  const find = useDeferredValue(s.find);
  const listed = useMemo(() => findEpisodes(show, find), [show, find]);
  const ticked = useMemo(() => new Set(s.picks), [s.picks]);
  const tick = useRef(s.tick);
  tick.current = s.tick;

  if (s.found) return (
    <div className="found pick">
      <Pic url={s.picks.length === 1 ? s.picks[0].art : show.art} title={bookName(show).title} />
      <span className="fd-main"><span className="list-title" title={s.found.title}>{s.found.title}</span><span className="list-sub">{s.whole ? wholeLine(show) : pickedLine(show, s.picks)}</span>
        {s.whole && have.has(show.url) && <span className="ep-in"><Icon n="check" /> In your library</span>}</span>
      {(!s.whole || show.episodes.length > 1) && <button className="btn btn-sm" ref={change} onClick={s.unfold}><Icon n="list" c="icon-sm" /> {s.whole ? 'Pick' : 'Change'} {partWord(show, 2)}</button>}
    </div>
  );
  const { title } = bookName(show);
  const what = `Find ${partWord(show, 1) === 'part' ? 'a part' : 'an episode'}`;
  return (
    <>
      <div className={`found${s.hits || isBook(show) ? ' pick' : ''}`}>
        <Pic url={show.art} title={title} />
        <span className="fd-main"><span className="list-title" title={title}>{title}</span><span className="list-sub">{showLine(show)}</span></span>
        {(s.hits || isBook(show)) && <span className="fd-acts">
          {s.hits && <button className="btn btn-sm" onClick={s.closeShow}><Icon n="arrow-left" c="icon-sm" /> Other podcasts</button>}
          {isBook(show) && <button className="btn btn-sm" onClick={() => s.takeWhole(show)}><Icon n="arrow-left" c="icon-sm" /> Whole book</button>}
        </span>}
      </div>
      <div className="eps">
        <label className="eps-find"><Icon n="search" c="icon-sm" /><input ref={box} placeholder={what} aria-label={what} autoComplete="off" spellCheck={false} value={s.find} onChange={(e) => s.setFind(e.target.value)} />
          <span className="eps-n" role="status">{find.trim() && `${listed.length.toLocaleString('en')} of ${show.episodes.length.toLocaleString('en')}`}</span></label>
        {listed.length ? (
          <ul className="eps-list scrolls thin-scroll" aria-label={partWord(show, 2)}>
            {listed.map((e) => <Row key={show.episodes.indexOf(e)} e={e} on={ticked.has(e)} have={have.has(e.url)} find={find} tick={tick} />)}
          </ul>
        ) : <p className="eps-none">No {partWord(show, 1)} of {title} has “{find.trim()}” in its title.</p>}
      </div>
    </>
  );
}

const Row = memo(({ e, on, have, find, tick }: { e: Episode; on: boolean; have: boolean; find: string; tick: React.RefObject<Source['tick']> }) => (
  <li>
    <label className="ep check">
      <input type="checkbox" checked={on} disabled={have} onChange={() => tick.current?.(e)} />
      <span><span className="ep-t"><Lit s={e.title} find={find} /></span>{have && <span className="ep-in"><Icon n="check" /> In your library</span>}</span>
      <span className="d">{epDate(e.date)}</span><span className="d">{e.duration ? span(e.duration) : ''}</span>
    </label>
  </li>
));
