import type { W } from './shape';

// Speech verbs that tie a name to a quote: "…," said Holmes / Holmes asked / disse Capitu
const SAID = new Set([
  'said', 'says', 'asked', 'asks', 'replied', 'answered', 'cried', 'shouted', 'whispered', 'muttered', 'murmured', 'called',
  'added', 'exclaimed', 'continued', 'demanded', 'snapped', 'laughed', 'sighed', 'protested', 'insisted', 'observed', 'remarked',
  'disse', 'diz', 'perguntou', 'respondeu', 'gritou', 'murmurou', 'sussurrou', 'exclamou', 'continuou', 'acrescentou',
]);
const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}'’-]/gu, '');
// a capital that starts a sentence is not marked as a name by shape(); right before a speech verb it usually is one
const NOT = new Set(['he', 'she', 'i', 'it', 'they', 'we', 'you', 'the', 'then', 'and', 'but', 'so', 'ele', 'ela', 'eu', 'eles', 'elas', 'nós', 'você', 'então', 'e', 'mas']);
const nameish = (x: W) => x.nm || (/^[A-ZÀ-Þ]/.test(x.w) && !NOT.has(bare(x.w)));

/**
 * Names the text gives each voice. Reads every "said X" / "X said" and gives X to the voice that spoke the words around it,
 * skipping the voice that reads the attribution itself when another voice speaks next to it (a cast reading: the narrator
 * says "said Jessica" right after Jessica's line). Returns, per voice, its names by how often they were given.
 */
export function suggestNames(words: W[]): Map<number, { name: string; n: number }[]> {
  const votes = new Map<number, Map<string, number>>();
  const vote = (v: number, name: string) => {
    const m = votes.get(v) ?? new Map<string, number>();
    m.set(name, (m.get(name) ?? 0) + 1);
    votes.set(v, m);
  };
  // the name next to a speech verb: up to three name words right after it, or right before it
  const nameAt = (i: number): string | null => {
    const after: string[] = [];
    for (let k = i + 1; k < words.length && k <= i + 3 && words[k].nm && words[k].s === words[i].s; k++) after.push(words[k].w);
    if (after.length) return clean(after);
    const before: string[] = [];
    for (let k = i - 1; k >= 0 && k >= i - 3 && nameish(words[k]) && words[k].s === words[i].s; k--) before.unshift(words[k].w);
    return before.length ? clean(before) : null;
  };
  for (let i = 0; i < words.length; i++) {
    if (!SAID.has(bare(words[i].w))) continue;
    const name = nameAt(i);
    if (!name) continue;
    const reader = words[i].v;
    // the closest other voice within the sentence before or after the verb's sentence
    const s = words[i].s;
    let other = -1;
    for (let k = i - 1; k >= 0 && words[k].s >= s - 1; k--) if (words[k].v !== reader) { other = words[k].v; break; }
    if (other < 0) for (let k = i + 1; k < words.length && words[k].s <= s + 1; k++) if (words[k].v !== reader) { other = words[k].v; break; }
    if (other >= 0) vote(other, name);
  }
  const out = new Map<number, { name: string; n: number }[]>();
  for (const [v, m] of votes) out.set(v, [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n));
  return out;
}

const clean = (ws: string[]) => ws.map((w) => w.replace(/[^\p{L}'’-]+$/u, '').replace(/^[^\p{L}]+/u, '')).filter(Boolean).join(' ').replace(/['’]s$/, '');

/** The names worth offering for a voice: given at least twice, most given first, at most three. */
export function namesFor(s: Map<number, { name: string; n: number }[]>, v: number) {
  return (s.get(v) ?? []).filter((x) => x.n >= 2).slice(0, 3);
}
