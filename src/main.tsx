import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { initPwaAutoUpdate } from './lib/pwaUpdate';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

// Keep the offline shell on system fonts. Load optional typefaces once online.
function loadWebFonts() {
  const fonts = document.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=Alexandria:wght@500;600;700;800&family=IBM+Plex+Mono:wght@500;600&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap';
  document.head.append(fonts);
}

if (navigator.onLine) loadWebFonts();
else window.addEventListener('online', loadWebFonts, { once: true });

initPwaAutoUpdate();
