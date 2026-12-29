import { expect, it } from 'vitest';
import js from './bug-report.js?raw';
import types from './bug-report.d.ts?raw';

// The form is made in the design system; the copy here is never changed by hand. Only checked on a PC that has both folders.
const made = import.meta.glob<string>('../../../Global Management/design-system/dist/tool/bug-report.{js,d.ts}', { query: '?raw', import: 'default', eager: true });
const same = (a: string, b: string) => a.replaceAll('\r\n', '\n') === b.replaceAll('\r\n', '\n');
for (const [at, text] of Object.entries(made)) it(`${at.split('/').at(-1)} is the design system’s, copied`, () => expect(same(text, at.endsWith('.js') ? js : types)).toBe(true));
it('the form is here', () => expect(js).toContain('window.BugReport'));
