'use client';

import {
  createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore,
} from 'react';
import { dict, type Key, type Locale } from './dict';
import {
  getServerSnapshot, getSnapshot, setStoredLocale, subscribe,
} from './store';
import { formatMoney } from '@/lib/rules/money';
import { adToBs, formatBs } from '@/lib/rules/bs-date';
import { toDevanagari } from '@/lib/rules/numerals';

interface Ctx {
  locale: Locale;
  setLocale: (next: Locale) => void;
  /** Translate a key. Both languages always exist — a missing one is a type error. */
  t: (key: Key) => string;
  /** Money, with South Asian lakh grouping in both languages. */
  money: (value: number) => string;
  /** A count, in the reader's numerals. */
  num: (value: number) => string;
  /**
   * A programme date, always Bikram Sambat — draw windows, publish dates and claim
   * deadlines are all BS. The one exception is the hand-off screen, which must
   * show AD because that is what the portal's form takes; use `formatAdForPortal`
   * directly there.
   */
  date: (value: Date) => string;
}

const I18nContext = createContext<Ctx | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // Syncing an attribute onto the DOM is what effects are for. The CSS selects
  // type metrics off html[lang], so this is load-bearing rather than cosmetic.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => setStoredLocale(next), []);

  const value = useMemo<Ctx>(() => ({
    locale,
    setLocale,
    t: (key) => dict[key][locale],
    money: (v) => formatMoney(v, locale),
    num: (v) => (locale === 'ne' ? toDevanagari(String(v)) : String(v)),
    date: (v) => formatBs(adToBs(v), locale),
  }), [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): Ctx {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
