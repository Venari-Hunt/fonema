import { useCallback, useMemo, useState } from 'react';
import type { Book } from '../shared/api';
import { Menu, type MenuItem } from '../shared/Menu';
import { Icon, Segmented } from '../shared/ui';
import { isSort, only, sorted, SHOWS, SORTS, tagIn, tagsOf, type Show, type Sort } from './domain/order';
import { T } from '../text';

/** Fewer books than this are seen at a glance: no tools for them. */
const ENOUGH = 6;
/** The order is this device's own. */
const SORT = 'fonema-sort';
/** What is shown goes back to every book at the next start, so that none seems lost; the reader and back keeps it. */
let kept: { show: Show; tag: string } = { show: 'all', tag: '' };

/** The books of the list, in the order and of the kind picked in ListHead. */
export function useListed(books: Book[]) {
  const [sort, setSort] = useState<Sort>(() => { const v = localStorage.getItem(SORT); return isSort(v) ? v : 'opened'; });
  const [pick, setPick] = useState(kept);
  const tools = books.length >= ENOUGH;
  const show = tools ? pick.show : 'all';
  // the last book with the tag may have lost it
  const tag = tools ? tagIn(books, pick.tag) : '';
  const order = tools ? sort : 'opened';
  const list = useMemo(() => sorted(only(books, show, tag), order), [books, show, tag, order]);
  const to = (next: Partial<typeof kept>) => setPick(kept = { show, tag, ...next });
  return { tools, list, show, tag, sort: order, setShow: (v: Show) => to({ show: v }), setTag: (v: string) => to({ tag: v }), setSort: (v: Sort) => { localStorage.setItem(SORT, v); setSort(v); } };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Over the book list: how many there are, their order, and which ones. finding: the list is what was found, in every book. */
export function ListHead({ l, books, finding, count }: { l: ReturnType<typeof useListed>; books: Book[]; finding: boolean; count: number }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const o = T.order;
  if (finding || !l.tools) return <div className="s-hd s-k"><span>{finding ? T.library.found : T.library.all}</span><span>{pad(count)}</span></div>;
  const tags = tagsOf(books);
  const items: MenuItem[] = [
    { group: o.order }, ...SORTS.map((k) => ({ icon: 'check', label: o.sorts[k], on: l.sort === k, onClick: () => l.setSort(k) })),
    ...(tags.length ? ['sep' as const, { group: o.tags }, ...tags.map((t) => ({ icon: 'check', label: `#${t}`, on: l.tag === t, onClick: () => l.setTag(l.tag === t ? '' : t) }))] : []),
  ];
  return (
    <>
      <div className="s-hd s-k has-sort">
        <span aria-live="polite">{l.show === 'all' ? T.library.all : o.shows[l.show]} <b>{pad(count)}</b></span>
        <button className="s-sort" aria-haspopup="menu" aria-expanded={!!menu} title={o.menu} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}>{o.sorts[l.sort]} <Icon n="chevron-down" /></button>
      </div>
      <div className="s-show"><Segmented block label={o.shown} value={l.show} onChange={l.setShow} options={SHOWS.map((k) => [k, o.shows[k]])} /></div>
      {l.tag && <div className="s-only"><span>{o.only(`#${l.tag}`)}</span><button className="btn btn-ghost btn-sm" onClick={() => l.setTag('')}><Icon n="x" c="icon-sm" /> {o.showAll}</button></div>}
      {menu && <Menu x={menu.x} y={menu.y} alignRight label={o.menu} onClose={close} items={items} />}
    </>
  );
}
