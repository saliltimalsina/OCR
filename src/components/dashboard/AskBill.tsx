'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { Key } from '@/lib/i18n/dict';
import { askBill, AskFailure, isAskAvailable, type AskAnswer, type AskError } from '@/lib/ask/client';
import type { BillRecord, CouponRecord } from '@/lib/store/db';

/**
 * Two examples, not four.
 *
 * Four identical low-contrast pills of equal weight is a wall rather than a suggestion — the
 * eye reads it as one grey block and takes nothing from it. Two show the *kind* of question
 * this accepts, which is the entire job of an example.
 */
const CHIPS: Key[] = ['askChip1', 'askChip2'];

/**
 * Natural-language query panel, over the user's own bills and nothing else.
 *
 * The scope is the feature, not a limitation of it. Every figure it can quote is summed on
 * this device before anything is sent (`lib/ask/ledger.ts`), so an answer is a sentence
 * wrapped around a number the app already stood behind. A question about anything else gets
 * the same fixed line every time, printed here rather than written by the model, because a
 * refusal that varies is a refusal that can be negotiated with.
 *
 * Still marked Beta. A model writing sentences about money is worth being modest about, and
 * the panel says which figures it could not vouch for rather than hiding them.
 */
export function AskBill({
  bills,
  coupons,
}: {
  bills: BillRecord[];
  coupons: CouponRecord[];
}) {
  const { t, locale } = useI18n();

  /** null while unknown — the panel shouldn't flash a "not set up" state before it asks. */
  const [available, setAvailable] = useState<boolean | null>(null);
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [error, setError] = useState<AskError | null>(null);
  const [retryAfter, setRetryAfter] = useState<number | null>(null);

  /** Only the newest question may write to the screen; an earlier one landing later is stale. */
  const latest = useRef(0);

  useEffect(() => {
    let live = true;
    void isAskAvailable().then((ok) => {
      if (live) setAvailable(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    const turn = ++latest.current;
    setAsked(trimmed);
    setAnswer(null);
    setError(null);
    setRetryAfter(null);
    setBusy(true);

    try {
      const result = await askBill(trimmed, bills, coupons, locale);
      if (turn === latest.current) setAnswer(result);
    } catch (cause) {
      if (turn !== latest.current) return;
      if (cause instanceof AskFailure) {
        setError(cause.kind);
        setRetryAfter(cause.retryAfter ?? null);
      } else {
        setError('failed');
      }
    } finally {
      if (turn === latest.current) setBusy(false);
    }
  };

  const disabled = available === false;

  return (
    <section className="rounded-card bg-paper-0 p-5 shadow-mid">
      <div className="flex items-center gap-2">
        <svg viewBox="0 0 24 24" className="size-5 text-crimson-500" aria-hidden="true"
             fill="currentColor">
          <path d="M12 2.5l1.9 5.2 5.2 1.9-5.2 1.9L12 16.7l-1.9-5.2L4.9 9.6l5.2-1.9z" />
          <path d="M18.5 15l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z" opacity=".7" />
        </svg>
        <h2 lang="en" className="flex-1 text-lg font-bold tracking-tight text-ink-900">
          {t('askBill')}
        </h2>
        <span lang="en" className="label rounded-pill bg-off-bg px-2.5 py-1 text-off-fg">
          {t('beta')}
        </span>
      </div>

      {/* The examples stay put once a conversation starts — they are what the panel accepts,
          not a one-time onboarding step, and a question often follows the shape of the last. */}
      <div className="mt-4 flex flex-wrap gap-2">
        {CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={disabled || busy}
            onClick={() => {
              setQuestion(t(chip));
              void ask(t(chip));
            }}
            className="rounded-chip border border-paper-200 bg-paper-inset px-3.5 py-2 text-sm text-ink-700 transition-colors hover:border-paper-300 hover:text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500 disabled:cursor-not-allowed disabled:text-ink-400"
          >
            {t(chip)}
          </button>
        ))}
      </div>

      <form
        className="mt-4 flex items-center gap-2 rounded-chip border border-paper-200 bg-paper-inset pr-1.5 pl-4 transition-shadow focus-within:border-crimson-500 focus-within:shadow-[0_0_0_3px_var(--color-crimson-100)]"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(question);
        }}
      >
        <label className="flex-1">
          <span className="sr-only">{t('askPlaceholder')}</span>
          <input
            type="text"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={t('askPlaceholder')}
            disabled={disabled}
            maxLength={400}
            className="w-full appearance-none bg-transparent py-3 text-ink-900 placeholder:text-ink-400 outline-none disabled:cursor-not-allowed"
          />
        </label>
        <button
          type="submit"
          aria-label={t('askBill')}
          disabled={disabled || busy || question.trim().length === 0}
          className="grid size-9 shrink-0 place-items-center rounded-pill bg-crimson-500 text-white transition-colors hover:bg-crimson-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500 disabled:bg-paper-300"
        >
          {busy ? (
            /* A spinner, not a disabled arrow: the wait is a couple of seconds and the panel
               has to look like it is doing something for them. */
            <svg viewBox="0 0 24 24" className="size-4 animate-spin" aria-hidden="true"
                 fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                 className="size-4" aria-hidden="true">
              <path d="M5 12h13M12.5 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
      </form>

      {/* One live region for every outcome, so a screen reader hears the answer without the
          panel announcing each intermediate state change separately. */}
      <div aria-live="polite" className="empty:hidden">
        {disabled && (
          <p className="mt-3 text-sm text-ink-500">{t('assistNotSetUp')}</p>
        )}

        {!disabled && (asked || busy) && (
          <div className="mt-4 rounded-control bg-paper-inset px-4 py-3.5">
            {asked && <p className="text-sm text-ink-500">{asked}</p>}

            {busy && <p className="mt-1 text-ink-700">{t('askThinking')}</p>}

            {answer?.scope === 'other' && (
              <p className="mt-1 text-ink-900">{t('askOffTopic')}</p>
            )}

            {answer?.scope === 'ledger' && (
              <>
                <p className="mt-1 leading-relaxed whitespace-pre-line text-ink-900">
                  {answer.answer}
                </p>
                {answer.unverified.length > 0 && (
                  /* Named, not hidden. Every other number in this app carries the reason it is
                     trusted; a figure the ledger cannot vouch for has to say so too. */
                  <p className="mt-2 text-sm text-warn-fg">{t('askUnverified')}</p>
                )}
              </>
            )}

            {error === 'rate-limited' && (
              <p className="mt-1 text-ink-900">
                {t('assistRateLimited')}
                {retryAfter !== null && ` (${retryAfter}s)`}
              </p>
            )}
            {error === 'not-configured' && (
              <p className="mt-1 text-ink-900">{t('assistNotSetUp')}</p>
            )}
            {(error === 'failed' || error === 'too-large') && (
              <p className="mt-1 text-ink-900">{t('askFailed')}</p>
            )}
          </div>
        )}
      </div>

      {/* Said before anything is sent, not after. This app keeps everything on the device, so
          the one place that stops being true has to be stated where the sending happens. */}
      {!disabled && (
        <p className="mt-3 text-sm text-ink-500">{t('askPrivacy')}</p>
      )}
    </section>
  );
}
