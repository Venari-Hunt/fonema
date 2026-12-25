import { useEffect, useMemo, useState } from 'react';
import { api, type Book, type Edition, type RawWord } from '../shared/api';
import { plain } from '../shared/errors';
import { sentencesOf, SURE, type Pair, type Paired, type Sentence } from './domain/editions';
import type { Job } from './edition.worker';

/** Changes with the pairing itself: what an older one kept is made again. */
const PAIR_V = 1;
/** While a book is being transcribed its edition is paired again after this many more words. */
const STEP = 3000;

/** The two editions laid beside each other: sentences of the book (sa) and of the other (sb), and how they go together. */
export type Laid = { sa: Sentence[]; sb: Sentence[]; pairs: Pair[]; /** the pair each sentence is in */ pairA: Int32Array; pairB: Int32Array; /** they look like one text */ alike: boolean };

const hash = (words: string[]) => { let h = 5381; for (const w of words) for (let i = 0; i < w.length; i++) h = (h * 33 + w.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

function pairing(job: Job, live: () => boolean) {
  return new Promise<Paired | null>((done, no) => {
    const w = new Worker(new URL('./edition.worker.ts', import.meta.url), { type: 'module' });
    // the panel closed, or the edition changed, while it worked: nobody waits for this one
    const watch = setInterval(() => { if (!live()) end(null); }, 300);
    const end = (x: Paired | null) => { clearInterval(watch); w.terminate(); done(x); };
    w.onmessage = (e: MessageEvent<Paired>) => end(e.data);
    w.onerror = (e) => { clearInterval(watch); w.terminate(); no(new Error(e.message)); };
    w.postMessage(job);
  });
}

/** The other edition of the open book, and its sentences paired with the book's; nothing is read or worked out until `on`. */
export function useEdition(book: Book, raw: RawWord[], paras: number[] | undefined, on: boolean) {
  const [ed, setEd] = useState<Edition | null>(null), [laid, setLaid] = useState<Laid | null>(null), [err, setErr] = useState('');
  // the book gets a new edition by its title, or by the same file picked again: `again` tells the second
  const [again, setAgain] = useState(0);
  const has = !!book.edition;
  useEffect(() => {
    setEd(null); setLaid(null); setErr('');
    if (!on || !has) return;
    let live = true;
    api.edition(book.id).then((e) => live && setEd(e), (e) => live && setErr(plain(e).text));
    return () => { live = false; };
  }, [book.id, book.edition, has, on, again]);
  const n = book.status === 'ready' ? raw.length : raw.length - (raw.length % STEP);
  const a = useMemo(() => raw.slice(0, n).map((w) => w[0]), [n, book.id, book.status, paras]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ed || !a.length) return;
    let live = true;
    const pa = paras ?? [];
    // the pairs count sentences, and a paragraph ends one: the same words in other paragraphs need new pairs
    const key = [PAIR_V, a.length, hash(a), hash(pa.map(String)), ed.words.length, hash(ed.words), hash(ed.paras.map(String))].join(':');
    (async () => {
      const kept = await api.editionPairs(book.id).catch(() => null);
      const got = kept?.key === key ? kept : await pairing({ a, pa, b: ed.words, pb: ed.paras }, () => live);
      if (!got || !live) return;
      if (got !== kept) api.saveEditionPairs(book.id, { key, pairs: got.pairs, sure: got.sure }).catch(() => {});
      const sa = sentencesOf(a, new Set(pa)), sb = sentencesOf(ed.words, new Set(ed.paras)), pairA = new Int32Array(sa.length), pairB = new Int32Array(sb.length);
      got.pairs.forEach(([x, xn, y, yn], k) => { pairA.fill(k, x, x + xn); pairB.fill(k, y, y + yn); });
      setLaid({ sa, sb, pairs: got.pairs, pairA, pairB, alike: got.sure >= SURE });
    })().catch((e) => live && setErr(plain(e).text));
    return () => { live = false; };
  }, [ed, a, paras, book.id]);
  return { ed, laid, err, reload: () => setAgain((x) => x + 1) };
}
