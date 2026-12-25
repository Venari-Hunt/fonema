import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { api, type Book, type RawWord } from '../../shared/api';
import { plain } from '../../shared/errors';
import { useReturnFocus } from '../../shared/focus';
import { Menu, pickBookText } from '../../shared/Menu';
import { isPhone } from '../../shared/phone';
import { Arc, Icon } from '../../shared/ui';
import { T } from '../../text';
import { besideOf, sentenceOf } from '../domain/editions';
import { dictOf } from '../domain/meaning';
import { useEdition } from '../useEdition';

type Props = {
  book: Book; raw: RawWord[]; paras?: number[];
  /** the words of the part on the page, [from, to) */
  part: [number, number];
  page: RefObject<HTMLElement | null>;
  /** tells the word reached: the one being heard, or the first of Read mode's place; -1 = none yet */
  follow: (tell: (word: number) => void) => () => void;
  /** how far down the view the place is: the middle while listening, higher up in Read mode */
  at: number;
  /** goes to a word of the book */
  onGo: (word: number) => void;
  onClose: () => void;
};

/** Another edition of the book, a translation or the original, beside its text (docs/editions.md). */
export function EditionPanel({ book, raw, paras, part, page, follow, at, onGo, onClose }: Props) {
  const ref = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null);
  const { ed, laid, err, reload } = useEdition(book, raw, paras, true);
  const [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  useReturnFocus();
  // opened by a key: the keys go on in the panel
  useEffect(() => { if (document.activeElement?.matches('button:focus-visible')) (ref.current?.querySelector<HTMLElement>('.btn-primary') ?? ref.current?.querySelector<HTMLElement>('.btn'))?.focus(); }, []);

  const pick = async () => {
    const f = await pickBookText();
    if (!f) return;
    setBusy(true); setBad('');
    try { await api.setEdition(book.id, f); reload(); } catch (e) { setBad(plain(e).text); } finally { setBusy(false); }
  };
  const drop = () => { api.dropEdition(book.id).catch((e) => setBad(plain(e).text)); };

  const [b0, b1] = useMemo(() => (laid ? besideOf(laid.pairs, laid.pairA, laid.sa, laid.sb, ...part) : [0, 0]), [laid, part[0], part[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  const lang = useMemo(() => (ed ? dictOf('auto', ed.words.map((w) => ({ w }))) : null), [ed]);
  const shown = useMemo(() => {
    if (!laid || !ed) return null;
    const out: { from: number; to: number }[] = [];
    for (let k = b0; k < b1; k++) if (laid.sb[k].para || !out.length) out.push({ from: k, to: k + 1 }); else out[out.length - 1].to = k + 1;
    return out.map((p) => (
      <p key={p.from}>
        {laid.sb.slice(p.from, p.to).map((s, i) => {
          const k = p.from + i, lone = !laid.pairs[laid.pairB[k]][1];
          return <span key={k} data-b={k} className={lone ? 'ed-s lone' : 'ed-s'} title={lone ? T.editions.lone : undefined}>{ed.words.slice(s.from, s.to).join(' ')} </span>;
        })}
      </p>
    ));
  }, [laid, ed, b0, b1]);

  // the passage beside the place goes with it. By hand: a word is reached several times a second
  const now = useRef(-1), hover = useRef(false), where = useRef(at);
  where.current = at;
  useLayoutEffect(() => {
    const box = body.current;
    if (!laid || !box || !shown) return;
    now.current = -1;
    let last = -1;
    const tell = (word: number) => {
      if (word < 0 || word >= laid.sa[laid.sa.length - 1].to) return;
      last = word;
      const k = laid.pairA[sentenceOf(laid.sa, word)];
      if (k === now.current) return;
      const first = now.current < 0, [, , b, bn] = laid.pairs[k];
      now.current = k;
      box.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
      const els = Array.from({ length: bn }, (_, i) => box.querySelector<HTMLElement>(`[data-b="${b + i}"]`)).filter((x) => x !== null);
      els.forEach((x) => x.classList.add('on'));
      // never from under the pointer: the reader is looking for something there
      if (!els.length || (hover.current && !first)) return;
      const y = els[0].getBoundingClientRect(), z = els[els.length - 1].getBoundingClientRect(), h = box.clientHeight, beside = page.current?.getBoundingClientRect() ?? box.getBoundingClientRect();
      box.scrollTo({ top: box.scrollTop + (y.top + Math.min(z.bottom, y.top + h * 0.5)) / 2 - beside.top - beside.height * where.current, behavior: first || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    };
    const off = follow(tell);
    const enter = () => { hover.current = true; }, leave = () => { hover.current = false; const w = last; if (w >= 0) { now.current = -2; tell(w); } };
    box.addEventListener('pointerenter', enter);
    box.addEventListener('pointerleave', leave);
    // another window or text size moves every passage: the same one goes back to its place
    let t = 0, high = box.scrollHeight;
    const ro = new ResizeObserver(() => { if (box.scrollHeight === high) return; high = box.scrollHeight; clearTimeout(t); t = window.setTimeout(() => { if (last >= 0) { now.current = -1; tell(last); } }, 60); });
    ro.observe(box); ro.observe(box.firstElementChild!);
    return () => { off(); clearTimeout(t); ro.disconnect(); box.removeEventListener('pointerenter', enter); box.removeEventListener('pointerleave', leave); };
  }, [laid, shown, follow, page]);

  // the pointer on a passage, in either text, shows the other one
  useEffect(() => {
    const box = body.current, p = page.current;
    if (!laid || !box || !p) return;
    let was = -1, lit: Element[] = [];
    const show = (k: number) => {
      if (k === was) return;
      was = k;
      lit.forEach((x) => x.classList.remove('peer'));
      lit = [];
      if (k < 0 || !laid.pairs[k][1] || !laid.pairs[k][3]) return;
      const [a, an, b, bn] = laid.pairs[k];
      for (let i = laid.sa[a].from; i < laid.sa[a + an - 1].to; i++) lit.push(...p.querySelectorAll(`.lines .w[data-i="${i}"]`));
      for (let i = b; i < b + bn; i++) lit.push(...box.querySelectorAll(`[data-b="${i}"]`));
      lit.forEach((x) => x.classList.add('peer'));
    };
    const inBox = (e: Event) => { const s = (e.target as Element).closest<HTMLElement>('[data-b]'); show(s ? laid.pairB[+s.dataset.b!] : -1); };
    const inPage = (e: Event) => { const w = (e.target as Element).closest<HTMLElement>('.w[data-i]'), i = w ? +w.dataset.i! : -1; show(i >= 0 && i < laid.sa[laid.sa.length - 1].to ? laid.pairA[sentenceOf(laid.sa, i)] : -1); };
    const out = () => show(-1);
    box.addEventListener('mouseover', inBox); p.addEventListener('mouseover', inPage);
    box.addEventListener('mouseleave', out); p.addEventListener('mouseleave', out);
    return () => { out(); box.removeEventListener('mouseover', inBox); p.removeEventListener('mouseover', inPage); box.removeEventListener('mouseleave', out); p.removeEventListener('mouseleave', out); };
  }, [laid, shown, page]);

  const click = (e: React.MouseEvent) => {
    const s = (e.target as Element).closest<HTMLElement>('[data-b]');
    if (!s || !laid || !getSelection()?.isCollapsed) return;
    // nothing in the book for it: the last passage before it that has something
    let k = laid.pairB[+s.dataset.b!];
    while (k > 0 && !laid.pairs[k][1]) k--;
    const a = laid.pairs[k];
    if (a[1]) onGo(laid.sa[a[0]].from);
  };

  const has = !!book.edition;
  return (
    <aside className="ed-panel" aria-label={T.editions.h} ref={ref}>
      <div className="mk-head">
        <h2 title={has ? [ed?.title ?? book.edition, ed?.author].filter(Boolean).join(' · ') : undefined}>{has ? ed?.title ?? book.edition : T.editions.h}</h2>
        {has && !isPhone && <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.editions.more} title={T.editions.more} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}><Icon n="ellipsis" /></button>}
        <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} title={T.common.close} onClick={onClose}><Icon n="x" /></button>
      </div>
      {(bad || err) && <p className="ed-say bad" role="alert"><Icon n="circle-alert" c="icon-sm" /> {bad || err}</p>}
      {laid && !laid.alike && <p className="ed-say" role="status"><Icon n="triangle-alert" c="icon-sm" /> {T.editions.unlike}</p>}
      {!has || busy ? (
        <div className="mk-empty">
          <b>{busy ? T.editions.reading : T.editions.none}</b>
          {busy ? <Arc /> : <><p>{T.editions.noneSub}</p><button className="btn btn-sm btn-primary" onClick={pick}><Icon n="upload" c="icon-sm" /> {T.editions.pick}</button></>}
        </div>
      ) : !laid ? (
        !err && <div className="mk-empty" role="status"><b>{raw.length ? T.editions.pairing : T.editions.wait}</b><p>{raw.length ? T.editions.pairingSub : T.editions.waitSub}</p>{raw.length > 0 && <Arc />}</div>
      ) : <div ref={body} className="ed-body thin-scroll" lang={lang ?? undefined} tabIndex={0} role="region" aria-label={T.editions.text} onClick={click}><div>{shown}{b0 === b1 && <p className="lone">{T.editions.empty}</p>}</div></div>}
      {menu && <Menu x={menu.x} y={menu.y} alignRight onClose={closeMenu} label={T.editions.more} items={[{ icon: 'upload', label: T.editions.change, onClick: pick }, { icon: 'trash-2', label: T.editions.drop, danger: true, onClick: drop }]} />}
    </aside>
  );
}
