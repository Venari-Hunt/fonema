import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/components.css';
import './styles/mock.css';
import './styles/app.css';
import './styles/stark.css';
import './styles/intro.css';
import './styles/help.css';
import './styles/marks.css';
import './styles/ink.css';
import './styles/bookpage.css';
import './styles/said.css';
import './styles/voices.css';
import './styles/look.css';
import './styles/big.css';
import './styles/notes.css';
import './styles/edition.css';
import './styles/phone.css';
import sprite from './styles/sprite.svg?raw';
import { App } from './App';
import { startUpdates } from './shared/updates';
import { initFullscreen } from './shared/fullscreen';
import { api } from './shared/api';
import { isPhone } from './shared/phone';

// mock mode only (npm run mock); the line is dropped from real builds
if (import.meta.env.MODE === 'mock') await import('./dev/mock');

// a crash on this side goes to the log too (Help › Tell us), so a report can say what broke
// (the page's own address is cut from it: the log hides links, and with them the line numbers)
const crash = (e: unknown) => { api.logScreenError((e instanceof Error ? e.stack ?? e.message : String(e)).replaceAll(location.origin, '')).catch(() => {}); };
window.addEventListener('error', (e) => crash(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => crash(e.reason));

// the security policy (tauri.conf.json) refuses styles written in HTML: app.css takes the sheet out of the page instead
document.body.insertAdjacentHTML('afterbegin', sprite.replace(/ style="[^"]*"/, ''));
if (isPhone) document.documentElement.dataset.phone = 'on';
createRoot(document.getElementById('root')!).render(<App />);
// the phone has one window, always full, and gets new versions from a file
if (!isPhone) { startUpdates(); initFullscreen(); }
