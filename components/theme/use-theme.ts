'use client';

import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_THEME, THEME_KEY, isTheme, nextTheme, resolveTheme, type Theme } from './theme-core';

export type { Theme } from './theme-core';

function prefersLight(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-color-scheme: light)').matches;
}

// Site storage can be blocked (a SecurityError on touching localStorage at all)
// or full. The theme still has to work for the visit, as it does in the
// pre-paint script, so neither a read nor a write may throw.
function readStored(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

function store(theme: Theme) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Not saved: the choice lasts until the page is reloaded.
  }
}

function apply(theme: Theme) {
  const resolved = resolveTheme(theme, prefersLight());
  const root = document.documentElement;
  root.classList.remove('light', 'dark');
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
}

/**
 * Theme controller. Persists choice to localStorage and applies it to <html>.
 * Defaults to dark; 'system' tracks the OS preference live.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(DEFAULT_THEME);

  useEffect(() => {
    const stored = readStored();
    setThemeState(isTheme(stored) ? stored : DEFAULT_THEME);
  }, []);

  // Keep 'system' in sync with OS changes.
  useEffect(() => {
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const handler = () => apply('system');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  const setTheme = useCallback((next: Theme) => {
    store(next);
    apply(next);
    setThemeState(next);
  }, []);

  const toggle = useCallback(() => {
    setTheme(nextTheme(resolveTheme(theme, prefersLight())));
  }, [theme, setTheme]);

  return { theme, setTheme, toggle };
}
