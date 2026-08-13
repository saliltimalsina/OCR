'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { LOCALES, type Key } from '@/lib/i18n/dict';
import { useCoupons, useProfileRecord } from '@/lib/store/hooks';

/**
 * Mobile chrome.
 *
 * The desktop left rail is hidden below `xl` — a vertical nav column dumped above
 * the content pushes everything below the fold. Instead: a compact header, and a
 * bottom tab bar with Scan raised in the middle, which is how the mobile mockup
 * has it.
 */

const TABS: Array<{ key: Key; href: string; icon: React.ReactNode }> = [
  {
    key: 'navHome',
    href: '/',
    icon: <path d="M3 10.5 12 3l9 7.5M5.5 9.5V20h13V9.5" strokeLinecap="round" strokeLinejoin="round" />,
  },
  {
    key: 'navBills',
    href: '/bills',
    icon: (
      <>
        <rect x="4.5" y="3.5" width="15" height="17" rx="2.5" />
        <path d="M8.5 9h7M8.5 13h7M8.5 17h4" strokeLinecap="round" />
      </>
    ),
  },
  {
    key: 'navPrizes',
    href: '/prizes',
    icon: (
      <>
        <path d="M3.5 8.5h17v3a2 2 0 0 0 0 4v3h-17v-3a2 2 0 0 0 0-4z" strokeLinejoin="round" />
        <path d="M9 12.5h6" strokeLinecap="round" />
      </>
    ),
  },
  {
    key: 'navAnalysis',
    href: '/analysis',
    icon: <path d="M5 19V11M10 19V6M15 19v-5M20 19v-9" strokeLinecap="round" />,
  },
];

export function MobileHeader() {
  const { t, locale, setLocale } = useI18n();
  const { data: profile } = useProfileRecord();
  const other = LOCALES.find((code) => code !== locale) ?? 'en';

  return (
    <header className="flex items-center gap-2.5 px-5 pt-5 xl:hidden">
      <svg viewBox="0 0 32 32" className="size-7 shrink-0 text-crimson-500" aria-hidden="true">
        <g fill="currentColor">
          <path d="M16 2l7 4H9z" />
          <path d="M5 9h22l-3 3H8z" opacity=".85" />
          <path d="M8 14h16l-2 3H10z" opacity=".7" />
          <rect x="11" y="18" width="10" height="11" rx="1" opacity=".9" />
          <rect x="14" y="21" width="4" height="8" fill="#FFFFFF" />
        </g>
      </svg>

      <div className="min-w-0 flex-1">
        <p lang="en" className="text-xl leading-none font-bold tracking-tight text-blue-600">
          Bill
        </p>
        <p className="truncate text-xs text-ink-500">{t('tagline')}</p>
      </div>

      {/* A single toggle showing the language you'd switch *to*. A two-button
          group plus bell plus avatar overflows a 390px viewport, and an
          overflowing header silently widens the whole page. */}
      <button
        type="button"
        onClick={() => setLocale(other)}
        className="shrink-0 rounded-pill border border-paper-300 bg-paper-0 px-2.5 py-1.5 text-xs font-semibold text-ink-700"
      >
        <span lang={other}>{other === 'ne' ? 'नेपाली' : 'EN'}</span>
      </button>

      <Link
        href="/settings"
        aria-label={t('settingsTitle')}
        className="grid size-9 shrink-0 place-items-center rounded-pill border border-paper-200 bg-paper-50 text-xs font-semibold text-ink-700"
      >
        {/* Same fix as the desktop top bar, which I had claimed covered "everywhere": with no
            accounts there is usually no name, and a filled disc with a middle dot in it reads
            as a broken avatar rather than an empty one. */}
        {initialsOf(profile?.name ?? '') || (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
               className="size-4" aria-hidden="true">
            <circle cx="12" cy="8.5" r="3.5" />
            <path d="M5 20c0-3.6 3.1-5.5 7-5.5s7 1.9 7 5.5" strokeLinecap="round" />
          </svg>
        )}
      </Link>
    </header>
  );
}

export function BottomNav({ current = '/' }: { current?: string }) {
  const { t } = useI18n();

  return (
    <nav
      aria-label={t('navHome')}
      className="fixed inset-x-0 bottom-0 z-20 flex items-end justify-around border-t border-paper-200 bg-paper-0/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur xl:hidden"
    >
      {TABS.slice(0, 2).map((tab) => (
        <Tab key={tab.key} tab={tab} current={current} />
      ))}

      {/* Scan sits raised in the middle — the one action that must always be one tap away. */}
      <Link
        href="/scan"
        className="-mt-6 flex w-20 shrink-0 flex-col items-center gap-1"
      >
        <span className="grid size-14 place-items-center rounded-pill bg-crimson-500 text-white shadow-high">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
               className="size-6" aria-hidden="true">
            <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1-1.8h6.6l1 1.8h1.2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" strokeLinejoin="round" />
            <circle cx="12" cy="12.5" r="3.5" />
          </svg>
        </span>
        <span className="text-center text-[10px] leading-tight font-semibold text-crimson-500">
          {t('scanCta')}
        </span>
      </Link>

      {TABS.slice(2).map((tab) => (
        <Tab key={tab.key} tab={tab} current={current} />
      ))}
    </nav>
  );
}

function Tab({
  tab,
  current,
}: {
  tab: (typeof TABS)[number];
  current: string;
}) {
  const { t } = useI18n();
  const { data: coupons } = useCoupons();
  const active = tab.href === current;
  const unclaimedWins =
    tab.href === '/prizes'
      ? (coupons ?? []).filter((c) => c.wonDrawId && !c.claimed).length
      : 0;

  return (
    <Link
      href={tab.href}
      aria-current={active ? 'page' : undefined}
      className={`flex w-16 flex-col items-center gap-1 pb-1 ${
        active ? 'text-crimson-500' : 'text-ink-400'
      }`}
    >
      <span className="relative">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
             className="size-5.5" aria-hidden="true">
          {tab.icon}
        </svg>
        {unclaimedWins > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-1.5 size-2.5 rounded-pill bg-crimson-500 ring-2 ring-paper-0"
          />
        )}
      </span>
      <span className="text-center text-[10px] leading-tight font-semibold">{t(tab.key)}</span>
    </Link>
  );
}
/** Initials for the avatar. Empty before onboarding — the caller draws a glyph instead. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  return parts.slice(0, 2).map((word) => word[0].toUpperCase()).join('');
}
