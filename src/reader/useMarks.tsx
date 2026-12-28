import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { api, type Book, type Mark, type RawWord } from '../shared/api';
import { addLabel, getLabels, labelVars, nameOf, removeLabel, setLast, toneOf, useLabels, type Label } from '../shared/labels';
import { setLook, type Look } from '../shared/look';
import type { MenuItem } from '../shared/Menu';
import { short } from '../shared/format';
import { hold, useHeld } from '../shared/linking';
import { isPhone } from '../shared/phone';
import type { Engine } from './engine';
import { strokesOf } from './domain/ink';
import { drawInk, type Ink } from './inkDom';
import { InkPen, type InkChange } from './components/InkPen';
import { keyOf, linkedTo, linkIndex, unlinked, type End } from './domain/links';
import { bookmark, drawMarks, highlight, place, sentenceAt, type LineMarks } from './domain/marks';
import type { Shaped } from './domain/shape';
import { MarkBar, type Box } from './components/MarkBar';
import { MarkToast, type MarkNews } from './components/MarkToast';
import { placeNotes, selectedWords } from './marksDom';
import { T } from '../text';

type Open = { id: string; note: boolean; at?: Box } | { from: number; to: number; at: Box };
type P = {
  book: Book; raw: RawWord[];
  /** a time in this book, as people name the place */
  say: (t: number) => string;
  shaped: Shaped; lineFrom: number; lineTo: number; mode: 'listen' | 'read'; look: Look;
  page: RefObject<HTMLElement | null>; eng: RefObject<Engine | null>;
  /** plays from a time (the bar's Play) */
  play: (t: number) => void;
  /** the whole library: links go across books */
  books: Book[];
  /** goes to a linked passage, in this book or another */
  openEnd: (to: End) => void;
  /** looks the words [from, to) up; null = these can't be */
  meaning: (from: number, to: number) => { text: string; open: () => void } | null;
};

const OWN = '.mk-bar, .mk-pen, .mk-fold, .mk-note, .ink, .toast, .s-key, .menu, input, textarea';
/** Whether the saved mark is the one drawn here; its other fields come from these. */
const same = (a: Mark | undefined, b: Mark | null) => (!a || !b ? !a && !b : a.label === b.label && a.note === b.note && JSON.stringify(a.ink) === JSON.stringify(b.ink));
const labelOf = (id: string) => getLabels().list.find((l) => l.id === id);

/** Marks in the reader: drawn on the page, made from selected words, the H key or the MARK key, changed in a bar. */
export function useMarks({ book, say: whereAt, raw, shaped, lineFrom, lineTo, mode, look, page, eng, play, books, openEnd, meaning }: P) {
  const { words, lines } = shaped;
  const labels = useLabels();
  // by content: every saved place sends a new book object, and new marks would draw the part again
  const key = JSON.stringify(book.marks);
  const saved = useMemo(() => JSON.parse(key) as Mark[], [key]);
  // drawings as last drawn: a line shows at once and the next one goes on from it, before the saved book comes back
  const [ahead, setAhead] = useState<ReadonlyMap<string, Mark | null>>(new Map()), [sending, setSending] = useState(0);
  const marks = useMemo(() => (ahead.size ? [...saved.filter((m) => !ahead.has(m.id)), ...[...ahead.values()].filter((m) => m !== null)] : saved), [saved, ahead]);
  useEffect(() => {
    if (sending || !ahead.size) return;
    const left = [...ahead].filter(([id, m]) => !same(saved.find((x) => x.id === id), m));
    if (left.length < ahead.size) setAhead(new Map(left));
  }, [saved, ahead, sending]);
  const placed = useMemo(() => (words.length === raw.length ? place(raw, marks) : []), [raw, marks, words]);
  const linked = useMemo(() => linkIndex(books), [books]);
  const endOf = (mark: Mark): End => ({ book, mark });
  const linksOf = (m: Mark) => linked.get(keyOf(endOf(m))) ?? [];
  // by content too: any book's saved place makes the list anew
  const beside = JSON.stringify(marks.map((m) => [m.id, [...new Set(linksOf(m).map((l) => (l.book.id === book.id ? whereAt(l.mark.t0) : l.book.title)))]]).filter(([, l]) => l.length));
  const was = useRef<{ sig: string; out: Map<number, LineMarks> }>({ sig: '', out: new Map() });
  const drawn = useMemo(() => {
    const names = new Map<string, string[]>(JSON.parse(beside));
    const out = drawMarks(placed, words, lines, lineFrom, lineTo, (m) => names.get(m.id) ?? []), sig = JSON.stringify([...out]);
    if (sig !== was.current.sig) was.current = { sig, out };
    return was.current.out;
  }, [placed, words, lines, lineFrom, lineTo, beside]);

  const inks = useMemo((): Ink[] => {
    if (lineFrom < 0 || lineFrom >= lineTo) return [];
    const w0 = lines[lineFrom].from, w1 = lines[lineTo - 1].to;
    return placed.filter((p) => p.m.kind === 'ink' && p.from < w1 && p.to > w0).map((p) => ({ m: p.m, strokes: strokesOf(p.m, p.from, p.to) })).filter((x) => x.strokes.length);
  }, [placed, lines, lineFrom, lineTo]);
  // One word has no page to draw on
  const canDraw = words.length > 0 && words.length === raw.length && !(look.layout === 'word' && mode === 'listen');
  const [pen, setPen] = useState(false), drawing = pen && canDraw;
  useEffect(() => { if (!canDraw) setPen(false); }, [canDraw]);
  const togglePen = () => { if (!drawing && !look.mkInk) setLook('mkInk', true); shut(); setPen(!drawing && canDraw); };

  const [open, setOpen] = useState<Open | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [panel, setPanel] = useState<{ labels: boolean; fresh?: string } | null>(null);
  const dropLabel = (l: Label) => { const undo = removeLabel(l.id); say({ title: T.marks.dropped(nameOf(l)), sub: T.marks.droppedSub, undo }); };
  /** Where a mark's words are now: a sync fix may have moved them since it was made. */
  const timeOf = (m: Mark) => { const p = m.kind !== 'bookmark' && placed.find((x) => x.m.id === m.id); return p ? raw[p.from][1] : m.t0; };
  const [news, setNews] = useState<MarkNews | null>(null);
  const closeNews = useCallback(() => setNews(null), []);
  const say = (n: Omit<MarkNews, 'id'>) => setNews({ id: Date.now(), ...n });
  const put = (mark: Mark) => api.updateBook(book.id, { mark, textClock: !!book.textOnly });
  const drop = (unmark: string) => api.updateBook(book.id, { unmark });
  const failed = () => say({ title: T.marks.failed, sub: T.marks.failedSub, bad: true });

  // one at a time: two changes of a drawing on their way together could land in the wrong order
  const sent = useRef(Promise.resolve());
  const saveInk = (changes: InkChange[]) => {
    const next = changes.map(({ was, now }): [string, Mark | null] => [(now ?? was)!.id, now]);
    setAhead((a) => new Map([...a, ...next]));
    setSending((n) => n + 1);
    sent.current = sent.current.then(async () => { for (const [id, m] of next) await (m ? put(m) : drop(id)); })
      .catch(() => { setAhead((a) => new Map([...a].filter(([id]) => !next.some((x) => x[0] === id)))); failed(); }).then(() => setSending((n) => n - 1));
  };

  const shut = useCallback(() => {
    if (!openRef.current) return;
    openRef.current = null;
    setOpen(null);
    getSelection()?.removeAllRanges();
  }, []);
  useEffect(shut, [mode, lineFrom, book.id, shut]);
  // the text stands still under the bar and while words are being selected; the audio plays on
  const barTop = useRef(0);
  useLayoutEffect(() => { if (eng.current) eng.current.still = !!open || drawing; barTop.current = page.current?.scrollTop ?? 0; }, [open, drawing, eng, page]);

  /** Marks the words [from, to). Highlights they cover give way, and their notes and links move to the new one. */
  const make = async (from: number, to: number, label: string, byKey: boolean) => {
    const inside = placed.filter((p) => p.m.kind === 'highlight' && p.from >= from && p.to <= to).map((p) => p.m);
    const links = [...new Set(inside.flatMap((x) => linksOf(x).map(keyOf)))].filter((k) => !inside.some((x) => keyOf(endOf(x)) === k));
    const m: Mark = { ...highlight(raw, from, to, label), note: inside.map((x) => x.note.trim()).filter(Boolean).join('\n'), ...(links.length && { links }) };
    if (label) setLast(label);
    try {
      await put(m);
      for (const x of inside) await drop(x.id);
    } catch { failed(); return null; }
    if (byKey) {
      say({
        title: T.marks.made(nameOf(labelOf(label))), sub: `“${short(m.text)}”`, note: () => edit(m.id, true),
        undo: async () => { try { for (const x of inside) await put(x); await drop(m.id); } catch { failed(); } },
      });
    }
    return m;
  };
  const addBookmark = async (li: number) => {
    const L = lines[li];
    if (!L) return;
    const has = placed.find((p) => p.m.kind === 'bookmark' && words[p.from].line === li);
    if (has) { say({ title: T.marks.has, note: () => edit(has.m.id, true) }); return; }
    const m = bookmark(L.t0, words.slice(L.from, L.to).map((w) => w.w).join(' '));
    try { await put(m); } catch { failed(); return; }
    say({ title: T.marks.booked, sub: `“${short(m.text)}”`, undo: () => { drop(m.id).catch(failed); }, note: () => edit(m.id, true) });
  };
  /** `at` = where the bar opens, for a mark that may not be on the page (the Marks panel) */
  const edit = (id: string, note: boolean, at?: Box) => {
    getSelection()?.removeAllRanges();
    // the message that offered it would lie over the sheet
    if (isPhone) closeNews();
    setOpen({ id, note, at });
  };
  /** The sentence being heard. */
  const markSentence = (at = eng.current?.cur ?? -1) => {
    if (at < 0 || !words[at]) return;
    const [a, b] = sentenceAt(words, at);
    make(a, b, getLabels().last, true);
  };

  const current = open && 'id' in open ? marks.find((m) => m.id === open.id) : undefined;
  const change = (m: Mark, patch: Partial<Mark>) => put({ ...(latest.current.find((x) => x.id === m.id) ?? m), ...patch }).catch(failed);
  // a label and a note can change in one go, before the page hears back: each change starts from the last one sent
  const latest = useRef(marks);
  latest.current = marks;
  const pick = (id: string) => {
    if (!open) return;
    if ('from' in open) { make(open.from, open.to, id, false); shut(); return; }
    if (current) { setLast(id); latest.current = latest.current.map((m) => (m.id === current.id ? { ...m, label: id } : m)); change(current, { label: id }); }
  };
  const pickNew = () => { const { id } = addLabel(); pick(id); shut(); setPanel({ labels: true, fresh: id }); };
  const setNote = (m: Mark) => (note: string) => { latest.current = latest.current.map((x) => (x.id === m.id ? { ...x, note } : x)); change(m, { note }); };
  const hand = useHeld();
  const from = hand && books.find((b) => b.id === hand.book), taken = from?.marks.find((m) => m.id === hand!.mark);
  const inHand: End | null = from && taken ? { book: from, mark: taken } : null;
  const now = (m: Mark) => latest.current.find((x) => x.id === m.id) ?? m;
  const link = async (m: Mark) => {
    if (!inHand) { hold({ book: book.id, mark: m.id }); return; }
    try { await put(linkedTo(now(m), inHand)); } catch { failed(); return; }
    hold(null);
    say({ title: T.links.made, sub: T.links.madeSub(short(inHand.mark.text), short(m.text)), undo: () => { put({ ...now(m), links: m.links }).catch(failed); } });
  };
  const unlink = (m: Mark, to: End) => {
    Promise.all(unlinked(endOf(now(m)), to).map((e) => api.updateBook(e.book.id, { mark: e.mark, textClock: !!e.book.textOnly }))).then(() => say({ title: T.links.gone, sub: T.links.madeSub(short(m.text), short(to.mark.text)), undo: () => { put(linkedTo(now(m), to)).catch(failed); } }), failed);
  };
  const spot = current && placed.find((p) => p.m.id === current.id && current.kind === 'highlight');
  const asked = !open ? null : 'from' in open ? meaning(open.from, open.to) : spot ? meaning(spot.from, spot.to) : null;
  const act = async (what: 'note' | 'bookmark' | 'copy' | 'play' | 'remove' | 'link' | 'unhold' | 'meaning') => {
    if (!open) return;
    if (what === 'meaning') { asked?.open(); return; }
    const text = current ? current.text : 'from' in open ? words.slice(open.from, open.to).map((w) => w.w).join(' ') : '';
    if (what === 'copy') { navigator.clipboard.writeText(text).catch(() => {}); shut(); }
    if (what === 'note' && 'from' in open) { const { from, to } = open; const m = await make(from, to, getLabels().last, false); if (m) edit(m.id, true); }
    if (what === 'bookmark' && 'from' in open) { const li = words[open.from].line; shut(); addBookmark(li); }
    if (what === 'unhold') { hold(null); shut(); }
    if (what === 'link') {
      if (current) { shut(); link(current); }
      else if ('from' in open) { const { from, to } = open; shut(); const m = await make(from, to, getLabels().last, false); if (m) link(m); }
    }
    if (what === 'play' && current) { shut(); play(current.t0); }
    if (what === 'remove' && current) remove(current);
  };
  const remove = (m: Mark) => {
    shut();
    drop(m.id).then(() => say({ title: m.kind === 'bookmark' ? T.marks.bookGone : m.kind === 'ink' ? T.marks.inkGone : T.marks.highGone, sub: `“${short(m.text)}”`, undo: () => { put(m).catch(failed); } }), failed);
  };

  // on the phone the bar comes from below: the words it is about move up from under it
  const openMark = open && 'id' in open ? open.id : undefined;
  useLayoutEffect(() => {
    const bar = isPhone && openMark ? document.querySelector('.mk-bar') : null, p = page.current;
    if (!bar || !p) return;
    const r = around(openMark!), under = r.bottom + 16 - bar.getBoundingClientRect().top;
    if (under > 0 && r.width) p.scrollTop += Math.min(under, r.top - p.getBoundingClientRect().top - 16);
  }, [openMark]); // eslint-disable-line react-hooks/exhaustive-deps

  // the handlers below live on the document: they read what is on screen now through this
  const live = useRef({ make, markSentence, pick, togglePen, words, mode, drawing });
  live.current = { make, markSentence, pick, togglePen, words, mode, drawing };
  useEffect(() => {
    if (isPhone) {
      // a finger makes no selection here: words are held for their menu, and Back is Esc (shared/back.ts)
      const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && openRef.current) { e.stopPropagation(); shut(); } };
      window.addEventListener('keydown', esc, true);
      return () => window.removeEventListener('keydown', esc, true);
    }
    let onPage = false;
    const down = (e: PointerEvent) => {
      if (live.current.drawing) return;
      onPage = e.button === 0 && !!page.current?.contains(e.target as Node);
      if (onPage && eng.current) eng.current.still = true;
    };
    const up = (e: PointerEvent) => {
      if (live.current.drawing) return;
      if (eng.current) eng.current.still = !!openRef.current;
      if (e.button !== 0 || (e.target as Element).closest?.(OWN)) return;
      // a selection left on the page is not made again by a click elsewhere
      if (!onPage) { shut(); return; }
      // the click that ends a drag, and the browser's own clearing of the selection, come after this
      setTimeout(() => {
        const s = page.current && selectedWords(page.current);
        if (!s) { shut(); return; }
        if (e.ctrlKey) { live.current.make(s.from, s.to, getLabels().last, true); getSelection()?.removeAllRanges(); setOpen(null); return; }
        setOpen({ ...s });
      });
    };
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, o = openRef.current;
      if (e.key === 'Escape' && o) { e.stopPropagation(); shut(); return; }
      if (e.ctrlKey || e.altKey || e.metaKey || el.closest('input, textarea, select, [aria-modal="true"], .menu')) return;
      if (o && /^[1-9]$/.test(e.key)) { const l = getLabels().list[+e.key - 1]; if (l) { e.preventDefault(); live.current.pick(l.id); } return; }
      if (e.key.toLowerCase() === 'd' && !e.repeat && !el.closest('.look')) { live.current.togglePen(); return; }
      if (e.key.toLowerCase() === 'h' && !e.repeat) {
        if (o && 'from' in o) { live.current.make(o.from, o.to, getLabels().last, true); shut(); } else if (!o && live.current.mode === 'listen') live.current.markSentence();
      }
    };
    // the bar stands beside words: it goes when they scroll away, not for the scroll that brought them
    const scroll = () => { const p = page.current; if (p && openRef.current && Math.abs(p.scrollTop - barTop.current) > 24) shut(); };
    const p = page.current;
    // the pencil shows while the pointer is on any line of its highlight
    let lit = '';
    const over = (e: MouseEvent) => {
      const id = e.type === 'mouseleave' ? '' : (e.target as Element).closest<HTMLElement>('.mk-h')?.dataset.m ?? '';
      if (id === lit) return;
      lit = id;
      p?.querySelectorAll<HTMLElement>('.mk-h').forEach((x) => x.classList.toggle('mk-on', x.dataset.m === id));
    };
    p?.addEventListener('mouseover', over);
    p?.addEventListener('mouseleave', over);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up);
    // before fullscreen.ts and the reader hear Esc: it closes only the bar
    window.addEventListener('keydown', key, true);
    p?.addEventListener('scroll', scroll, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key, true);
      p?.removeEventListener('scroll', scroll);
      p?.removeEventListener('mouseover', over);
      p?.removeEventListener('mouseleave', over);
    };
  }, [page, eng, shut]);

  // the outline of the mark being changed, put on by hand: drawing the part again for it would touch every word
  const openId = current?.id;
  useLayoutEffect(() => {
    if (!openId) return;
    const els = [...(page.current?.querySelectorAll(`:is(.mk-h, .ink)[data-m="${CSS.escape(openId)}"]`) ?? [])];
    els.forEach((x) => x.classList.add('is-open'));
    return () => els.forEach((x) => x.classList.remove('is-open'));
  }, [openId, drawn, page]);

  useLayoutEffect(() => {
    const p = page.current;
    if (!p) return;
    placeNotes(p);
    const ro = new ResizeObserver(() => placeNotes(p));
    ro.observe(p);
    const col = p.querySelector('.lines');
    if (col) ro.observe(col);
    return () => ro.disconnect();
  }, [page, drawn, look.mkNotes, look.layout, look.size, look.colw]);

  const redraw = useRef(() => {});
  useLayoutEffect(() => {
    const p = page.current, col = p?.querySelector('.col');
    if (!p || !col) return;
    const ro = new ResizeObserver(() => redraw.current());
    // text that gets its real height, another font, a wider window: the words moved
    const watch = () => { ro.disconnect(); ro.observe(p); const text = col.querySelector('.lines'); if (text) ro.observe(text); };
    redraw.current = () => { if (look.mkInk) drawInk(p, inks); if (inks.length) placeNotes(p); };
    redraw.current();
    watch();
    // the Book page comes after its files are read
    const mo = new MutationObserver(() => { redraw.current(); watch(); });
    mo.observe(col, { childList: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [page, inks, look]);

  /** Everything of the mark that is on screen, so the bar opens beside it and never on top of it. */
  const around = (id: string): Box => {
    const rs = [...(page.current?.querySelectorAll<HTMLElement>(`.lines [data-m="${CSS.escape(id)}"]`) ?? [])]
      .filter((e) => !e.matches('.mk-pen') && !(e.matches('.mk-note') && e.closest('.has-margin'))).map((e) => (e.querySelector('path') ?? e).getBoundingClientRect()).filter((r) => r.height || r.width);
    // One word shows no lines: the bar stands over the player
    if (!rs.length) return { left: window.innerWidth / 2, width: 0, top: window.innerHeight - 120, bottom: window.innerHeight - 120 };
    const left = Math.min(...rs.map((r) => r.left)), right = Math.max(...rs.map((r) => r.right));
    return { left, width: right - left, top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)) };
  };

  // MARK: a tap bookmarks the line, holding it highlights the sentence
  const [holding, setHolding] = useState(false);
  const held = useRef<{ t?: ReturnType<typeof setTimeout>; at?: number; done?: boolean }>({});
  const HOLD = 450;
  const letGo = () => { clearTimeout(held.current.t); setHolding(false); };
  const holdDone = () => { letGo(); held.current.done = true; markSentence(); };
  const markKey = {
    className: `s-key mk-key${holding ? ' holding' : ''}`,
    style: { '--mk': toneOf(labels.last) } as React.CSSProperties,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      setHolding(true);
      held.current = { at: e.timeStamp, t: setTimeout(holdDone, HOLD) };
    },
    // a busy PC hears the release before the timer: how long it was held decides
    onPointerUp: (e: React.PointerEvent) => { const h = held.current; if (!h.done && h.at && e.timeStamp - h.at >= HOLD) holdDone(); else letGo(); },
    onPointerLeave: letGo,
    onClick: (e: React.MouseEvent) => { if (held.current.done && e.detail) { held.current = {}; return; } addBookmark(words[Math.max(0, eng.current?.cur ?? 0)]?.line ?? 0); },
  };

  /** A click on the page: true when it was for a mark, or only ended a selection or closed the bar. */
  const onClick = (e: React.MouseEvent): boolean => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.mk-pen, .mk-fold, .mk-note, .ink');
    if (b) { edit(b.dataset.m!, !isPhone && b.matches('.mk-note:not(.just-links)')); return true; }
    if (isPhone && openRef.current) { shut(); return true; }
    return drawing || !!openRef.current || !getSelection()?.isCollapsed;
  };
  /** The right-click menu's part, for the word or line it opened on. */
  const menuItems = (wi: number, li: number, sel: [number, number] | null): MenuItem[] => {
    const at = wi >= 0 ? wi : lines[li]?.from ?? -1;
    if (at < 0) return [];
    const hit = drawn.get(words[at].line)?.runs.find((r) => r.m && at >= r.from && at < r.to)?.m;
    const fold = placed.find((p) => p.m.kind === 'bookmark' && words[p.from].line === words[at].line)?.m;
    const items: MenuItem[] = [];
    if (hit) items.push({ icon: 'pencil', label: T.marks.change, onClick: () => edit(hit.id, false) }, { icon: 'trash-2', label: T.marks.drop, onClick: () => remove(hit) });
    else items.push({ icon: 'tag', label: sel ? T.marks.words : T.marks.sentence, onClick: () => { const [a, b] = sel ?? sentenceAt(words, at); make(a, b, getLabels().last, true); } });
    if (fold) items.push({ icon: 'bookmark', label: T.marks.changeBook, onClick: () => edit(fold.id, false) });
    else items.push({ icon: 'bookmark', label: T.marks.line, onClick: () => { addBookmark(words[at].line); } });
    return items;
  };

  /** The menu's part for a drawing under the pointer. */
  const inkItems = (id: string): MenuItem[] => {
    const m = marks.find((x) => x.id === id);
    return m ? [{ icon: 'pencil', label: T.marks.inkTip, onClick: () => edit(m.id, false) }, { icon: 'trash-2', label: T.marks.dropInk, onClick: () => remove(m) }] : [];
  };

  const ticks = look.mkTicks && book.duration > 0 && marks.length > 0 && (
    <span className="mk-ticks" aria-hidden="true">
      {marks.map((m) => <i key={m.id} className={m.kind === 'bookmark' ? 'fold' : undefined} style={{ left: `${(m.t0 / book.duration) * 100}%`, '--mk': toneOf(m.label) } as React.CSSProperties}></i>)}
    </span>
  );
  const layer = (
    <>
      {open && 'from' in open && <MarkBar key={`${open.from}-${open.to}`} at={() => open.at} onLabel={pick} onNew={pickNew} onNote={() => {}} onAct={act} onClose={shut} meaning={asked?.text} held={inHand ? { text: inHand.mark.text, own: false } : undefined} />}
      {open && 'id' in open && current && <MarkBar key={open.id} silent={!!book.textOnly} at={() => open.at ?? around(open.id)} mark={current} focusNote={open.note} onLabel={pick} onNew={pickNew} onNote={setNote(current)} onAct={act} onClose={shut} meaning={asked?.text}
        links={linksOf(current)} onOpen={(l) => { shut(); openEnd(l); }} onUnlink={(l) => unlink(current, l)} held={inHand ? { text: inHand.mark.text, own: inHand.book.id === book.id && inHand.mark.id === current.id } : undefined} />}
      {news && <MarkToast news={news} onClose={closeNews} />}
    </>
  );
  return { linksOf, say, panel, setPanel, dropLabel, timeOf, edit, marks, drawn, vars: labelVars(labels.list), ticks, layer, markKey, addBookmark, onClick, menuItems, inkItems, drawing, canDraw, togglePen, settled: () => redraw.current(),
    pen: drawing && <InkPen page={page} raw={raw} lineOf={(i) => { const L = lines[words[i].line]; return [L.from, L.to]; }} inks={inks} save={saveInk} onClose={() => setPen(false)} />, close: shut, busy: !!news, sel: () => (page.current ? selectedWords(page.current) : null) };
}
