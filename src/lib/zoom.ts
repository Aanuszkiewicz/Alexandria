import { useSyncExternalStore } from 'react';
import { api } from '../services/tauri';

/** Sizes for the whole window, in percent. */
export const ZOOM_LEVELS = [80, 90, 100, 110, 125, 150, 175];
const KEY = 'alexandria_zoom';
const listeners = new Set<() => void>();
let zoom = 100;

export function setZoom(percent: number) {
  zoom = ZOOM_LEVELS.includes(percent) ? percent : 100;
  localStorage.setItem(KEY, String(zoom));
  api.setZoom(zoom / 100).catch((e) => api.logUiError(`Zoom: ${e}`));
  listeners.forEach((l) => l());
}

/** One size up (1) or down (-1), stopping at the ends. */
export const stepZoom = (by: 1 | -1) => setZoom(ZOOM_LEVELS[ZOOM_LEVELS.indexOf(zoom) + by] ?? zoom);

/** Restore the saved size and listen for ⌘+, ⌘− and ⌘0. */
export function initZoom() {
  const saved = Number(localStorage.getItem(KEY));
  if (saved && saved !== 100) setZoom(saved);
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (e.key === '+' || e.key === '=') stepZoom(1);
    else if (e.key === '-' || e.key === '_') stepZoom(-1);
    else if (e.key === '0') setZoom(100);
    else return;
    e.preventDefault();
  });
}

export const useZoom = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => zoom);
