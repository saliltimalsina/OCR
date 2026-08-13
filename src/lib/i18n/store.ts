/**
 * Locale as an external store.
 *
 * The saved locale lives in localStorage, which is not available while rendering
 * on the server. Reading it in an effect and calling setState would cause a
 * cascading render, so it is modelled as an external store instead and consumed
 * with useSyncExternalStore — React then reconciles the server snapshot ('ne')
 * with the client's real value without a hydration warning.
 *
 * The `storage` event only fires in *other* tabs, so writes also notify local
 * subscribers directly. That keeps two open tabs in step.
 */

import type { Locale } from './dict';

const STORAGE_KEY = 'bill.locale';

/** Nepali, not English. The default should match most users, not most developers. */
export const DEFAULT_LOCALE: Locale = 'ne';

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function getSnapshot(): Locale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'ne' || saved === 'en' ? saved : DEFAULT_LOCALE;
  } catch {
    // Private browsing can throw on access rather than returning null.
    return DEFAULT_LOCALE;
  }
}

export function getServerSnapshot(): Locale {
  return DEFAULT_LOCALE;
}

export function setStoredLocale(next: Locale): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Preference simply won't persist. Not worth failing the interaction over.
  }
  emit();
}
