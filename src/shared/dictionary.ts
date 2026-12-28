import { useEffect, useSyncExternalStore } from 'react';
import { api, type Dictionary } from './api';
import type { DictLang } from '../reader/domain/meaning';
import { plain } from './errors';

/** The offline dictionaries on this PC (docs/dictionary.md): one is downloaded when its first meaning is asked for. */
type State = { list: Dictionary[] | null; getting: DictLang | null; /** what went wrong, and with which one */ err: { lang: DictLang | null; text: string } | null };
let state: State = { list: null, getting: null, err: null };
const subs = new Set<() => void>();
const set = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach((f) => f()); };

/** What each download weighs, in MB. */
export const WEIGHS: Record<DictLang, number> = { pt: 11, en: 59 };

export function useDictionaries() {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
  useEffect(() => { if (!state.list) api.dictionaries().then((list) => set({ list }), (e) => set({ list: [], err: { lang: null, text: plain(e).text } })); }, []);
  return s;
}

export async function getDictionary(lang: DictLang) {
  if (state.getting) return;
  set({ getting: lang, err: null });
  try { set({ list: await api.getDictionary(lang), getting: null }); } catch (e) { set({ getting: null, err: { lang, text: plain(e).text } }); }
}

export async function dropDictionary(lang: DictLang) {
  try { set({ list: await api.dropDictionary(lang), err: null }); } catch (e) { set({ err: { lang, text: plain(e).text } }); }
}
