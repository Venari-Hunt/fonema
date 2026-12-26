const ASCII = /^[\x20-\x7e]*$/;
/** Without capitals and accents, and with the quotes and apostrophes of a keyboard. */
export const plainText = (s: string) => (ASCII.test(s) ? s : s.normalize('NFD').replace(/[\p{M}\u00ad]/gu, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')).toLowerCase();

/** Where `find` stands in `s`, as [from, to), ignoring capitals and accents; null when it doesn't. */
export function foundAt(s: string, find: string): [number, number] | null {
  const f = plainText(find.trim());
  if (!f) return null;
  // each letter of the plain text remembers the character it came from: "é" may be one character or two
  let flat = '';
  const from: number[] = [];
  for (let i = 0; i < s.length; i++) for (const c of plainText(s[i])) { flat += c; from.push(i); }
  const at = flat.indexOf(f);
  if (at < 0) return null;
  let to = from[at + f.length - 1] + 1;
  while (to < s.length && !plainText(s[to])) to++;
  return [from[at], to];
}
