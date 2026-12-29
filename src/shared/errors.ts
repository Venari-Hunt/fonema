import { T } from '../text';
import { fromRust } from '../text/rust';

/** An error as the screen shows it: what happened and what to do, with the raw text kept aside for a hover title. */
export type Plain = { text: string; detail: string; offline: boolean; /** nothing for us to fix: a full disk, no internet, a file moved away */ yours: boolean; /** the first line as it came, in English: what code looks at */ said: string };
type Cause = keyof typeof T.errors;

// Windows writes its messages in the PC's language, but Rust always adds "(os error N)", so the number decides
const CAUSES: [RegExp, Cause][] = [
  [/os error (112|39)\b|no space left/i, 'disk'],
  [/os error (5|19)\b|permission denied/i, 'denied'],
  [/os error (32|33)\b/i, 'inUse'],
  [/os error (2|3|15|21|53|67)\b/i, 'gone'],
  [/out of (graphics |gpu )?memory|outofmemory/i, 'memory'],
  [/error sending request|dns error|failed to resolve|could not resolve/i, 'net'],
  [/^The transcription engine failed to load/, 'engine'],
];
/** What only a program would say. */
const RAW = /os error|errno|winerror|traceback|exception|panicked|line \d+ column|\w+error\b|::|[{}<>]|0x[0-9a-f]/i;

export function plain(e: unknown): Plain {
  const all = (e instanceof Error ? e.message : String(e)).trim();
  const [first, ...rest] = all.split('\n');
  const offline = first.startsWith('This PC is offline');
  const why = CAUSES.find(([re]) => re.test(all))?.[1];
  const cause = why && T.errors[why];
  const yours = offline || ['disk', 'net', 'inUse', 'gone'].includes(why ?? '');
  if (!cause && !RAW.test(first)) return { text: fromRust(first) || T.errors.unknown, detail: rest.join('\n').trim(), offline, yours, said: first };
  // "Couldn’t copy the file: <raw>" already says what failed
  const lead = /^(Couldn’t [^:]+): /.exec(first)?.[1];
  return { text: [lead && fromRust(`${lead}.`), cause ?? (lead ? T.errors.again : T.errors.unknown)].filter(Boolean).join(' '), detail: all, offline, yours, said: first };
}

/** An error as a bug report's first words: what the screen said, then the raw cause, its paths and links left out (they can hold a book's title). */
export function asReport(title: string, why: Plain): string {
  const cause = why.detail.split('\n').map((l) => l.trim()).filter(Boolean).at(-1)?.replace(/(?:\b[a-z]:|\b[a-z]+:\/)?[\\/][^\n"'”’>]*/gi, '…').slice(0, 200);
  return `${title}: ${why.text}\n${cause ? `(${cause})\n` : ''}`;
}
