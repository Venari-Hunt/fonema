import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { api, type Book, type Mark, type RawWord } from '../shared/api';
import { addLabel, getLabels, labelVars, nameOf, removeLabel, setLast, toneOf, useLabels, type Label } from '../shared/labels';
import type { Look } from '../shared/look';
import type { MenuItem } from '../shared/Menu';
import type { Engine } from './engine';
import { bookmark, drawMarks, highlight, place, sentenceAt, type LineMarks } from './domain/marks';
import type { Shaped } from './domain/shape';
import { MarkBar, type Box } from './components/MarkBar';
import { MarkToast, type MarkNews } from './components/MarkToast';
import { placeNotes, selectedWords } from './marksDom';

type Open = { id: string; note: boolean; at?: Box } | { from: number; to: number; at: Box };
type P = {
  book: Book; raw: RawWord[]; shaped: Shaped; lineFrom: number; lineTo: number; mode: 'listen' | 'read'; look: Look;
  page: RefObject<HTMLElement | null>; eng: RefObject<Engine | null>;
  /** plays from a time (the bar's Play) */
  play: (t: number) => void;
};

const OWN = '.mk-bar, .mk-pen, .mk-fold, .mk-note, .toast, .s-key, .menu, input, textarea';
const short = (s: string) => (s.length > 44 ? s.slice(0, 44).trimEnd() + '…' : s);
const labelOf = (id: string) => getLabels().list.find((l) => l.id === id);

/** Marks in the reader: drawn on the page, made from selected words, the H key or the MARK key, changed in a bar. */
export function useMarks({ book, raw, shaped, lineFrom, lineTo, mode, look, page, eng, play }: P) {
  const { words, lines } = shaped;
  const labels = useLabels();
  // by content: every saved place sends a new book object, and new marks would draw the part again
  const key = JSON.stringify(book.marks);
  const marks = useMemo(() => JSON.parse(key) as Mark[], [key]);
  const placed = useMemo(() => (words.length === raw.length ? place(raw, marks) : []), [raw, marks, words]);
  const was = useRef<{ sig: string; out: Map<number, LineMarks> }>({ sig: '', out: new Map() });
  const drawn = useMemo(() => {
    const out = drawMarks(placed, words, lines, lineFrom, lineTo), sig = JSON.stringify([...out]);
    if (sig !== was.current.sig) was.current = { sig, out };
    return was.current.out;
  }, [placed, words, lines, lineFrom, lineTo]);

  const [open, setOpen] = useState<Open | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [panel, setPanel] = useState<{ labels: boolean; fresh?: string } | null>(null);
  const dropLabel = (l: Label) => { const undo = removeLabel(l.id); say({ title: `Label removed: ${nameOf(l)}`, sub: 'Its marks are still here.', undo }); };
  /** Where a mark's words are now: a sync fix may have moved them since it was made. */
  const timeOf = (m: Mark) => { const p = m.kind === 'highlight' && placed.find((x) => x.m.id === m.id); return p ? raw[p.from][1] : m.t0; };
  const [news, setNews] = useState<MarkNews | null>(null);
  const closeNews = useCallback(() => setNews(null), []);
  const say = (n: Omit<MarkNews, 'id'>) => setNews({ id: Date.now(), ...n });
  const put = (mark: Mark) => api.updateBook(book.id, { mark });
  const drop = (unmark: string) => api.updateBook(book.id, { unmark });
  const failed = () => say({ title: 'This mark couldn’t be saved', sub: 'Try again in a moment.', bad: true });

  const shut = useCallback(() => {
    if (!openRef.current) return;
    openRef.current = null;
    setOpen(null);
    getSelection()?.removeAllRanges();
  }, []);
  useEffect(shut, [mode, lineFrom, book.id, shut]);
  // the text stands still under the bar and while words are being selected; the audio plays on
  const barTop = useRef(0);
  useLayoutEffect(() => { if (eng.current) eng.current.still = !!open; barTop.current = page.current?.scrollTop ?? 0; }, [open, eng, page]);

  /** Marks the words [from, to). Highlights they cover give way, and their notes move to the new one. */
  const make = async (from: number, to: number, label: string, byKey: boolean) => {
    const inside = placed.filter((p) => p.m.kind === 'highlight' && p.from >= from && p.to <= to).map((p) => p.m);
    const m = { ...highlight(raw, from, to, label), note: inside.map((x) => x.note.trim()).filter(Boolean).join('\n') };
    if (label) setLast(label);
    try {
      await put(m);
      for (const x of inside) await drop(x.id);
    } catch { failed(); return null; }
    if (byKey) {
      say({
        title: `Highlighted: ${nameOf(labelOf(label))}`, sub: `“${short(m.text)}”`, note: () => edit(m.id, true),
        undo: async () => { for (const x of inside) await put(x); await drop(m.id); },
      });
    }
    return m;
  };
  const addBookmark = async (li: number) => {
    const L = lines[li];
    if (!L) return;
    const has = placed.find((p) => p.m.kind === 'bookmark' && words[p.from].line === li);
    if (has) { say({ title: 'This line has a bookmark already', note: () => edit(has.m.id, true) }); return; }
    const m = bookmark(L.t0, words.slice(L.from, L.to).map((w) => w.w).join(' '));
    try { await put(m); } catch { failed(); return; }
    say({ title: 'Bookmarked', sub: `“${short(m.text)}”`, undo: () => { drop(m.id); }, note: () => edit(m.id, true) });
  };
  /** `at` = where the bar opens, for a mark that may not be on the page (the Marks panel) */
  const edit = (id: string, note: boolean, at?: Box) => { getSelection()?.removeAllRanges(); setOpen({ id, note, at }); };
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
  const act = async (what: 'note' | 'bookmark' | 'copy' | 'play' | 'remove') => {
    if (!open) return;
    const text = current ? current.text : 'from' in open ? words.slice(open.from, open.to).map((w) => w.w).join(' ') : '';
    if (what === 'copy') { navigator.clipboard.writeText(text).catch(() => {}); shut(); }
    if (what === 'note' && 'from' in open) { const { from, to } = open; const m = await make(from, to, getLabels().last, false); if (m) edit(m.id, true); }
    if (what === 'bookmark' && 'from' in open) { const li = words[open.from].line; shut(); addBookmark(li); }
    if (what === 'play' && current) { shut(); play(current.t0); }
    if (what === 'remove' && current) remove(current);
  };
  const remove = (m: Mark) => {
    shut();
    drop(m.id).then(() => say({ title: m.kind === 'bookmark' ? 'Bookmark removed' : 'Highlight removed', sub: `“${short(m.text)}”`, undo: () => { put(m).catch(failed); } }), failed);
  };

  // the handlers below live on the document: they read what is on screen now through this
  const live = useRef({ make, markSentence, pick, words, mode });
  live.current = { make, markSentence, pick, words, mode };
  useEffect(() => {
    let onPage = false;
    const down = (e: PointerEvent) => {
      onPage = e.button === 0 && !!page.current?.contains(e.target as Node);
      if (onPage && eng.current) eng.current.still = true;
    };
    const up = (e: PointerEvent) => {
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
      const id = (e.target as Element).closest<HTMLElement>('.mk-h')?.dataset.m ?? '';
      if (id === lit) return;
      lit = id;
      p?.querySelectorAll<HTMLElement>('.mk-h').forEach((x) => x.classList.toggle('mk-on', x.dataset.m === id));
    };
    p?.addEventListener('mouseover', over);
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
    };
  }, [page, eng, shut]);

  // the outline of the mark being changed, put on by hand: drawing the part again for it would touch every word
  const openId = current?.id;
  useLayoutEffect(() => {
    if (!openId) return;
    const els = [...(page.current?.querySelectorAll(`.mk-h[data-m="${CSS.escape(openId)}"]`) ?? [])];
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

  /** Everything of the mark that is on screen, so the bar opens beside it and never on top of it. */
  const around = (id: string): Box => {
    const rs = [...(page.current?.querySelectorAll<HTMLElement>(`.lines [data-m="${CSS.escape(id)}"]`) ?? [])]
      .filter((e) => !e.matches('.mk-pen') && !(e.matches('.mk-note') && e.closest('.has-margin'))).map((e) => e.getBoundingClientRect()).filter((r) => r.height);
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
    const b = (e.target as HTMLElement).closest<HTMLElement>('.mk-pen, .mk-fold, .mk-note');
    if (b) { edit(b.dataset.m!, b.matches('.mk-note')); return true; }
    return !!openRef.current || !getSelection()?.isCollapsed;
  };
  /** The right-click menu's part, for the word or line it opened on. */
  const menuItems = (wi: number, li: number, sel: [number, number] | null): MenuItem[] => {
    const at = wi >= 0 ? wi : lines[li]?.from ?? -1;
    if (at < 0) return [];
    const hit = drawn.get(words[at].line)?.runs.find((r) => r.m && at >= r.from && at < r.to)?.m;
    const fold = placed.find((p) => p.m.kind === 'bookmark' && words[p.from].line === words[at].line)?.m;
    const items: MenuItem[] = [];
    if (hit) items.push({ icon: 'pencil', label: 'Change this highlight…', onClick: () => edit(hit.id, false) }, { icon: 'trash-2', label: 'Remove this highlight', onClick: () => remove(hit) });
    else items.push({ icon: 'tag', label: sel ? 'Highlight these words' : 'Highlight this sentence', onClick: () => { const [a, b] = sel ?? sentenceAt(words, at); make(a, b, getLabels().last, true); } });
    if (fold) items.push({ icon: 'bookmark', label: 'Change this bookmark…', onClick: () => edit(fold.id, false) });
    else items.push({ icon: 'bookmark', label: 'Bookmark this line', onClick: () => { addBookmark(words[at].line); } });
    return items;
  };

  const ticks = look.mkTicks && book.duration > 0 && marks.length > 0 && (
    <span className="mk-ticks" aria-hidden="true">
      {marks.map((m) => <i key={m.id} className={m.kind === 'bookmark' ? 'fold' : undefined} style={{ left: `${(m.t0 / book.duration) * 100}%`, '--mk': toneOf(m.label) } as React.CSSProperties}></i>)}
    </span>
  );
  const layer = (
    <>
      {open && 'from' in open && <MarkBar key={`${open.from}-${open.to}`} at={() => open.at} onLabel={pick} onNew={pickNew} onNote={() => {}} onAct={act} />}
      {open && 'id' in open && current && <MarkBar key={open.id} at={() => open.at ?? around(open.id)} mark={current} focusNote={open.note} onLabel={pick} onNew={pickNew} onNote={setNote(current)} onAct={act} />}
      {news && <MarkToast news={news} onClose={closeNews} />}
    </>
  );
  return { say, panel, setPanel, dropLabel, timeOf, edit, marks, drawn, vars: labelVars(labels.list), ticks, layer, markKey, addBookmark, onClick, menuItems, close: shut, busy: !!news, sel: () => (page.current ? selectedWords(page.current) : null) };
}
