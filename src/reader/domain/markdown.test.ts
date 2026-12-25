import { describe, expect, it } from 'vitest';
import type { Mark } from '../../shared/api';
import { fileName, marksMarkdown } from './markdown';

const mark = (more: Partial<Mark>): Mark => ({ id: 'x', kind: 'highlight', t0: 127, t1: 130, label: '', note: '', text: '', made: 0, ...more });
const labels = [{ id: 'a', name: 'Question', color: 'info' }, { id: 'b', name: '', color: 'negative' }];

describe('marks as Markdown', () => {
  it('lists the linked passages of a mark', () => {
    const m = mark({ text: 'a wife' }), to = { book: { id: 'v', title: 'Vidas *Secas*' }, mark: mark({ text: 'Fabiano  sat down', t0: 3661 }) };
    expect(marksMarkdown({ title: 'T', author: '' }, [{ title: 'C', marks: [m] }], [], () => [to])).toContain('- Linked to Vidas \\*Secas\\*, 1:01:01: “Fabiano sat down”');
  });

  it('has chapters, quotes, notes, times and labels', () => {
    const md = marksMarkdown({ title: 'A Scandal in Bohemia', author: 'Doyle' }, [
      { title: 'Chapter 1', marks: [mark({ text: 'the late Irene Adler,', label: 'a', note: 'Who says this? #holmes\n[[Watson]]' }), mark({ kind: 'bookmark', text: 'Buried among his old books', t0: 3725, label: 'b' })] },
      { title: 'Chapter 2', marks: [mark({ text: 'plain', label: 'gone' })] },
    ], labels);
    expect(md).toBe(`# A Scandal in Bohemia

Doyle

## Chapter 1

> the late Irene Adler,

Who says this? #holmes
[[Watson]]

*2:07 · Question*

> Buried among his old books

*1:02:05 · Bookmark · Red*

## Chapter 2

> plain

*2:07*
`);
  });
  it('keeps the book’s words from turning into formatting', () => {
    const quote = (text: string) => marksMarkdown({ title: 'T', author: '' }, [{ title: 'C', marks: [mark({ text })] }], labels).split('\n').find((l) => l.startsWith('>'));
    expect(quote('a *b* _c_ [d] #1')).toBe('> a \\*b\\* \\_c\\_ \\[d\\] \\#1');
    expect(quote('1. first')).toBe('> 1\\. first');
    expect(quote('- dash')).toBe('> \\- dash');
    expect(quote('two\nlines')).toBe('> two lines');
  });
  it('names the file after the book, as Windows allows', () => {
    expect(fileName('Dune: Part 1/2?')).toBe('Dune Part 1 2 - marks.md');
    expect(fileName('Sr.')).toBe('Sr - marks.md');
    expect(fileName('???')).toBe('Book - marks.md');
  });
});
