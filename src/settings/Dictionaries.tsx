import { dropDictionary, getDictionary, useDictionaries, WEIGHS } from '../shared/dictionary';
import { isPhone } from '../shared/phone';
import { LANG, T } from '../text';
import { Arc, Icon, Row } from '../shared/ui';

/** The offline dictionaries: which are on this PC, and what one more would download. */
export function Dictionaries() {
  const { list, getting, err } = useDictionaries(), M = T.meaning;
  return (list ?? []).map(({ lang, bytes }) => {
    const bad = err?.lang === lang ? err.text : '';
    return (
      <Row key={lang} title={M.names[lang]} sub={bad ? <span className="mean-err" role="alert"><Icon n="circle-alert" c="icon-sm" /> {bad}</span> : bytes ? (isPhone ? T.phone.dict : M.here)(Math.round(bytes / 1e6)) : M.setSub(WEIGHS[lang])}>
        {bytes ? <button className="btn btn-ghost btn-sm" aria-label={`${T.common.remove}: ${M.names[lang]}`} onClick={() => dropDictionary(lang)}><Icon n="trash-2" c="icon-sm" /> {T.common.remove}</button>
          : <button className="btn btn-sm" aria-label={`${M.get}: ${M.names[lang]}`} disabled={!!getting} onClick={() => getDictionary(lang)}>{getting === lang ? <Arc sm /> : <Icon n="download" c="icon-sm" />} {getting === lang ? M.getting : M.get}</button>}
      </Row>
    );
  }).sort((a) => (a.key === LANG ? -1 : 0));
}
