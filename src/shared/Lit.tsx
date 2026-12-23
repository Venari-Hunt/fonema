import { foundAt } from './find';

/** What a find box matched, lit inside the text. */
export function Lit({ s, find }: { s: string; find: string }) {
  const at = foundAt(s, find);
  return at ? <>{s.slice(0, at[0])}<mark>{s.slice(at[0], at[1])}</mark>{s.slice(at[1])}</> : <>{s}</>;
}
