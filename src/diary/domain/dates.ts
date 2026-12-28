import { LANG, T } from '../../text';
import { dayOf } from './diary';

const lang = () => (LANG === 'pt' ? 'pt-BR' : 'en-US');
const date = (secs: number, how: Intl.DateTimeFormatOptions) => new Date(secs * 1000).toLocaleDateString(lang(), how);

/** "Today", "Dec 27", and with its year when it is another one. */
export const dayName = (secs: number, now = Date.now() / 1000) => {
  const day = dayOf(secs), today = dayOf(now);
  return day === today ? T.diary.today : date(secs, { month: 'short', day: 'numeric', ...(day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) });
};

/** "Dec" */
export const monthName = (secs: number) => date(secs, { month: 'short' }).replace('.', '');

/** Half stars as a number of stars: 4.5, and with `one` always one decimal: 4.0. */
export const half = (grade: number, one = false) => (grade / 2).toLocaleString(lang(), { minimumFractionDigits: one ? 1 : 0 });
