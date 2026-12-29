import { getVersion } from '@tauri-apps/api/app';
import './bug-report.js';
import type { BugReportForm } from './bug-report';
import { api } from './api';
import { isPhone } from './phone';
import { T } from '../text';

type Where = keyof typeof T.bug.where;
const LOG_LINES = 50;

let where = (): string => 'other';
/** App tells which screen is open; a book's title never goes with a report. */
export function setBugPlace(f: () => string) { where = f; }
const place = () => {
  const s = where();
  const key = s === 'reader' ? document.querySelector<HTMLElement>('.s-reader')?.dataset.screen ?? s : s;
  return T.bug.where[key as Where] ?? T.bug.where.other;
};
const pc = async () => {
  if (isPhone) return navigator.userAgent.match(/Android [\d.]+/)?.[0] ?? 'Android';
  const [windows, gpu] = await Promise.all([api.windowsVersion().catch(() => ''), api.gpu().catch(() => '')]);
  return [windows, gpu ? `NVIDIA ${gpu}` : 'no NVIDIA card'].filter(Boolean).join(' · ');
};
// an icon by its shape: a <use> can't reach the page's sprite from inside the form's shadow root
const icon = (n: string) => {
  const s = document.getElementById(`i-${n}`);
  return `<svg class="icon" aria-hidden="true" viewBox="${s?.getAttribute('viewBox') ?? '0 0 256 256'}" fill="currentColor">${s?.innerHTML ?? ''}</svg>`;
};

/** One button that moves along from screen to screen, so what was typed, and the open form, outlive a change of screen. A new language builds it again. */
let made: { button: HTMLButtonElement; form: BugReportForm; words: typeof T } | null = null;
function bug() {
  if (made?.words === T) return made;
  made?.form.destroy();
  made?.button.remove();
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-ghost btn-icon bug-btn';
  button.title = T.bug.name;
  button.innerHTML = icon('bug');
  for (const [k, v] of [['label', T.bug.name], ['haspopup', 'dialog'], ['expanded', 'false']]) button.setAttribute(`aria-${k}`, v);
  const form = window.BugReport.attach({
    button, icon, place, app: 'fonema', version: getVersion, os: pc, sheet: isPhone, text: T.bug.form,
    log: () => api.recentLog(LOG_LINES).then((l) => l.join('\n'), () => ''),
    capture: isPhone ? null : async () => new Blob([await api.windowPicture()], { type: 'image/jpeg' }),
  });
  return (made = { button, form, words: T });
}

/** The bug button every one of our apps has (design system, bug-report.js). */
export const BugButton = () => <span className="bug-spot" ref={(spot) => { spot?.append(bug().button); }} />;
export const reportProblem = (words = '') => { void bug().form.open(words); };
