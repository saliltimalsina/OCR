'use client';

import { BottomNav, MobileHeader } from '@/components/dashboard/MobileNav';
import { Sidebar } from '@/components/dashboard/Sidebar';
import { TopBar } from '@/components/dashboard/TopBar';
import { useI18n } from '@/lib/i18n/provider';
import { useAutoCheckForWins } from '@/lib/winners/useAutoCheck';

const PORTAL_URL = 'https://prize.ird.gov.np';

/**
 * Shared chrome for every route: left rail on desktop, compact header plus a
 * bottom tab bar below `xl`.
 *
 * `overflow-x-clip` is a safety net rather than the fix — a single too-wide child
 * would otherwise silently widen the page and clip every row's right edge.
 */
export function AppShell({
  current,
  children,
  /** Set on focused, single-task screens (capture, review, enroll). */
  hideChrome = false,
  /**
   * Focused on a phone, framed by the app on a desktop.
   *
   * `hideChrome` exists because a vertical nav column stacked above a capture flow pushes the
   * camera button below the fold. That reasoning is only true on a small screen. At desktop
   * width the same flag stranded a phone-width column in an otherwise empty window with no
   * navigation at all, which is where the worst of the dead space came from.
   */
  hideChromeBelowXl = false,
}: {
  current: string;
  children: React.ReactNode;
  hideChrome?: boolean;
  hideChromeBelowXl?: boolean;
}) {
  // Runs on every route, silently, at most twice a day. Noticing a win inside the
  // 15-day claim window is the job the user cannot reasonably do themselves.
  useAutoCheckForWins();

  if (hideChrome) {
    return (
      <div className="min-h-dvh overflow-x-clip bg-paper-100">{children}</div>
    );
  }

  // Below xl the page is bare; from xl the sidebar and top bar come back.
  const bare = hideChromeBelowXl;

  return (
    <div className="min-h-dvh overflow-x-clip bg-paper-100">
      <div className="xl:flex">
        <div className="hidden xl:sticky xl:top-0 xl:block xl:h-dvh xl:w-66 xl:shrink-0">
          <Sidebar current={current} />
        </div>

        {/*
          A column at least as tall as the viewport, with the page content taking the slack, so
          the footer is pinned to the bottom instead of floating wherever the content happened
          to end. On a short page that stray footer mid-screen was what made the emptiness below
          it read as a layout fault rather than simply the end of the page.
        */}
        <div className="flex min-w-0 flex-1 flex-col xl:min-h-dvh">
          {bare ? null : <MobileHeader />}
          <div className="hidden xl:block">
            <TopBar />
          </div>
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
          <Footer />
        </div>
      </div>

      {bare ? null : <BottomNav current={current} />}
    </div>
  );
}

/** Standard page padding and the two-column grid used by list screens. */
export function PageBody({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-col gap-6 px-5 pt-6 pb-32 lg:px-8 xl:px-8 xl:pt-0 xl:pb-10 2xl:px-10">
      {children}
    </main>
  );
}

export function PageHeading({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-ink-900">{title}</h1>
      {subtitle && <p className="mt-1 text-ink-500">{subtitle}</p>}
    </div>
  );
}

function Footer() {
  const { t } = useI18n();
  return (
    <footer className="hidden border-t border-paper-200 px-6 py-5 text-center text-sm text-ink-500 lg:px-10 xl:block">
      {t('footerOfficial')}{' '}
      <a
        href={PORTAL_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="font-semibold text-crimson-500 underline decoration-1 underline-offset-2"
      >
        prize.ird.gov.np
      </a>
    </footer>
  );
}
