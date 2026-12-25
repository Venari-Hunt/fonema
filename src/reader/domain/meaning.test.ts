import { describe, expect, it } from 'vitest';
import { bare, dictOf, keysOf, meaningOf, type Entry } from './meaning';

const words = (s: string) => s.split(' ').map((w) => ({ w }));

describe('dictOf', () => {
  it('takes the language picked for the book', () => {
    expect(dictOf('pt', [])).toBe('pt');
    expect(dictOf('en-US', [])).toBe('en');
    expect(dictOf('fr', words('the and of'))).toBeNull();
  });
  it('sees it in the words otherwise', () => {
    expect(dictOf('auto', words('Fabiano tinha uma faca e não sabia o que fazer com ela, mas não disse nada para os meninos'))).toBe('pt');
    expect(dictOf('auto', words('The whip scar rippled to his grin, and he was not the man that they had known'))).toBe('en');
    expect(dictOf('auto', words('El hombre que no quería ver los toros en la plaza con su hermano, pero lo hizo por él y las mujeres'))).toBeNull();
    expect(dictOf('auto', [])).toBeNull();
  });
});

describe('keysOf', () => {
  it('drops what stands around a word', () => {
    expect(bare('“Don’t,”')).toBe("don't");
    expect(keysOf('Fundeados.', 'pt')[0]).toBe('fundeados');
  });
  it('finds the word under its ending', () => {
    expect(keysOf('Baron’s', 'en')).toContain('baron');
    expect(keysOf('walkin’', 'en')).toContain('walking');
    expect(keysOf('fazê-lo', 'pt')).toContain('fazer');
    expect(keysOf('matá-las', 'pt')).toContain('matar');
    expect(keysOf('disse-lhe', 'pt')).toContain('disse');
    expect(keysOf('guarda-chuva', 'pt')[0]).toBe('guarda-chuva');
  });
});

describe('meaningOf', () => {
  const dict: Record<string, Entry[]> = {
    seca: [{ p: 'noun', g: [['período sem chuva']] }, { p: 'verb', g: [['terceira pessoa do verbo secar']], of: ['secar'] }],
    secar: [{ p: 'verb', g: [['tirar a água']] }],
    'dar pé': [{ p: 'verb', g: [['ter pouca profundidade']] }], dar: [{ p: 'verb', g: [['ceder']] }], pé: [{ p: 'noun', g: [['parte do corpo']] }],
  };
  const find = async (ws: string[]) => ws.filter((w) => dict[w]).map((w): [string, Entry[]] => [w, dict[w]]);
  const look = async (s: string) => (await meaningOf(s, 'pt', find)).map((h) => h.word);

  it('shows the word, then what it comes from', async () => { expect(await look('Seca,')).toEqual(['seca', 'secar']); });
  it('knows a phrase, else its words', async () => {
    expect(await look('dar pé')).toEqual(['dar pé']);
    expect(await look('dar seca')).toEqual(['dar', 'seca', 'secar']);
  });
  it('is empty for what it doesn’t have', async () => { expect(await look('Baleia')).toEqual([]); expect(await look('—')).toEqual([]); });
});
