/**
 * Theme as an external store, mirroring `lib/i18n/store.ts`.
 *
 * Three values, not two. `system` is a real preference and the most common one — a phone that
 * turns dark at sunset should take the app with it — and the stylesheet is already built for
 * three states: an explicit choice stamps `data-theme` on the root element, and `system`
 * stamps nothing so `prefers-color-scheme` decides. A two-way toggle would have no way to
 * express "follow the device" once the user had touched it.
 *
 * Modelled as an external store for the same reason locale is: localStorage cannot be read
 * while rendering on the server, and reading it in an effect to call setState causes a
 * cascading render. `useSyncExternalStore` reconciles the server snapshot with the client's
 * real value without a hydration warning.
 */

export type ThemeChoice = 'system' | 'light' | 'dark';

export const STORAGE_KEY = 'bill.theme';

/**
 * Follow the device until told otherwise.
 *
 * Also the honest server snapshot: the server cannot know the device's preference, so any
 * other default would be a guess that flashes when corrected.
 */
export const DEFAULT_THEME: ThemeChoice = 'system';

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Fires only in *other* tabs, so writes notify local subscribers directly as well.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function parse(value: string | null): ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system' ? value : DEFAULT_THEME;
}

export function getSnapshot(): ThemeChoice {
  try {
    return parse(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    // Private browsing can throw on access rather than returning null.
    return DEFAULT_THEME;
  }
}

export function getServerSnapshot(): ThemeChoice {
  return DEFAULT_THEME;
}

export function setStoredTheme(next: ThemeChoice): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The preference simply won't persist. Not worth failing the interaction over.
  }
  emit();
}

/**
 * Stamp or clear the attribute the stylesheet selects on.
 *
 * `system` must *remove* the attribute rather than set a value: the CSS guards its dark block
 * as `:root:not([data-theme="light"])` inside a `prefers-color-scheme` query, so an absent
 * attribute is what hands control back to the device.
 */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}
