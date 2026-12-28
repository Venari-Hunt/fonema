import { Fragment, useEffect, useRef, useState } from 'react';
import { api } from '../../shared/api';
import { getDictionary, useDictionaries, WEIGHS } from '../../shared/dictionary';
import { plain } from '../../shared/errors';
import { Arc, Icon } from '../../shared/ui';
import { LANG, T } from '../../text';
import { meaningOf, type DictLang, type Entry, type Hit } from '../domain/meaning';
import { usePopPlace } from '../popPlace';

export type OpenMeaning = { look: string; /** its words in the book, [from, to) */ from: number; to: number; /** the word it was opened from */ el: HTMLElement; byKey: boolean };
type Props = OpenMeaning & { lang: DictLang; onClose: () => void };

const named = (table: Record<string, string>, k: string) => table[k] ?? k;

/** What a word means, beside it, from the offline dictionary (docs/dictionary.md). */
export function MeaningPop({ look, el, byKey, lang, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const { list, getting, err } = useDictionaries();
  const have = !!list?.find((d) => d.lang === lang)?.bytes;
  const [hits, setHits] = useState<Hit[] | null>(null), [bad, setBad] = useState('');
  useEffect(() => {
    if (!have) return;
    let live = true;
    setBad('');
    meaningOf(look, lang, (words) => api.lookUp(lang, words)).then((h) => live && setHits(h), (e) => live && setBad(plain(e).text));
    return () => { live = false; };
  }, [look, lang, have]);
  const pos = usePopPlace(ref, el, [hits, list, getting, err, bad]);
  const placed = pos !== null, ready = placed && (hits !== null || !!bad || (list !== null && !have));
  // opened by a key: the arrows scroll the meaning, or Enter downloads the dictionary
  useEffect(() => { if (ready && byKey) (body.current?.querySelector<HTMLElement>('.btn') ?? body.current)?.focus({ preventScroll: true }); }, [ready, byKey]);

  const M = T.meaning, other = lang === 'pt' ? 'en' : 'pt';
  // meanings in the reader's own language first, when the dictionary has both
  const own = (e: Entry) => (e.l ?? lang) === LANG;
  const seen = (h: Hit) => { const es = h.entries.filter((e) => !e.l || e.l === LANG || h.entries.every((x) => x.l)); return [...es].sort((a, b) => Number(own(b)) - Number(own(a)) || Number(!!a.w) - Number(!!b.w)); };
  const bareLook = look.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  // a word that is only a form of the next one is told on one line under that one, whose meaning is what was asked for
  const formOf = (h?: Hit, of?: Hit) => !!h && !!of && h.entries.every((e) => e.of?.some((x) => x.toLowerCase() === of.word));
  const sayings = (h: Hit) => h.entries.find((e) => e.e)?.e;
  const said = (h: Hit) => h.entries.find((e) => e.i)?.i;
  const source = hits?.[0]?.entries[0].w ?? hits?.[0]?.word ?? look;
  return (
    <div ref={ref} className="fn-pop mean-pop" role="dialog" aria-label={M.h} style={{ ...(pos ?? { left: 0, top: 0 }), ...(!ready && { visibility: 'hidden' as const }) }}>
      <div className="fn-head">{M.h}<button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} title={T.read.closeEsc} onClick={onClose}><Icon n="x" c="icon-sm" /></button></div>
      <div ref={body} className="fn-body thin-scroll" tabIndex={0} role="region" aria-label={M.of(bareLook)}>
        {bad ? <p role="alert">{bad}</p> : list && !have ? (
          <div className="mean-get">
            <p><b>{M.names[lang]}</b></p>
            <p>{M.getSub(WEIGHS[lang])}</p>
            {err && err.lang !== other && <p className="mean-err" role="alert"><Icon n="circle-alert" c="icon-sm" /> {err.text}</p>}
            <button className="btn btn-sm btn-primary" disabled={!!getting} onClick={() => getDictionary(lang)}>{getting ? <Arc sm /> : <Icon n="download" c="icon-sm" />} {getting ? M.getting : M.get}</button>
          </div>
        ) : !hits ? null : !hits.length ? (
          <><p><b>{M.none(bareLook)}</b></p><p className="muted">{M.noneSub}</p></>
        ) : hits.map((h, k) => formOf(h, hits[k + 1]) ? null : (
          <section key={h.word} className="mean" aria-label={h.word}>
            <h3>{h.entries[0].w && h.entries.every((e) => e.w === h.entries[0].w) ? h.entries[0].w : h.word}{said(h) && <small>{said(h)}</small>}</h3>
            {formOf(hits[k - 1], h) && <p className="mean-f"><b>{hits[k - 1].word}</b>: {seen(hits[k - 1])[0].g[0][0]}</p>}
            {seen(h).map((e, i) => (
              <Fragment key={i}>
                <p className="mean-p">{named(M.kinds, e.p)}</p>
                {LANG === 'pt' && e.t && <p className="mean-t">{e.t.join(', ')}</p>}
                <ol className={e.g.length === 1 ? 'one' : undefined}>{e.g.map(([g, ...tags], k) => <li key={k}>{tags.length > 0 && <i>{tags.map((x) => named(M.tags, x)).join(', ')} </i>}{g}{e.x?.filter(([at]) => at === k).map(([, use]) => <q key={use}>{use}</q>)}</li>)}</ol>
                {e.o && <p className="mean-o"><b>{M.origin}</b> {e.o}</p>}
              </Fragment>
            ))}
            {sayings(h) && (
              <>
                <p className="mean-p">{M.sayings}</p>
                <dl>{sayings(h)!.map(([say, means, from]) => <Fragment key={say}><dt>{say}</dt><dd>{means}{from && <small>{from}</small>}</dd></Fragment>)}</dl>
              </>
            )}
          </section>
        ))}
      </div>
      {hits && hits.length > 0 && <div className="mean-foot"><button className="btn btn-ghost btn-sm" onClick={() => api.openLink(`https://${lang}.wiktionary.org/wiki/${encodeURIComponent(source.replace(/ /g, '_'))}`).catch(() => {})}><Icon n="external-link" c="icon-sm" /> {M.source[0]}</button><small>{M.source[1]}</small></div>}
    </div>
  );
}
