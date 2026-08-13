'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';

/** Shared primitives. Small on purpose — a component library is not the product. */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary: 'bg-crimson-500 text-white hover:bg-crimson-600',
  secondary: 'border border-paper-300 bg-paper-0 text-ink-900 hover:bg-paper-50',
  ghost: 'text-ink-700 hover:bg-paper-50',
  danger: 'border border-paper-300 bg-paper-0 text-crimson-500 hover:bg-crimson-50',
};

/**
 * Buttons are controls, so they take the control radius rather than a pill.
 *
 * Full pills on every button, chip and card is what flattened the hierarchy — when a primary
 * action and a filter chip share a silhouette, neither reads as what it is.
 *
 * Focus is explicit and visible. It was inherited from the browser default, which a coloured
 * surface can swallow entirely.
 */
const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 rounded-control px-5 py-3 font-semibold transition-colors ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500';

/**
 * The busy mark.
 *
 * One spinner, defined once, because the rule it enforces is app-wide: an action that
 * takes seconds has to look like it is doing something. A label that only changes its
 * text — or worse, a disabled control that looks identical to its idle state — reads as
 * a hang, and a person's next move is to press it again.
 */
export function Spinner({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`animate-spin ${className}`} aria-hidden="true"
         fill="none" stroke="currentColor" strokeWidth="2.5">
      <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
    </svg>
  );
}

export function Button({
  variant = 'primary',
  full,
  busy = false,
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  full?: boolean;
  /** A multi-second action in flight: disables the control and shows the spinner. */
  busy?: boolean;
}) {
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
      className={`${BUTTON_BASE} disabled:cursor-not-allowed disabled:opacity-50 ${
        BUTTON_STYLES[variant]
      } ${full ? 'w-full' : ''} ${className}`}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

/**
 * Filter and choice chips.
 *
 * There were two of these — the bills-list filters and the review screen's category
 * picker — with different radii, different padding and only one of them declaring a
 * focus ring. They are the same interaction, so they are now the same component; a
 * chip takes the chip radius, which is what keeps it from reading as a button.
 */
export function Chip({
  selected,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { selected: boolean }) {
  return (
    <button
      {...props}
      type="button"
      aria-pressed={selected}
      className={`rounded-chip border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500 ${
        selected
          ? 'border-crimson-500 bg-crimson-50 text-crimson-500'
          : 'border-paper-300 bg-paper-0 text-ink-700 hover:bg-paper-50'
      } ${className}`}
    />
  );
}

/**
 * A search box.
 *
 * On `paper-inset` and not on a card surface: a field on `paper-0` is a card sitting on
 * a card, which is the flatness the three-surface palette exists to fix. The focus
 * treatment is declared rather than inherited — a coloured surface can swallow the
 * browser default entirely.
 */
export function SearchField({
  label,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="sr-only">{label}</span>
      <input
        {...props}
        type="search"
        placeholder={props.placeholder ?? label}
        className="w-full rounded-control border border-paper-200 bg-paper-inset px-4 py-3 text-ink-900 transition-colors placeholder:text-ink-400 hover:border-paper-300 focus:border-crimson-500 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500"
      />
    </label>
  );
}

export function LinkButton({
  variant = 'primary',
  full,
  className = '',
  ...props
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  variant?: ButtonVariant;
  full?: boolean;
}) {
  return (
    <a
      {...props}
      className={`${BUTTON_BASE} ${BUTTON_STYLES[variant]} ${full ? 'w-full' : ''} ${className}`}
    />
  );
}

export function Card({
  className = '',
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    /*
      Surface, not outline. A border and a lighter fill are two ways of saying the same thing,
      and using both on everything is why the dashboard read as a wireframe. The fill separates
      the card from the ground; the shadow seats it. Borders are kept for things that are
      interactive or that hold an editable value.

      `card-edge` is the one exception, and it is a token rather than a border colour: it is
      transparent in light, so the rule above still holds there, and a hairline in dark, where
      a one-step fill on a near-black ground is not enough on its own and shadows do nothing.
    */
    <div className={`rounded-card border border-card-edge bg-paper-0 shadow-mid ${className}`}>
      {children}
    </div>
  );
}

/** Section heading used inside cards and panels. */
export function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="label mb-2 text-ink-500">{children}</p>;
}

export function TextField({
  label,
  hint,
  error,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  error?: string | null;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block font-semibold text-ink-700">{label}</span>
      <input
        {...props}
        aria-invalid={error ? true : undefined}
        className={`w-full rounded-xl border bg-paper-0 px-4 py-3 text-ink-900 transition-colors placeholder:text-ink-400 ${
          error ? 'border-crimson-500' : 'border-paper-300 hover:border-paper-300 focus:border-blue-500'
        }`}
      />
      {error ? (
        <span className="mt-1.5 block text-sm text-crimson-500">{error}</span>
      ) : hint ? (
        <span className="mt-1.5 block text-sm text-ink-500">{hint}</span>
      ) : null}
    </label>
  );
}

/**
 * Copy-to-clipboard control.
 *
 * The hand-off screen lives or dies on this: seven fields, each needing to land in
 * a government form without a typo. Every value is copyable on its own, and the
 * confirmation is visible rather than a toast that may be missed.
 */
export function CopyButton({
  value,
  label,
  className = '',
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard access can be denied; the value is selectable on screen either way.
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={label}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-chip border px-3 py-1.5 text-sm font-semibold transition-colors ${
        copied
          ? 'border-ok-fg bg-ok-bg text-ok-fg'
          : 'border-paper-300 bg-paper-0 text-ink-700 hover:bg-paper-50'
      } ${className}`}
    >
      {copied ? (
        <>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25"
               className="size-3.5" aria-hidden="true">
            <path d="m5 12.5 4.5 4.5L19 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t('copied')}
        </>
      ) : (
        <>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
               className="size-3.5" aria-hidden="true">
            <rect x="9" y="9" width="11" height="11" rx="2.5" />
            <path d="M15 5.5A2.5 2.5 0 0 0 12.5 3h-7A2.5 2.5 0 0 0 3 5.5v7A2.5 2.5 0 0 0 5.5 15" strokeLinecap="round" />
          </svg>
          Copy
        </>
      )}
    </button>
  );
}

/** Full-width notice. `tone` is semantic and separate from the brand accent. */
export function Notice({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: 'info' | 'good' | 'warn' | 'neutral' | 'brand';
  title?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  /**
   * Tone by surface alone — no accent rail.
   *
   * The coloured left bar was doing nothing the tinted background wasn't already doing, and a
   * stack of notices turned into a column of stripes down the page. It is also one of the most
   * recognisable machine-made card patterns there is, which is reason enough on its own.
   */
  const tones = {
    info: 'bg-blue-50 text-ink-900',
    good: 'bg-ok-bg text-ink-900',
    warn: 'bg-warn-bg text-ink-900',
    neutral: 'bg-paper-inset text-ink-900',
    brand: 'bg-crimson-50 text-ink-900',
  } as const;

  return (
    <div className={`rounded-control px-4 py-3.5 ${tones[tone]}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className="text-sm leading-relaxed text-ink-700">{children}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** Determinate progress. A spinner reads as a hang once a wait passes a few seconds. */
export function Progress({ ratio, label }: { ratio: number; label: string }) {
  const percent = Math.round(Math.min(Math.max(ratio, 0), 1) * 100);
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <p className="font-semibold text-ink-900">{label}</p>
        <p className="tabular text-sm text-ink-500">{percent}%</p>
      </div>
      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
        className="h-2 overflow-hidden rounded-chip bg-paper-inset"
      >
        <div
          className="h-full rounded-chip bg-crimson-500 transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="font-semibold text-ink-900">{title}</p>
      {hint && <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-500">{hint}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/**
 * Waiting, which is not the same thing as empty.
 *
 * Four screens rendered `EmptyState` with the title swapped to "Loading…", so "hold on"
 * and "there is nothing here and there never will be" were the same picture with
 * different words on it. A spinner is the difference, and it belongs in one place so the
 * next screen that needs it cannot get it wrong.
 */
export function LoadingState({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-center gap-3 px-6 py-14 text-ink-500">
      <Spinner className="size-5" />
      <p className="font-semibold">{label ?? t('loading')}</p>
    </div>
  );
}

/**
 * The whole-screen states on focused pages — bill detail, review, enroll, coupon.
 *
 * These were four hand-written `<div className="mx-auto max-w-2xl px-5 py-10">`s with a
 * bare string inside, which is how "loading" ended up indistinguishable from "this bill
 * does not exist". Same column, same rhythm as the screen it stands in for.
 */
export function ScreenLoading() {
  return (
    <div className="mx-auto max-w-2xl px-5 py-10">
      <LoadingState />
    </div>
  );
}

export function ScreenNotFound({ href = '/bills' }: { href?: string }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-2xl px-5 py-10">
      <BackLink href={href} />
      <Card className="mt-4">
        <EmptyState
          title={t('notFound')}
          hint={t('notFoundHint')}
          action={<LinkButton variant="secondary" href={href}>{t('billsTitle')}</LinkButton>}
        />
      </Card>
    </div>
  );
}

/** Back link for focused screens that hide the app chrome. */
export function BackLink({ href, label }: { href: string; label?: string }) {
  const { t } = useI18n();
  return (
    <a
      href={href}
      className="inline-flex items-center gap-1.5 font-semibold text-ink-500 transition-colors hover:text-ink-900"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
           className="size-4" aria-hidden="true">
        <path d="M14.5 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label ?? t('back')}
    </a>
  );
}
