import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/geist-mono';
import { App } from './App';
import './styles.css';

// Apply the saved theme before the first paint so there is no flash.
try {
  const saved = localStorage.getItem('gateway.theme');
  if (saved === 'dark' || saved === 'light') document.documentElement.dataset.theme = saved;
  else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    document.documentElement.dataset.theme = 'dark';
  }
} catch {
  /* no storage access */
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
