import { describe, expect, it } from 'vitest';
import type { Book, Mark } from '../../shared/api';
import { keyOf, linkedTo, linkIndex, unlinked, type End } from './links';

const mark = (id: string, t0 = 0, links?: string[]): Mark => ({ id, kind: 'highlight', t0, t1: t0 + 1, label: '', note: '', text: id, made: 1, ...(links && { links }) });
const book = (id: string, ...marks: Mark[]) => ({ id, title: id, marks }) as Book;
const end = (b: Book, i = 0): End => ({ book: b, mark: b.marks[i] });
const names = (ix: ReturnType<typeof linkIndex>, k: string) => (ix.get(k) ?? []).map(keyOf);

describe('links', () => {
  it('shows a link, saved on one mark, on both', () => {
    const ix = linkIndex([book('thesis', mark('a', 5, ['novel/x'])), book('novel', mark('x', 9))]);
    expect(names(ix, 'thesis/a')).toEqual(['novel/x']);
    expect(names(ix, 'novel/x')).toEqual(['thesis/a']);
  });

  it('counts a link saved on both marks once, and sorts by book and place', () => {
    const ix = linkIndex([book('thesis', mark('a', 5, ['novel/y', 'novel/x', 'essay/e'])), book('novel', mark('x', 9, ['thesis/a']), mark('y', 20)), book('essay', mark('e', 1))]);
    expect(names(ix, 'thesis/a')).toEqual(['essay/e', 'novel/x', 'novel/y']);
    expect(names(ix, 'novel/x')).toEqual(['thesis/a']);
  });

  it('hides a link to a mark or book that is gone, and to itself', () => {
    expect(linkIndex([book('thesis', mark('a', 5, ['novel/x', 'thesis/b', 'thesis/a']))]).size).toBe(0);
  });

  it('works inside one book', () => {
    const ix = linkIndex([book('novel', mark('x', 9, ['novel/y']), mark('y', 20))]);
    expect(names(ix, 'novel/y')).toEqual(['novel/x']);
  });

  it('links once and unlinks from the side that holds it', () => {
    const a = book('thesis', mark('a')), x = book('novel', mark('x'));
    const m = linkedTo(linkedTo(x.marks[0], end(a)), end(a));
    expect(m.links).toEqual(['thesis/a']);
    const linked = book('novel', m);
    for (const [p, q] of [[end(a), end(linked)], [end(linked), end(a)]]) {
      const out = unlinked(p, q);
      expect(out.map((e) => [e.book.id, e.mark.links])).toEqual([['novel', []]]);
    }
  });
});
