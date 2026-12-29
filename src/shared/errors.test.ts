import { describe, expect, it } from 'vitest';
import { asReport, plain } from './errors';

describe('plain', () => {
  it('leaves a message already in plain words alone', () => {
    const m = 'This video is private. Try another link, or download the audio yourself and pick it as a file.';
    expect(plain(m)).toEqual({ text: m, detail: '', offline: false, yours: false, said: m });
  });
  it('reads the Windows error number, whatever language the text is in', () => {
    const p = plain('Couldn’t copy the file: Espaço insuficiente no disco. (os error 112)');
    expect(p.text).toBe('Couldn’t copy the file. The disk is full. Free some space, then try again.');
    expect(p.detail).toContain('os error 112');
    expect(plain('Acesso negado. (os error 5)').text).toMatch(/^Windows didn’t let Fonema/);
    expect(plain('x (os error 53)').text).toMatch(/isn’t there anymore/);
  });
  it('never shows a raw text no rule knows', () => {
    for (const raw of ['expected value at line 1 column 1', 'task 12 panicked', 'RuntimeError: shape mismatch', "called `Result::unwrap()` on Err"]) {
      expect(plain(raw).text).toBe('Something went wrong. Try again.');
      expect(plain(raw).detail).toBe(raw);
    }
  });
  it('keeps the second line as the detail', () => {
    expect(plain('The download didn’t finish. Check the internet and try again.\ncurl: (6) Could not resolve host: x')).toMatchObject({ offline: false, detail: expect.stringContaining('curl') });
    expect(plain('Fonema couldn’t get the audio from this link. Try again.\n[x] y: Odd')).toEqual({ text: 'Fonema couldn’t get the audio from this link. Try again.', detail: '[x] y: Odd', offline: false, yours: false, said: 'Fonema couldn’t get the audio from this link. Try again.' });
  });
  it('knows offline', () => {
    expect(plain('This PC is offline. Connect to the internet and try again.').offline).toBe(true);
  });
  it('says what to do when the engine fails', () => {
    expect(plain('The transcription engine stopped (out of graphics memory?).').text).toMatch(/ran out of memory/);
    expect(plain("The transcription engine failed to load: No module named 'x'").text).toMatch(/Repair/);
  });
  it('takes Error objects and empty errors', () => {
    expect(plain(new Error('This isn’t a Fonema settings file.')).text).toBe('This isn’t a Fonema settings file.');
    expect(plain('').text).toBe('Something went wrong. Try again.');
  });
});

describe('asReport', () => {
  it('takes the last line of the cause, without paths or links', () => {
    const why = plain("Traceback (most recent call last):\n  File \"x.py\"\nFileNotFoundError: no such file: 'C:\\Users\\ana\\Books\\Dune.mp3'\n");
    expect(asReport('Transcribing stopped', why)).toBe("Transcribing stopped: Something went wrong. Try again.\n(FileNotFoundError: no such file: '…')\n");
    expect(asReport('X', plain('HTTPError: https://example.com/dune said 500'))).toContain('(HTTPError: …)');
  });
  it('has no second line for a message already in plain words', () => {
    expect(asReport('X', plain('The file has no sound in it.'))).toBe('X: The file has no sound in it.\n');
  });
  it('knows what we can do nothing about', () => {
    expect(['write failed (os error 112)', 'This PC is offline', 'error sending request'].map((e) => plain(e).yours)).toEqual([true, true, true]);
    expect(plain('CUDA out of memory').yours).toBe(false);
  });
});
