'use client';

import { useEffect } from 'react';

/**
 * Register the service worker, and ask for a periodic win check if the browser
 * supports one.
 *
 * The win alert is the highest-value message in the product and the weakest thing
 * about shipping on the web. Periodic Background Sync gives Chrome/Android a free,
 * fully local check — the coupon never leaves the device. iOS has no equivalent, so
 * there the in-app state has to do the work on its own.
 *
 * Notification permission is deliberately *not* requested here. Asking on first load,
 * before anyone holds a coupon, is how you get denied permanently. The prize screen
 * asks once there is something worth being told about.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;

    let cancelled = false;

    navigator.serviceWorker
      .register('/sw.js')
      .then(async (registration) => {
        if (cancelled) return;

        const periodic = (
          registration as ServiceWorkerRegistration & {
            periodicSync?: {
              register: (tag: string, options: { minInterval: number }) => Promise<void>;
            };
          }
        ).periodicSync;

        if (!periodic || Notification.permission !== 'granted') return;

        try {
          // Results publish on the 1st and 16th, so a daily check is ample.
          await periodic.register('check-winners', { minInterval: 24 * 60 * 60 * 1000 });
        } catch {
          // Unsupported or not enough site engagement yet. The page still checks on open.
        }
      })
      .catch(() => {
        // A failed registration only costs offline support; the app still works.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
