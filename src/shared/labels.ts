import { useSyncExternalStore } from 'react';
import { T } from '../text';
import { api } from './api';
import { isPhone } from './phone';

/** A label the reader made for marks: their own meaning on a color. color = one of the app's tones, or a picked #hex. */
export type Label = { id: string; name: string; color: string };
export type Labels = { list: Label[]; last: string };

/** The app's own tones: each page color has its own version of them. */
const TONES = ['warning', 'positive', 'info', 'negative', 'violet', 'teal'];
/** Five colors to start with and no names: what a color means is personal (a reader's feedback, 2026-12-22). */
export const START: Labels = { list: TONES.slice(0, 5).map((color, i) => ({ id: `l${i + 1}`, name: '', color })), last: 'l1' };

const HEX = /^#[0-9a-f]{6}$/i;
const usable = (l: unknown): l is Label => {
  const x = l as Label;
  // the id is part of a CSS variable's name
  return !!x && /^[a-z0-9]+$/i.test(x.id) && typeof x.name === 'string' && typeof x.color === 'string' && (HEX.test(x.color) || TONES.includes(x.color));
};

/** Labels as saved, or the starting five when nothing usable was saved. An empty list is the reader's choice and stays. */
export function cleanLabels(raw: unknown): Labels {
  const r = raw as Partial<Labels> | null;
  if (!r || !Array.isArray(r.list)) return START;
  const list = r.list.filter(usable).map(({ id, name, color }) => ({ id, name, color }));
  if (r.list.length && !list.length) return START;
  return { list, last: list.some((l) => l.id === r.last) ? r.last! : list[0]?.id ?? '' };
}

export const nameOf = (l: Label | undefined) => (l ? l.name.trim() || T.labels.tones[l.color] || T.labels.custom : T.labels.none);
/** A label's color anywhere inside .app (labelVars puts them there); a label removed since shows the accent. */
export const toneOf = (id: string) => (id ? `var(--mk-${id}, var(--color-accent))` : 'var(--color-accent)');
export const labelVars = (list: Label[]) => Object.fromEntries(list.map((l) => [`--mk-${l.id}`, HEX.test(l.color) ? l.color : `var(--color-${l.color})`]));

let labels: Labels = START;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

/** The labels are the PC's (docs/phone.md); which one was used last is each device's own. */
const LAST = 'fonema-label';
export function initLabels(saved: unknown) {
  labels = cleanLabels(saved);
  const last = isPhone && localStorage.getItem(LAST);
  if (last && labels.list.some((l) => l.id === last)) labels = { ...labels, last };
  tell();
}
// typing a name or dragging in the color picker changes a label many times a second: saved once it rests
let wait: ReturnType<typeof setTimeout> | undefined;
export function setLabels(next: Labels) {
  labels = next;
  tell();
  clearTimeout(wait);
  wait = setTimeout(() => { api.saveLabels(labels).catch(() => {}); }, 300);
}
/** A new label without a name, in the first of the app's colors no label has. Its id is never used again: a removed
 * label's marks must not turn up under a later one. */
export function addLabel(): Label {
  const { list, last } = labels, free = TONES.find((t) => !list.some((l) => l.color === t)) ?? TONES[list.length % TONES.length];
  const l = { id: `n${Date.now().toString(36)}${list.length}`, name: '', color: free };
  setLabels({ list: [...list, l], last: last || l.id });
  return l;
}
export const editLabel = (id: string, patch: Partial<Pick<Label, 'name' | 'color'>>) => setLabels({ ...labels, list: labels.list.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
/** Marks keep the id of the label they had, so putting it back (the returned Undo) gives them their color again. */
export function removeLabel(id: string): () => void {
  const at = labels.list.findIndex((l) => l.id === id), gone = labels.list[at], wasLast = labels.last === id;
  if (!gone) return () => {};
  const list = labels.list.filter((l) => l.id !== id);
  setLabels({ list, last: wasLast ? list[0]?.id ?? '' : labels.last });
  return () => {
    if (labels.list.some((l) => l.id === id)) return;
    setLabels({ list: labels.list.toSpliced(at, 0, gone), last: wasLast ? id : labels.last });
  };
}
/** Labels from a settings file: the file's win, and labels only this PC has stay, since marks here may wear them. */
export const joinLabels = (mine: Labels, file: Labels): Labels => ({ list: [...file.list, ...mine.list.filter((l) => !file.list.some((x) => x.id === l.id))], last: file.last || mine.last });
export const setLast = (id: string) => {
  if (id === labels.last) return;
  if (!isPhone) { setLabels({ ...labels, last: id }); return; }
  localStorage.setItem(LAST, id);
  labels = { ...labels, last: id };
  tell();
};
export const getLabels = () => labels;
export const useLabels = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => labels);
