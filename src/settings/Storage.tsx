import { useEffect, useState } from 'react';
import { api, on, type CompressStatus, type Settings as S } from '../shared/api';
import { Row, Segmented, Toggle } from '../shared/ui';
import { size } from '../shared/format';
import { T } from '../text';

/** Smaller audio (owner, 2026-12-22: on by default; Dune's audio was 1.2 GB). The work happens in compress.rs. */
export function Storage(p: { settings: S; set: (patch: Partial<S>) => void }) {
  const [st, setSt] = useState<CompressStatus>({ now: null, saved: 0 });
  useEffect(() => {
    const read = () => api.compressStatus().then(setSt, () => {});
    read();
    // progress moves inside one file without events: a cheap local read every 2 s while Settings is open
    const t = setInterval(read, 2000);
    const off = on.compress(read);
    return () => { clearInterval(t); off.then((f) => f()); };
  }, []);
  const status = st.now ? T.set.making(st.now.title, Math.round(st.now.progress * 100))
    : st.saved > 0 ? T.set.savedSo(size(st.saved)) : T.set.eachOnce;
  return (
    <>
      <Row title={T.set.smaller[0]} sub={T.set.smaller[1] + status}>
        <Toggle label={T.set.smaller[0]} on={p.settings.compressAudio} onChange={(v) => p.set({ compressAudio: v })} />
      </Row>
      <Row title={T.set.quality[0]} sub={T.set.quality[1]}>
        <Segmented label={T.set.quality[0]} value={String(p.settings.compressKbps)} options={[['64', T.set.best], ['48', T.set.balanced], ['32', T.set.small], ['24', T.set.smallest]]} onChange={(v) => p.set({ compressKbps: Number(v) })} />
      </Row>
    </>
  );
}
