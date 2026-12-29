import bugForm from '../shared/bug-report.js?raw';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { LANG, langOf, setLang, T } from '.';
import { en } from './en';
import { pt } from './pt';
import { fromRust, inPortuguese } from './rust';
import { plain } from '../shared/errors';

const SCREENS = import.meta.glob<string>('/src/**/*.tsx', { query: '?raw', import: 'default', eager: true });
const RUST = import.meta.glob<string>('/src-tauri/src/**/*.rs', { query: '?raw', import: 'default', eager: true });
afterEach(() => setLang('en'));

describe('language', () => {
  it('follows Windows until one is picked', () => {
    expect([langOf('auto', 'pt-BR'), langOf('auto', 'pt'), langOf('auto', 'en-US'), langOf('auto', 'de-DE')]).toEqual(['pt', 'pt', 'en', 'en']);
    expect([langOf('pt', 'en-US'), langOf('en', 'pt-BR')]).toEqual(['pt', 'en']);
  });
  it('switches the table everyone reads', () => {
    setLang('pt');
    expect([LANG, T.common.close]).toEqual(['pt', 'Fechar']);
    setLang('en');
    expect([LANG, T.common.close]).toEqual(['en', 'Close']);
  });
});

describe('tables', () => {
  /** every text of a table by its path; a function is called with stand-ins, so its fixed words show */
  const flat = (o: unknown, at = ''): [string, string][] =>
    typeof o === 'string' ? [[at, o]]
    : typeof o === 'function' ? flat((o as (...a: unknown[]) => unknown)(...at.endsWith('noPages') ? [['1', '9']] : Array(o.length).fill('2')), at)
    : Object.entries(o as object).flatMap(([k, v]) => flat(v, at ? `${at}.${k}` : k));
  // the bug form has its own English
  const noForm = (t: typeof en) => ({ ...t, bug: { ...t.bug, form: {} } });
  const a = new Map(flat(noForm(en))), b = new Map(flat(noForm(pt)));
  it('translate only words the bug form has', () => expect(Object.keys(pt.bug.form).filter((k) => !new RegExp(`[ {]${k}: `).test(bugForm.slice(bugForm.indexOf('const TEXT'), bugForm.indexOf('const PATHS'))))).toEqual([]));
  it('have the same texts', () => expect([...b.keys()]).toEqual([...a.keys()]));
  // empty in one and not in the other: only where a language has nothing to add
  it('leave none empty', () => expect([...a].filter(([k, v]) => !v !== !b.get(k)).map(([k]) => k)).toEqual(['help.inEnglish', 'intro.inPt', 'intro.inEn']));
  it('keep the spaces a text joins with', () => {
    const ends = (s: string) => [/^\s/.test(s), /\s$/.test(s)].join();
    expect([...a].filter(([k, v]) => v && b.get(k) && ends(v) !== ends(b.get(k)!)).map(([k]) => k)).toEqual([]);
  });
});

describe('screens', () => {
  // names and keys, the same in every language; HowTo and TryReading show pages of a book
  const SAME = /^(Fonema|English|Português( \(Brasil\))?|LibriVox|FSL 1\.1|Firefox|Edge|Chrome|CTRL [FK]|Esc|Enter|https:.*)$/i;
  it('say nothing that isn’t in the tables', () => {
    const found = Object.entries(SCREENS).flatMap(([f, src]) => {
      const texts: string[] = [];
      const walk = (n: ts.Node) => {
        if (ts.isJsxText(n)) texts.push(n.text.trim());
        if (ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer) && /^(aria-label|title|placeholder|alt|label|sub)$/.test(n.name.getText())) texts.push(n.initializer.text);
        ts.forEachChild(n, walk);
      };
      walk(ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
      return texts.filter((t) => /[A-Za-z]{2}/.test(t) && !SAME.test(t)).map((t) => `${f}: ${t}`);
    });
    expect(found.filter((x) => !/HowTo|TryReading/.test(x))).toEqual([]);
  });
});

describe('messages from Rust', () => {
  it('all have their Portuguese', () => {
    const missing = Object.entries(RUST).flatMap(([f, src]) => {
      const code = src.split(/#\[cfg\(test\)\]\s*(pub )?mod /)[0].replace(/^\s*\/\/.*$/gm, '');
      return [...code.matchAll(/(?<!\w)"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].split('\\n')[0].trim())
        // a sentence for people: capital or a filled-in name first, words, a full stop
        .filter((t) => /^(\{\w+\} is |[A-Z]|yt-dlp )[^<>]* [^<>]*(\.|\. \{\w*\})$/.test(t) && !inPortuguese(t)).map((t) => `${f}: ${t}`);
    });
    expect(missing).toEqual([]);
  });
  it('keep what Rust filled in', () => {
    setLang('pt');
    expect(fromRust('Part 2 of 12 is damaged. Try again to get it anew.')).toBe('A parte 2 de 12 está danificada. Tente de novo para baixar outra vez.');
    expect(fromRust('1.3 of about 2.1 GB')).toBe('1,3 de cerca de 2,1 GB');
    expect(fromRust('yt-dlp is missing and Fonema couldn’t get it. The download was damaged. Try again.')).toBe('Falta o yt-dlp e o Fonema não conseguiu baixar. O download veio danificado. Tente de novo.');
    expect(fromRust('Something no one translated.')).toBe('Something no one translated.');
  });
  it('are still understood by errors.ts', () => {
    setLang('pt');
    expect(plain('This PC is offline. Connect to the internet and try again.')).toMatchObject({ offline: true, text: 'Este PC está sem internet. Conecte e tente de novo.' });
    expect(plain('Couldn’t copy the file: The disk is full. (os error 112)').text).toBe('Não deu para copiar o arquivo. O disco está cheio. Libere espaço e tente de novo.');
  });
  it('stay as they are in English', () => expect(fromRust('No words there.')).toBe('No words there.'));
});
