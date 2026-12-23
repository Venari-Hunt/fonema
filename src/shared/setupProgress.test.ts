import { expect, it } from 'vitest';
import { setupPercent, type PartState } from './setupProgress';

const p = (part: string, state: PartState['state'], note = ''): PartState => ({ part, state, note });

it('adds up every part by its size', () => {
  expect(setupPercent([p('ytdlp', 'done'), p('ffmpeg', 'done'), p('engine', 'done'), p('models', 'working', '2.4 of about 4.8 GB')])).toBe(66);
  expect(setupPercent([p('ytdlp', 'working'), p('ffmpeg', 'working'), p('engine', 'working'), p('models', 'working')])).toBe(0);
});
it('leaves out what this PC can’t use', () => {
  expect(setupPercent([p('ytdlp', 'done'), p('ffmpeg', 'done'), p('engine', 'skipped'), p('models', 'skipped')])).toBe(100);
});
