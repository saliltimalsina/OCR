'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  applyTheme, getServerSnapshot, getSnapshot, setStoredTheme, subscribe, type ThemeChoice,
} from './store';

interface Ctx {
  /** What the user chose: `system`, `light` or `dark`. */
  theme: ThemeChoice;
  setTheme: (next: ThemeChoice) => void;
}

const ThemeContext = createContext<Ctx | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // Syncing an attribute onto the DOM is what effects are for. The stylesheet selects its
  // whole palette off `data-theme`, so this is load-bearing rather than cosmetic.
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  /**
   * Keep the browser chrome in step.
   *
   * `theme-color` is set statically in the viewport export to the light ground, which leaves a
   * pale status bar sitting above a dark page on iOS. Following the resolved theme is a small
   * detail that is very visible when it is wrong.
   */
  useEffect(() => {
    const resolved =
      theme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
        : theme;

    // Must track --paper-100 in both themes; the dark value here had drifted
    // from the palette's #0A0A0B and was tinting the browser chrome brown.
    const ground = resolved === 'dark' ? '#0A0A0B' : '#F7F7F5';
    let tag = document.querySelector('meta[name="theme-color"]');
    if (!tag) {
      tag = document.createElement('meta');
      tag.setAttribute('name', 'theme-color');
      document.head.appendChild(tag);
    }
    tag.setAttribute('content', ground);
  }, [theme]);

  /**
   * When following the device, react to the device changing.
   *
   * Without this a phone switching to dark at sunset leaves the app in whatever it was when
   * the tab opened — the one behaviour `system` explicitly promises not to do.
   */
  useEffect(() => {
    if (theme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = useCallback((next: ThemeChoice) => setStoredTheme(next), []);
  const value = useMemo<Ctx>(() => ({ theme, setTheme }), [theme, setTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Ctx {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
