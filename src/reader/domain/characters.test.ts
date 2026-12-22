import { describe, expect, it } from 'vitest';
import { cast, mainVoice, quotes, speakers } from './characters';

const w = (s: string) => s.split(/\s+/).filter(Boolean);

describe('characters from quotes', () => {
  it('finds quote spans, one-word ones too', () => {
    const t = w('He looked up. “Come here,” she said. “Yes.” Then silence.');
    expect(quotes(t).map(([a, b]) => t.slice(a, b).join(' '))).toEqual(['“Come here,”', '“Yes.”']);
  });

  it('names who speaks: said Paul, Paul asked, asked the Duke', () => {
    const t = w('“We go now,” said Paul. Later Jessica asked, “Where?” “To Arrakis,” asked the Duke. “Fine,” he said.');
    expect(speakers(t, quotes(t))).toEqual(['Paul', 'Jessica', 'Duke', null]);
  });

  it('goes on with the same person after narration, and passes the turn quote to quote', () => {
    const t = w('“One,” said Paul. “Two,” said Jessica. “Three.” “Four.”');
    expect(speakers(t, quotes(t))).toEqual(['Paul', 'Jessica', 'Jessica', 'Paul']);
  });

  it('gives quotes to characters only where the main voice reads, and only names said twice', () => {
    const t = w('“Hi,” said Paul. “Hey,” said Paul. “Bye,” said Gurney.');
    const spk = t.map(() => 0);
    spk[0] = 1; // the first quote read by another real voice: kept as is
    const c = cast(t, spk, mainVoice(spk));
    expect(c.names).toEqual(['Paul']);
    expect(c.of[0]).toBe(-1);
    expect(c.of[3]).toBe(0);
    expect(c.of[6]).toBe(-1); // Gurney speaks once
  });

  it('joins two names of one person said together', () => {
    const t = w('Gurney Halleck came. Gurney Halleck sat. Gurney Halleck stood. “A,” said Gurney. “B,” said Gurney. “C,” said Halleck. “D,” said Halleck. “E,” said Gurney.');
    expect(cast(t, t.map(() => 0), 0).names).toEqual(['Gurney']);
  });
});
