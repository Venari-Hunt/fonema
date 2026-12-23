/** An error as the screen shows it: what happened and what to do, with the raw text kept aside for a hover title. */
export type Plain = { text: string; detail: string; offline: boolean };

// Windows writes its messages in the PC's language, but Rust always adds "(os error N)", so the number decides
const CAUSES: [RegExp, string][] = [
  [/os error (112|39)\b|no space left/i, 'The disk is full. Free some space, then try again.'],
  [/os error (5|19)\b|permission denied/i, 'Windows didn’t let Fonema use that file or folder. Check that it isn’t read-only, then try again.'],
  [/os error (32|33)\b/i, 'Another program is using that file. Close it, then try again.'],
  [/os error (2|3|15|21|53|67)\b/i, 'The file or folder isn’t there anymore. If it is on a USB or network drive, connect it, then try again.'],
  [/out of (graphics |gpu )?memory|outofmemory/i, 'The graphics card probably ran out of memory. Close games and other heavy apps, then try again.'],
  [/error sending request|dns error|failed to resolve|could not resolve/i, 'Fonema couldn’t reach the internet. Check the connection, then try again.'],
  [/^The transcription engine failed to load/, 'The transcription engine didn’t start. Use Repair in Settings › Setup, then try again.'],
];
/** What only a program would say. */
const RAW = /os error|errno|winerror|traceback|exception|panicked|line \d+ column|\w+error\b|::|[{}<>]|0x[0-9a-f]/i;

export function plain(e: unknown): Plain {
  const all = (e instanceof Error ? e.message : String(e)).trim();
  const [first, ...rest] = all.split('\n');
  const offline = first.startsWith('This PC is offline');
  const cause = CAUSES.find(([re]) => re.test(all))?.[1];
  if (!cause && !RAW.test(first)) return { text: first || 'Something went wrong. Try again.', detail: rest.join('\n').trim(), offline };
  // "Couldn’t copy the file: <raw>" already says what failed
  const lead = /^(Couldn’t [^:]+): /.exec(first)?.[1];
  return { text: [lead && `${lead}.`, cause ?? (lead ? 'Try again.' : 'Something went wrong. Try again.')].filter(Boolean).join(' '), detail: all, offline };
}
