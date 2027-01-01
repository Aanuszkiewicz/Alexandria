import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { api } from './services/tauri';
import { initTheme } from './lib/theme';
import { initZoom } from './lib/zoom';
import 'katex/dist/katex.min.css';
import './index.css';

initTheme();
initZoom();

// A file dropped outside a drop zone would otherwise replace the app with that file.
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
}

window.addEventListener('error', (e) => api.logUiError(e.message));
window.addEventListener('unhandledrejection', (e) => api.logUiError(`Unhandled: ${e.reason?.message ?? e.reason}`));

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
