import { LANG } from '../../text';

export type NewsItem = { lead: string; rest: string };
export type NewsDay = { date: string; items: NewsItem[] };

/**
 * CHANGELOG.md as Help shows it: a day per "## <date>", an item per "- ". The lead is what stands before the first ": "
 * or ". "; lines starting "- Internal: " are for people working on Fonema and stay out.
 */
export function parseChangelog(md: string): NewsDay[] {
  return md.split(/^## /m).slice(1).map((part) => {
    const [date, ...lines] = part.split(/\r?\n/);
    const items = lines.filter((l) => l.startsWith('- ') && !l.startsWith('- Internal: ')).map((l) => {
      const m = /^(.+?)(?:: |\. )(.+)$/.exec(l.slice(2));
      return m ? { lead: m[1], rest: m[2][0].toUpperCase() + m[2].slice(1) } : { lead: l.slice(2), rest: '' };
    });
    return { date: date.trim(), items };
  }).filter((d) => d.items.length);
}

export const FIRST = 5;

/** What shows after `opened` presses of Show older (0: the newest five; n: the newest n days, whole), and what the next press brings. */
export function visibleNews(all: NewsDay[], opened: number): { days: NewsDay[]; more: { date: string; count: number } | null } {
  if (!all.length) return { days: [], more: null };
  // five or fewer on the newest day: that day is whole already, so the first press must bring the next one
  const step = opened + (all[0].items.length <= FIRST ? 1 : 0);
  const days = step ? all.slice(0, step) : [{ ...all[0], items: all[0].items.slice(0, FIRST) }];
  const next = all[step];
  return { days, more: next ? { date: next.date, count: step ? 0 : next.items.length } : null };
}

export const longDate = (iso: string) => {
  const d = new Date(`${iso}T12:00`);
  return isNaN(+d) ? iso : d.toLocaleDateString(LANG === 'pt' ? 'pt-BR' : 'en-US', { month: 'long', day: 'numeric', year: 'numeric' });
};
