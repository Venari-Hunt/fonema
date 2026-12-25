import { T } from '../../text';

/** Every key Fonema answers to, for the sheet. A new key in the code goes in here too, and its words in T.help.sheet, in the
 * same order: the group's title first. Each key: the ways to press it; Space has a name of its own in every language. */
export type Shortcut = [string, ...string[][]];
const WAYS: [keyof typeof T.help.sheet, string[][][]][] = [
  ['any', [[['?'], ['Ctrl', '/']], [['F11']], [['Esc']]]],
  ['reader', [[['Space']], [['Ctrl', 'F']], [['Enter']], [['Ctrl', '+'], ['Ctrl', '−']], [['B']], [['Shift', 'F10']], [['H']], [['1–9']], [['D']]]],
  ['library', [[['Ctrl', 'K']], [['Enter']]]],
  ['line', [[['←'], ['→']], [['PgDn'], ['PgUp']], [['Home'], ['End']]]],
  ['sync', [[['Space']], [['['], [']']]]],
];
export const SHORTCUTS = (): [string, Shortcut[]][] => WAYS.map(([id, keys]) => {
  const [title, ...what] = T.help.sheet[id];
  return [title, keys.map((ways, i): Shortcut => [what[i], ...ways.map((w) => w.map((k) => (k === 'Space' ? T.help.space : k)))])];
});
