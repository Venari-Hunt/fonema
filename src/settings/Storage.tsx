import { useEffect, useState } from 'react';
import { api, on, type CompressStatus, type Settings as S } from '../shared/api';
import { Row, Segmented, Toggle } from '../shared/ui';

const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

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
  const status = st.now ? `making ${st.now.title} smaller… ${Math.round(st.now.progress * 100)}%`
    : st.saved > 0 ? `saved ${size(st.saved)} so far` : 'each book once, after it is transcribed';
  return (
    <>
      <Row title="Smaller audio" sub={`About a third of the size, same words and timing · ${status}`}>
        <Toggle label="Smaller audio" on={p.settings.compressAudio} onChange={(v) => p.set({ compressAudio: v })} />
      </Row>
      <Row title="Audio quality" sub="For books made smaller from now on. Best 64 kbps, Balanced 48 kbps, Smallest 32 kbps">
        <Segmented label="Audio quality" value={String(p.settings.compressKbps)} options={[['64', 'Best'], ['48', 'Balanced'], ['32', 'Smallest']]} onChange={(v) => p.set({ compressKbps: Number(v) })} />
      </Row>
    </>
  );
}
