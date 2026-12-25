import { useState } from 'react';
import changelog from '../../CHANGELOG.md?raw';
import { Icon } from '../shared/ui';
import { T } from '../text';
import { longDate, parseChangelog, visibleNews } from './domain/changelog';

const NEWS = parseChangelog(changelog);

/** Help › What's new: CHANGELOG.md, the newest five lines first, then day by day. */
export function WhatsNew() {
  const [opened, setOpened] = useState(0);
  const { days, more } = visibleNews(NEWS, opened);
  return (
    <>
      {T.help.inEnglish && <p className="hp-note">{T.help.inEnglish}</p>}
      <div className="list">
        {days.map((d) => (
          <div key={d.date} style={{ display: 'contents' }}>
            <h3 className="hp-day">{longDate(d.date)}</h3>
            {d.items.map((it, i) => (
              <details key={i} className="hp-new">
                <summary className="hp-sum"><span><b>{it.lead}</b><span className="hp-cut">{it.rest}</span></span><Icon n="chevron-down" c="icon-sm" /></summary>
                <p>{it.rest}</p>
              </details>
            ))}
          </div>
        ))}
      </div>
      <div className="hp-foot">{more && <button className="btn btn-ghost btn-sm" onClick={() => setOpened(opened + 1)}><Icon n="history" c="icon-sm" /> {T.help.showDay(more.count, longDate(more.date))}</button>}</div>
    </>
  );
}
