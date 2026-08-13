'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { ThemeToggle } from '@/components/ThemeToggle';
import { LOCALES } from '@/lib/i18n/dict';
import type { Key } from '@/lib/i18n/dict';

const PORTAL_URL = 'https://prize.ird.gov.np';

const NAV: Array<{ key: Key; href: string; icon: React.ReactNode }> = [
  {
    key: 'navHome',
    href: '/',
    icon: (
      <path d="M3 10.5 12 3l9 7.5M5.5 9.5V20h13V9.5" strokeLinecap="round" strokeLinejoin="round" />
    ),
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
        <path d="M14 11.5l-4 4M10 11.5h.01M14 15.5h.01" strokeLinecap="round" />
      </>
    ),
  },
  {
    key: 'navAnalysis',
    href: '/analysis',
    icon: (
      <path d="M5 19V11M10 19V6M15 19v-5M20 19v-9" strokeLinecap="round" />
    ),
  },
];

/*
  A toothed cog rather than the circle-plus-radial-ticks this used to be. That
  drawing is a sun, and the rail now carries an actual sun three rows below it in
  the theme toggle — two different controls with the same glyph in one column.
*/
const SETTINGS_ICON = (
  <>
    <circle cx="12" cy="12" r="3" />
    <path
      d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-1 1.47V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.77.32l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.6 1.6 0 0 0 4.6 15a1.6 1.6 0 0 0-1.47-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.32-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.6 1.6 0 0 0 9 4.6h.08A1.6 1.6 0 0 0 10 3.13V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.47 1.6 1.6 0 0 0 1.77-.32l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.6 1.6 0 0 0 19.4 9v.08a1.6 1.6 0 0 0 1.47 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </>
);

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      className="size-5 shrink-0"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/**
 * One row of the rail, used by both nav groups so the primary and secondary
 * groups cannot drift into looking like two different mechanisms.
 */
function NavRow({
  href,
  label,
  icon,
  active,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`flex items-center gap-3 rounded-control px-3 py-2.5 font-semibold transition-colors ${
        active
          ? 'bg-crimson-50 text-crimson-500'
          : 'text-ink-700 hover:bg-paper-50 hover:text-ink-900'
      }`}
    >
      <Icon>{icon}</Icon>
      {label}
    </Link>
  );
}

function LanguageToggle() {
  const { locale, setLocale } = useI18n();
  return (
    <div
      role="group"
      aria-label="Language"
      className="flex rounded-chip bg-paper-inset p-1"
    >
      {LOCALES.map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLocale(code)}
          aria-pressed={locale === code}
          className={`flex-1 rounded-chip px-2 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500 ${
            locale === code
              ? 'bg-paper-0 text-ink-900 shadow-low'
              : 'text-ink-500 hover:text-ink-900'
          }`}
        >
          <span lang={code}>{code === 'ne' ? 'नेपाली' : 'English'}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Left rail. Sits on its own surface, separated from the canvas — the mockup's
 * floating-panel treatment rather than a full-height grey dashboard column.
 *
 * Two reversals from the earlier version, both deliberate:
 *
 * - **Crimson is back in the nav**, on the active row only. The previous note here
 *   reserved crimson for the prize card so two objects would not shout at once.
 *   That held while the prize card was a full-bleed crimson panel; it is now a
 *   quiet summary (see `RewardSummary`), so the rail can carry the accent without
 *   competing. If the full crimson prize card ever returns to the dashboard, this
 *   is the thing to reconsider first.
 * - **The mountain-and-flag decoration is gone.** It was placeholder geometry, the
 *   approved design no longer has it, and it retires the flag-beside-government-
 *   branding exposure flagged twice in this file's history.
 *
 * The independence notice is *not* condensed away with it. It reads as a privacy
 * card now, but the affiliation sentence is still the readable body line, because
 * that is the load-bearing half.
 */
export function Sidebar({ current = '/' }: { current?: string }) {
  const { t } = useI18n();

  return (
    <aside className="relative flex h-full flex-col overflow-hidden rounded-r-card border-r border-paper-200 bg-paper-0">
      <div className="flex items-center gap-2.5 px-6 pt-7">
        <PagodaMark />
        <p lang="en" className="text-2xl font-bold tracking-tight text-blue-600">
          Bill
        </p>
      </div>

      <nav className="mt-8 space-y-1 px-3">
        {NAV.map(({ key, href, icon }) => (
          <NavRow
            key={key}
            href={href}
            label={t(key)}
            icon={icon}
            active={href === current}
          />
        ))}
      </nav>

      <div className="mx-6 my-4 border-t border-paper-200" />

      <div className="space-y-1 px-3">
        <NavRow
          href="/settings"
          label={t('navSettings')}
          icon={SETTINGS_ICON}
          active={current === '/settings'}
        />
      </div>

      {/*
        Pushed to the foot, so the rail ends on the quiet material rather than
        trailing off after the nav. `mt-auto` replaces the decoration that used to
        do this job by accident.
      */}
      <div className="mt-auto space-y-2 px-4 pb-5">
        <div className="rounded-xl border border-paper-200 bg-paper-50 p-4">
          <div className="flex items-center gap-2">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
                 className="size-4 shrink-0 text-ok-fg" aria-hidden="true">
              <path d="M12 3.5l7 2.5v6c0 4-3 7-7 8.5-4-1.5-7-4.5-7-8.5V6z" strokeLinejoin="round" />
              <path d="M9 12l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <p className="text-sm font-semibold text-ink-900">{t('privateSecure')}</p>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-500">
            {t('privateSecureHint')}
          </p>

          {/* Independence notice. Kept in full — it is the reason this card exists. */}
          <p className="mt-3 border-t border-paper-200 pt-3 text-xs leading-relaxed text-ink-500">
            {t('disclaimerTitle')}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-500">
            {t('disclaimerLink')}{' '}
            <a
              href={PORTAL_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="font-semibold text-crimson-500 underline decoration-1 underline-offset-2"
            >
              prize.ird.gov.np
            </a>
          </p>
        </div>

        <LanguageToggle />
        {/* Beside language because they are the same kind of decision — a personal preference
            about how the app presents itself — and burying appearance in Settings alone means
            most people never find it. */}
        <ThemeToggle compact />
      </div>
    </aside>
  );
}

/** Placeholder for the real logo mark. */
function PagodaMark() {
  return (
    <svg viewBox="0 0 32 32" className="size-7 text-crimson-500" aria-hidden="true">
      <g fill="currentColor">
        <path d="M16 2l7 4H9z" />
        <path d="M5 9h22l-3 3H8z" opacity=".85" />
        <path d="M8 14h16l-2 3H10z" opacity=".7" />
        <rect x="11" y="18" width="10" height="11" rx="1" opacity=".9" />
        <rect x="14" y="21" width="4" height="8" fill="#FFFFFF" />
      </g>
    </svg>
  );
}
