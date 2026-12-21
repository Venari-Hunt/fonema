import { describe, expect, it } from 'vitest';
import { namesFor, suggestNames } from './names';
import { shape } from './shape';
import type { RawWord } from '../../shared/api';

let t = 0;
const say = (text: string, v: number): RawWord[] => text.split(' ').map((w) => { t += 0.4; return [w, t, t + 0.3, v]; });

describe('suggestNames', () => {
  it('gives the quoted voice the name the narrator says next to it', () => {
    t = 0;
    const raw = [
      ...say('Where is he?', 1), ...say('asked Jessica.', 0),
      ...say('The boy walked in.', 0),
      ...say('I told you to wait.', 1), ...say('Jessica said.', 0),
      ...say('I came anyway,', 2), ...say('replied Paul Atreides.', 0),
    ];
    const s = suggestNames(shape(raw).words);
    expect(namesFor(s, 1)).toEqual([{ name: 'Jessica', n: 2 }]);
    expect(s.get(2)?.[0]).toEqual({ name: 'Paul Atreides', n: 1 });
    expect(namesFor(s, 0)).toEqual([]);
  });

  it('reads Portuguese speech verbs', () => {
    t = 0;
    const raw = [...say('Não sei,', 1), ...say('disse Capitu.', 0), ...say('Vamos embora,', 1), ...say('respondeu Capitu.', 0)];
    expect(namesFor(suggestNames(shape(raw).words), 1)).toEqual([{ name: 'Capitu', n: 2 }]);
  });
});
