import { useMemo } from 'react';
import { setColor, useLook, type ColorKey } from '../shared/look';
import { contrast, currentColors } from '../shared/palette';
import { ColorPick, Row } from '../shared/ui';
import { T } from '../text';

/** Readable at 4.5:1 (WCAG AA for body text). */
const ratio = (fg: string, bg: string) => {
  const r = contrast(fg, bg);
  return T.set.ratio(r.toFixed(1), r < 4.5);
};

/** The Custom page's colors (owner, 2026-12-22: presets as defaults, "fully customize the appearance"). A preset shows
 *  its own colors here; changing one turns the page Custom from them. */
export function PageColors() {
  const l = useLook();
  // a preset's colors live in CSS: read them once it is on screen (apply() ran before this render)
  const shown = useMemo(() => (l.page === 'custom' ? l : { ...l, ...currentColors(), cAccent: l.cAccent }), [l]);
  const pick = (k: ColorKey, title: string, sub: string) => (
    <Row title={title} sub={sub}><ColorPick label={title} value={shown[k]} onChange={(v) => setColor(k, v)} /></Row>
  );
  return (
    <>
      {pick('cPage', T.set.cPage[0], T.set.cPage[1])}
      {pick('cPanel', T.set.cPanel[0], T.set.cPanel[1])}
      {pick('cText', T.set.cText, ratio(shown.cText, shown.cPage))}
      {pick('cMuted', T.set.cMuted, T.set.cMutedSub + ratio(shown.cMuted, shown.cPage))}
    </>
  );
}
