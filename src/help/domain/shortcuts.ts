/** Every key Fonema answers to, for the sheet. A new key in the code goes in here too. Each key: [what it does, ...ways to press it]. */
export type Shortcut = [string, ...string[][]];
export const SHORTCUTS: [string, Shortcut[]][] = [
  ['Everywhere', [['This list', ['?'], ['Ctrl', '/']], ['Full screen, in and out', ['F11']], ['Close what is on top', ['Esc']]]],
  ['Reader', [['Play or pause', ['Space']], ['Find in the book', ['Ctrl', 'F']], ['Go to the first match', ['Enter']], ['Bigger or smaller text', ['Ctrl', '+'], ['Ctrl', '−']], ['Read from bed: big text, on and off', ['B']], ['Menu of the line you are on', ['Shift', 'F10']], ['Highlight the sentence you hear, or the selected words', ['H']], ['Pick a label while its bar is open', ['1'], ['9']]]],
  ['Library', [['Find a book, or paste a link', ['Ctrl', 'K']], ['Add the link you pasted', ['Enter']]]],
  ['On the progress line', [['Back or forward 5 seconds', ['←'], ['→']], ['Back or forward 1 minute', ['PgDn'], ['PgUp']], ['Start or end of the book', ['Home'], ['End']]]],
  ['In Fix sync', [['Mark the word as you hear it', ['Space']], ['Nudge earlier or later', ['['], [']']]]],
];
