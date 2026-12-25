/**
 * Every word the screens say, from one table per language (en.ts, pt.ts), picked in Settings › Window or by Windows' own
 * language. `T` is read while drawing, never kept in a constant outside a component, so a switch shows at once.
 */
import { en, type Text } from './en';
import { pt } from './pt';

export type Lang = 'en' | 'pt';
export type LangPick = 'auto' | Lang;

export let T: Text = en;
export let LANG: Lang = 'en';

/** 'auto' is the language of Windows, which WebView2 gives the page: Portuguese when it is, else English. */
export const langOf = (pick: LangPick, system: string): Lang => (pick === 'auto' ? (/^pt\b/i.test(system) ? 'pt' : 'en') : pick);

export function setLang(pick: LangPick) {
  LANG = langOf(pick, typeof navigator === 'undefined' ? 'en' : navigator.language);
  T = LANG === 'pt' ? pt : en;
  if (typeof document !== 'undefined') document.documentElement.lang = LANG === 'pt' ? 'pt-BR' : 'en';
}
