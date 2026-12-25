import { isPhone } from '../../shared/phone';
import { T } from '../../text';

/** The message Help › Tell us makes: the owner's words, this PC, and the log's end. Nothing here sends anything. */
export type Report = { words: string; version: string; windows: string; gpu: string; log: string[] };

export const REPO = 'https://github.com/Venari-Hunt/fonema';
/** Where someone without a GitHub account writes (owner, 2026-12-23). A name, not a link: Discord has no link to a person by name. */
export const DISCORD = 'Venari_';
export const LOG_LINES = 50;
/** Windows hands a link of up to 2,048 characters to the browser; a longer one opens cut or not at all. */
export const MAX_LINK = 2000;
const TITLE = 70;

export const pcLine = (r: Report) => [`Fonema ${r.version}`, r.windows, isPhone ? '' : r.gpu ? `NVIDIA ${r.gpu}` : 'no NVIDIA card'].filter(Boolean).join(' · ');

export function messageText(r: Report): string {
  const log = r.log.length ? `\n\nLast log lines\n${r.log.join('\n')}` : '';
  return `${r.words.trim() || T.help.yourWords}\n\n${pcLine(r)}${log}`;
}

const title = (words: string) => {
  const line = words.trim().split('\n')[0].trim();
  return line.length > TITLE ? `${line.slice(0, TITLE).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…` : line;
};
// a lone half of a surrogate pair would make encodeURIComponent throw
const link = (t: string, body: string) => `${REPO}/issues/new?title=${encodeURIComponent(t.toWellFormed())}&body=${encodeURIComponent(body.toWellFormed()).replace(/'/g, '%27')}`.replace(/'/g, '%27');

/**
 * A new GitHub issue with the message filled in. The newest log lines go in as far as a link can hold them (`lines`);
 * when even the words are too long, `paste` says the message has to be copied and pasted there.
 */
export function issueLink(r: Report): { url: string; lines: number; paste: boolean } {
  const t = title(r.words), base = `${r.words.trim()}\n\n${pcLine(r)}`;
  for (let n = r.log.length; n >= 0; n--) {
    // in a code fence, or GitHub reads the log as Markdown
    const url = link(t, n ? `${base}\n\nLast log lines\n\`\`\`\n${r.log.slice(-n).join('\n')}\n\`\`\`` : base);
    if (url.length <= MAX_LINK) return { url, lines: n, paste: false };
  }
  return { url: link(t, T.help.pasteHere), lines: 0, paste: true };
}
