import { useState } from 'react';
import type { Settings } from '../shared/api';
import { getLook, patchLook, useLook } from '../shared/look';
import { Icon } from '../shared/ui';
import { defaultsOf, isDefault, valuesOf, type SectionId, type SectionValues } from './domain/sections';
import { T } from '../text';

/** A section's title with Reset, there only when something differs from the defaults; after it, the same button undoes it. */
export function SectionHead(p: { id: SectionId; title: string; note?: string; settings: Settings; defaults: Settings | null; set: (patch: Partial<Settings>) => void }) {
  const look = useLook();
  const [before, setBefore] = useState<SectionValues | null>(null);
  const put = (v: SectionValues) => {
    patchLook(v.look);
    if (Object.keys(v.set).length) p.set(v.set);
  };
  const clean = !p.defaults || isDefault(p.id, look, p.settings, p.defaults);
  const reset = () => { setBefore(valuesOf(p.id, getLook(), p.settings)); put(defaultsOf(p.id, p.defaults!)); };
  const undo = () => { put(before!); setBefore(null); };
  return (
    <div className="sec-head">
      <h3 className="sec-h">{p.title}{p.note && <> <span className="muted">{p.note}</span></>}</h3>
      {(!clean || before) && (
        <button className="btn btn-ghost btn-sm" onClick={clean ? undo : reset} aria-label={clean ? T.set.undoResetOf(p.title) : T.set.resetOf(p.title)}>
          <Icon n={clean ? 'undo-2' : 'refresh-cw'} c="icon-sm" /> {clean ? T.set.undoReset : T.set.reset}
        </button>
      )}
    </div>
  );
}
