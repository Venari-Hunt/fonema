import { useSyncExternalStore } from 'react';
import { api } from './api';

/** A label the reader made for marks: their own meaning on a color. color = one of the app's tones, or a picked #hex. */
export type Label = { id: string; name: string; color: string };
export type Labels = { list: Label[]; last: string };

/** The app's own tones: each page color has its own version of them. */
const TONES: [tone: string, name: string][] = [['warning', 'Orange'], ['positive', 'Green'], ['info', 'Blue'], ['negative', 'Red'], ['violet', 'Violet'], ['teal', 'Teal']];
/** Five colors to start with and no names: what a color means is personal (a reader's feedback, 2026-12-22). */
export const START: Labels = { list: TONES.slice(0, 5).map(([color], i) => ({ id: `l${i + 1}`, name: '', color })), last: 'l1' };

const HEX = /^#[0-9a-f]{6}$/i;
const usable = (l: unknown): l is Label => {
  const x = l as Label;
  // the id is part of a CSS variable's name
  return !!x && /^[a-z0-9]+$/i.test(x.id) && typeof x.name === 'string' && typeof x.color === 'string' && (HEX.test(x.color) || TONES.some(([t]) => t === x.color));
};

/** Labels as saved, or the starting five when nothing usable was saved. An empty list is the reader's choice and stays. */
export function cleanLabels(raw: unknown): Labels {
  const r = raw as Partial<Labels> | null;
  if (!r || !Array.isArray(r.list)) return START;
  const list = r.list.filter(usable).map(({ id, name, color }) => ({ id, name, color }));
  if (r.list.length && !list.length) return START;
  return { list, last: list.some((l) => l.id === r.last) ? r.last! : list[0]?.id ?? '' };
}

export const nameOf = (l: Label | undefined) => (l ? l.name.trim() || TONES.find(([t]) => t === l.color)?.[1] || 'Custom color' : 'No label');
/** A label's color anywhere inside .app (labelVars puts them there); a label removed since shows the accent. */
export const toneOf = (id: string) => (id ? `var(--mk-${id}, var(--color-accent))` : 'var(--color-accent)');
export const labelVars = (list: Label[]) => Object.fromEntries(list.map((l) => [`--mk-${l.id}`, HEX.test(l.color) ? l.color : `var(--color-${l.color})`]));

let labels: Labels = START;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

export function initLabels(saved: unknown) { labels = cleanLabels(saved); tell(); }
export function setLabels(next: Labels) {
  labels = next;
  tell();
  api.saveLabels(next).catch(() => {});
}
export const setLast = (id: string) => { if (id !== labels.last) setLabels({ ...labels, last: id }); };
export const getLabels = () => labels;
export const useLabels = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => labels);
