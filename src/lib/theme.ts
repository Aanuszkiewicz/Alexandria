import { useCallback, useEffect, useState } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';
const KEY = 'alexandria_theme';

function systemPrefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
}

function apply(pref: ThemePref, animate: boolean) {
  const dark = pref === 'dark' || (pref === 'system' && systemPrefersDark());
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-transition');
    window.setTimeout(() => root.classList.remove('theme-transition'), 200);
  }
  root.classList.toggle('light', !dark);
}

/** Apply the saved theme before React renders, so there is no flash. */
export function initTheme() {
  apply((localStorage.getItem(KEY) as ThemePref) || 'system', false);
}

export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(() => (localStorage.getItem(KEY) as ThemePref) || 'system');
  const [isDark, setIsDark] = useState(() => !document.documentElement.classList.contains('light'));

  useEffect(() => {
    if (pref !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      apply('system', true);
      setIsDark(mq.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [pref]);

  const set = useCallback((next: ThemePref) => {
    localStorage.setItem(KEY, next);
    apply(next, true);
    setPref(next);
    setIsDark(!document.documentElement.classList.contains('light'));
  }, []);

  /** Flip between light and dark (leaving "system" once the user chooses). */
  const toggle = useCallback(() => {
    set(document.documentElement.classList.contains('light') ? 'dark' : 'light');
  }, [set]);

  return { pref, isDark, set, toggle };
}
