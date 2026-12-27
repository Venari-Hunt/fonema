/** MOCK: what Explain answers for two passages of the free test books, written by hand to show the screen. Not a model's words.
 * ?explain = the model is on the PC, =get it is not yet, =busy a book is being transcribed. */
const q = new URLSearchParams(location.search).get('explain');
export type ExplainState = 'get' | 'getting' | 'busy' | 'ready';
export const stateNow = (): ExplainState => (q === 'get' || q === 'busy' ? q : 'ready');

const SAID: [RegExp, string[]][] = [
  [/experience of women/i, [
    'Watson says he has met women in many countries and on three continents, and none of them had a face that showed so clearly a gentle, thoughtful person. “Promise” here means a sign of what someone is like, not something she said she would do.',
    'He has known many women, all over the world. Looking at this one, he is surer than ever before that she is kind and feels things deeply.',
  ]],
  [/derramava-se|acendia-se/i, [
    'Fora dali, mestre Romão é um homem quieto e triste. Quando rege a orquestra, ele muda: o corpo todo se anima, os olhos brilham e o sorriso aparece. “Era outro” quer dizer que ele parecia outra pessoa.',
    'A música dá vida a ele. Diante da orquestra, o homem calado se enche de energia, a ponto de parecer outra pessoa.',
  ]],
];
export const answerFor = (text: string, n: number) => { const s = SAID.find(([r]) => r.test(text))?.[1] ?? ['(Mock: only two passages have an answer, see src/dev/explain.ts.)']; return s[n % s.length]; };
