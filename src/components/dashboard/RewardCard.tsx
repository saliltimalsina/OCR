'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { daysBetween, formatAdForPortal } from '@/lib/rules/bs-date';

/**
 * The prize-programme card — the one place crimson appears at full strength.
 *
 * Colour note: the fill is #C8102E rather than a brighter red. White text on the
 * brighter red measured about 4.2:1, under the 4.5:1 floor; this reaches 5.9:1 and
 * looks the same at a glance.
 *
 * Date note: shown in AD, as drawn in the design. Everything else in the
 * programme is Bikram Sambat, so `formatBs(adToBs(...))` is the swap if you want
 * it native later.
 */
/**
 * The dashboard's version: same facts, a tenth of the volume.
 *
 * The full crimson panel below is still the right object on `/prizes`, where the
 * programme is the subject of the page. On the dashboard it was the loudest thing
 * on screen while being, most months, a two-digit number and a date — so it now
 * reads as a quiet row on the standard card surface, with crimson spent only on
 * the icon tile and the countdown chip.
 *
 * Nothing is dropped: eligible count, next draw, days remaining, and the way
 * through to the detail are all still here.
 */
export function RewardSummary({
  eligibleCount,
  nextDraw,
  /**
   * Off when this is rendered *on* `/prizes` — which happens when a win is already on
   * screen there and the full crimson panel would be a second full-strength accent
   * stacked under it. The link would then point at the page the reader is on.
   */
  showLink = true,
}: {
  eligibleCount: number;
  nextDraw: Date;
  showLink?: boolean;
}) {
  const { t, num } = useI18n();
  const daysRemaining = Math.max(0, daysBetween(new Date(), nextDraw));

  return (
    <section className="rounded-card bg-paper-0 p-5 shadow-mid">
      <div className="flex items-start gap-4">
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-xl bg-crimson-50 text-crimson-500"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
               className="size-5">
            <path d="M3.5 8.5h17v3a2 2 0 0 0 0 4v3h-17v-3a2 2 0 0 0 0-4z" strokeLinejoin="round" />
            <path d="M9 12.5h6" strokeLinecap="round" />
          </svg>
        </span>

        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-2">
            <span className="tabular text-2xl leading-none font-bold text-ink-900">
              {num(eligibleCount)}
            </span>
            <span className="font-semibold text-ink-700">{t('eligibleBills')}</span>
          </p>
          {/* The programme name is the small print here, not the headline — on the
              dashboard the user already knows which programme this is. */}
          <p className="mt-1 text-sm leading-snug text-ink-500">{t('programme')}</p>
        </div>

        {/* The countdown is the only genuinely time-critical thing on the card, so it
            is the one element that keeps a filled accent. */}
        <span className="tabular shrink-0 rounded-chip bg-crimson-50 px-2.5 py-1 text-xs font-bold text-crimson-500">
          {num(daysRemaining)} {t('daysLeft')}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-t border-paper-200 pt-3.5">
        <p className="text-sm text-ink-500">
          {t('nextDraw')}{' '}
          <span lang="en" className="tabular font-semibold text-ink-900">
            {formatAdForPortal(nextDraw)}
          </span>
        </p>
        {showLink && (
          <Link
            href="/prizes"
            className="text-sm font-semibold text-crimson-500 transition-colors hover:text-crimson-600"
          >
            {t('viewPrizeDetails')}
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
                 className="ml-1 inline-block size-3.5 align-[-0.1em]" aria-hidden="true">
              <path d="M2.5 8h11M9.5 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
        )}
      </div>
    </section>
  );
}

export function RewardCard({
  eligibleCount,
  nextDraw,
  /**
   * Off when the card is rendered *on* `/prizes`, where the link would point at the
   * page the reader is already on.
   */
  showLink = true,
}: {
  eligibleCount: number;
  nextDraw: Date;
  showLink?: boolean;
}) {
  const { t, num } = useI18n();
  const daysRemaining = Math.max(0, daysBetween(new Date(), nextDraw));

  return (
    <section className="relative overflow-hidden rounded-card bg-crimson-500 p-6 text-white shadow-mid">
      <CouponBackdrop />

      <div className="relative">
        {/* Right padding keeps the title clear of the ticket graphic. */}
        <p className="pr-4 font-semibold sm:pr-28">{t('programme')}</p>

        <p className="tabular mt-4 text-5xl leading-none font-bold">
          {num(eligibleCount)}
        </p>
        <p className="mt-1.5 text-white/90">{t('eligibleBills')}</p>

        <div className="mt-6">
          <p className="text-sm text-white/80">{t('nextDraw')}</p>
          <p lang="en" className="tabular mt-0.5 text-xl font-bold">
            {formatAdForPortal(nextDraw)}
          </p>
          <p className="tabular mt-0.5 text-sm text-white/85">
            {num(daysRemaining)} {t('daysLeft')}
          </p>
        </div>

        {showLink && (
          <Link
            href="/prizes"
            className="mt-6 inline-flex items-center gap-2 font-semibold underline decoration-white/40 decoration-1 underline-offset-4 transition-colors hover:decoration-white"
          >
            {t('viewPrizeDetails')}
            <span aria-hidden="true">→</span>
          </Link>
        )}
      </div>
    </section>
  );
}

/**
 * Decorative coupon-ticket motif — a cream ticket with a torn right edge and a
 * gift glyph, bleeding off the card corner. Placeholder for the real illustration.
 *
 * Exported because the win card on `/prizes` needs it more than this one does: the
 * merely-eligible card was the decorated one and the actual win was plain, which inverted
 * the hierarchy at the single most important moment the app has.
 */
export function CouponBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute -top-8 -right-12 hidden w-52 sm:block">
      <svg viewBox="0 0 220 170" className="w-full">
        <defs>
          <linearGradient id="ticketFace" x1="0" y1="0" x2=".4" y2="1">
            <stop offset="0%" stopColor="#FFF6F0" stopOpacity=".95" />
            <stop offset="100%" stopColor="#FBD9DC" stopOpacity=".55" />
          </linearGradient>
        </defs>

        {/* Ticket face, rotated slightly, with a zig-zag tear on the right. */}
        <g transform="rotate(-8 110 90)">
          <path
            d="M18 36h150l-9 8 9 8-9 8 9 8-9 8 9 8-9 8 9 8-9 8 9 8H18a8 8 0 0 1-8-8V44a8 8 0 0 1 8-8z"
            fill="url(#ticketFace)"
          />
          {/* Perforation line. */}
          <path
            d="M96 40v92"
            stroke="#C8102E"
            strokeOpacity=".28"
            strokeWidth="2"
            strokeDasharray="5 6"
            strokeLinecap="round"
          />
          {/* Gift glyph on the stub. */}
          {/* Raised from .55: on the previous mid-crimson ground this was a smudge rather than
            either a legible illustration or a clean watermark. */}
        <g fill="#86081C" fillOpacity=".75">
            <rect x="36" y="78" width="42" height="30" rx="4" />
            <rect x="30" y="70" width="54" height="12" rx="4" />
            <rect x="52" y="64" width="6" height="46" rx="3" fill="#FFF6F0" fillOpacity=".85" />
            <path d="M55 70c-8 0-13-3-13-7s6-4 9-1l4 8zM55 70c8 0 13-3 13-7s-6-4-9-1l-4 8z" />
          </g>
          {/* Faint text lines on the body. */}
          <g stroke="#C8102E" strokeOpacity=".22" strokeWidth="4" strokeLinecap="round">
            <path d="M112 72h40M112 88h26M112 104h34" />
          </g>
        </g>
      </svg>
    </div>
  );
}
