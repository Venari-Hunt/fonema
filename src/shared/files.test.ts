import { expect, it } from 'vitest';
import { BOOK_FILES } from './files';
import formats from '../../src-tauri/src/formats.rs?raw';

it('offers every kind of book file the Rust side reads', () => {
  const made = [.../const EXTS[^=]*= \[([^\]]*)\]/.exec(formats)![1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  expect([...BOOK_FILES].sort()).toEqual([...made, 'epub', 'pdf', 'txt'].sort());
});
