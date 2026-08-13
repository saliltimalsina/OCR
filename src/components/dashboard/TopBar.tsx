'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { useProfileRecord } from '@/lib/store/hooks';

/**
 * Search, notifications, profile. Almost nothing else — the mockup keeps the top
 * bar deliberately quiet so the hero carries the page.
 */
export function TopBar() {
  const { t } = useI18n();
  const { data: profile } = useProfileRecord();
  const name = profile?.name ?? '';

  return (
    <div className="flex items-center gap-4 px-6 py-4 lg:px-10">
      <label className="relative min-w-0 flex-1 lg:mx-auto lg:max-w-xl">
        <span className="sr-only">{t('searchPlaceholder')}</span>
        <svg
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
          className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-ink-400"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          placeholder={t('searchPlaceholder')}
          className="w-full rounded-pill border border-paper-200 bg-paper-inset py-3 pr-16 pl-11 text-ink-900 shadow-low transition-colors placeholder:text-ink-400 hover:border-paper-300"
        />
        <kbd
          lang="en"
          className="absolute top-1/2 right-3 -translate-y-1/2 rounded-md border border-paper-200 bg-paper-50 px-1.5 py-0.5 text-xs font-medium text-ink-400"
        >
          ⌘ K
        </kbd>
      </label>

      <div className="flex shrink-0 items-center gap-3">
        <button
          type="button"
          aria-label={t('notifications')}
          className="relative rounded-pill p-2.5 text-ink-700 transition-colors hover:bg-paper-inset"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
               className="size-5" aria-hidden="true">
            <path d="M6.5 10a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 1.5 5.5H5S6.5 14 6.5 10z" strokeLinejoin="round" />
            <path d="M10 19a2 2 0 0 0 4 0" strokeLinecap="round" />
          </svg>
        </button>

        <Link
          href="/settings"
          className="flex items-center gap-2 rounded-pill p-1 pr-2 transition-colors hover:bg-paper-inset"
        >
          {/*
            No accounts exist, so there is usually no name — and a filled disc with a middle
            dot in it reads as a broken avatar rather than an empty one. Named: initials on a
            quiet surface. Unnamed: the settings glyph, which is what the link actually does.
          */}
          <span
            lang="en"
            aria-hidden="true"
            className="grid size-9 place-items-center rounded-pill border border-paper-200 bg-paper-50 text-sm font-semibold text-ink-700"
          >
            {initialsOf(name) || (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
                   className="size-4.5">
                <circle cx="12" cy="8.5" r="3.5" />
                <path d="M5 20c0-3.6 3.1-5.5 7-5.5s7 1.9 7 5.5" strokeLinecap="round" />
              </svg>
            )}
          </span>
          {name && (
            <span lang="en" className="hidden font-semibold text-ink-900 sm:block">
              {initialsOf(name) && name.trim().split(/\s+/)[0]}
            </span>
          )}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
               className="size-4 text-ink-400" aria-hidden="true">
            <path d="m6 9.5 6 5 6-5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
      </div>
    </div>
  );
}
/** Initials for the avatar. Falls back to a neutral glyph before onboarding. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  // Empty rather than a middle dot: the caller renders a glyph when there are no initials.
  if (parts.length === 0) return '';
  return parts.slice(0, 2).map((word) => word[0].toUpperCase()).join('');
}
