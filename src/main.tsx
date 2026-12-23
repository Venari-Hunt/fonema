import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/components.css';
import './styles/mock.css';
import './styles/app.css';
import './styles/stark.css';
import './styles/intro.css';
import sprite from './styles/sprite.svg?raw';
import { App } from './App';
import { startUpdates } from './shared/updates';
import { initFullscreen } from './shared/fullscreen';

// mock mode only (npm run mock); the line is dropped from real builds
if (import.meta.env.MODE === 'mock') await import('./dev/mock');

document.body.insertAdjacentHTML('afterbegin', sprite);
createRoot(document.getElementById('root')!).render(<App />);
startUpdates();
initFullscreen();
