'use client';

import { useEffect, useState } from 'react';
import { Button, Progress } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import type { FoundField, ReadProgress } from '@/lib/ocr/readBill';
import type { Box } from '@/lib/image/document';
import type { Key } from '@/lib/i18n/dict';

/**
 * The wait, on the user's own bill.
 *
 * This replaced a bare progress bar that froze, and the freeze was real rather than
 * perceptual: on the path every scan actually takes, `pipeline.ts` fired one progress event
 * and then discarded every event the on-device read produced. People reasonably concluded
 * the app had hung.
 *
 * Two signals, doing two different jobs, because conflating them is what made the old
 * screen unreadable:
 *
 * - **The bar reports work.** It only ever moves because a real phase advanced. It is never
 *   advanced on a timer, so it cannot claim progress that has not happened.
 * - **The sweep reports liveness.** It runs continuously, including through the two waits
 *   nothing can measure — PP-OCR's first-run model download, and the model round trip once
 *   the device read has finished. A frozen bar means "broken"; a moving sweep over a still
 *   bar means "working, and I can't tell you how far".
 *
 * Every box drawn is a region an engine genuinely returned. They arrive in batches (one per
 * pass), and the only thing invented here is the ~40ms stagger in *painting* a batch, which
 * exists so a hundred rectangles appearing at once reads as a scan rather than a flash.
 */

const FIELD_LABELS: Record<FoundField, Key> = {
  sellerPan: 'fieldSellerPan',
  billNo: 'fieldBillNo',
  billDateAd: 'fieldBillDate',
  total: 'fieldTotal',
};

const FIELD_ORDER: FoundField[] = ['sellerPan', 'billNo', 'billDateAd', 'total'];

/** Painting delay between boxes in one batch. Presentation only — see the note above. */
const BOX_STAGGER_MS = 40;

export function ScanningView({
  progress,
  rotation,
  lines,
  found,
  photoUrl,
  onCancel,
}: {
  progress: ReadProgress;
  /**
   * Accumulated by the caller, not here.
   *
   * All three arrive on a single progress event and have to survive the dozens that follow,
   * so the place to fold them is the handler receiving the stream — not an effect in here
   * reacting to a prop after the fact. Reading them straight off `progress` made the boxes
   * appear for one frame and vanish on the next tick.
   */
  rotation: number;
  lines: Box[];
  found: FoundField[];
  photoUrl?: string;
  onCancel: () => void;
}) {
  const { t, num } = useI18n();

  /*
    Painting a batch, one box at a time.

    The batch identity is held in state next to the count so a new batch reads as empty
    *derived*, without a synchronous setState in the effect body — every write here happens
    in the interval callback.
  */
  const [reveal, setReveal] = useState<{ batch: Box[] | null; count: number }>({
    batch: null,
    count: 0,
  });

  useEffect(() => {
    if (lines.length === 0) return;

    let index = 0;
    const timer = setInterval(() => {
      index += 1;
      setReveal({ batch: lines, count: index });
      if (index >= lines.length) clearInterval(timer);
    }, BOX_STAGGER_MS);

    return () => clearInterval(timer);
  }, [lines]);

  const shown = reveal.batch === lines ? lines.slice(0, reveal.count) : [];
  const label = phaseLabel(progress, found.length > 0);

  return (
    <section className="mt-6">
      <div className="overflow-hidden rounded-card border border-card-edge bg-paper-0 shadow-mid">
        {photoUrl ? (
          <div className="relative bg-paper-inset">
            {/* The photo rights itself the moment orientation is settled. That is a real
                result, and it is also what makes the boxes land correctly: they are measured
                against the rotated frame, while the stored photo stays as shot until the read
                finishes and replaces it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photoUrl}
              alt=""
              className="mx-auto block max-h-[46vh] w-full object-contain transition-transform duration-500"
              style={{ transform: `rotate(${rotation}deg)` }}
            />

            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
              {shown.map((box, index) => (
                <span
                  key={`${box.x}-${box.y}-${index}`}
                  className="absolute rounded-[2px] bg-ok-fg/15 ring-1 ring-ok-fg/60"
                  style={{
                    left: `${box.x * 100}%`,
                    top: `${box.y * 100}%`,
                    width: `${box.w * 100}%`,
                    height: `${box.h * 100}%`,
                  }}
                />
              ))}

              {/*
                The sweep. `animate-[…]` rather than a utility because the keyframes are
                declared in globals.css alongside the reduced-motion rule that parks it.
              */}
              <span className="scan-sweep absolute inset-x-0 h-24" />
            </div>
          </div>
        ) : null}

        <div className="p-5">
          <Progress ratio={progress.overall} label={t(label)} />

          {/* Named as unmeasurable rather than left to a still bar. The cold start is the
              only one worth calling a one-off. */}
          <p className="mt-3 text-sm text-ink-500">
            {progress.status === 'paddle-loading' ? t('scanFirstRun') : t('readingHint')}
          </p>

          {rotation !== 0 && (
            <p className="mt-2 text-sm font-medium text-ok-fg">{t('scanRighting')}</p>
          )}

          {shown.length > 0 && (
            <p className="tabular mt-2 text-sm text-ink-500">
              {num(shown.length)} {t('scanLinesFound')}
            </p>
          )}

          {found.length > 0 && (
            <div className="mt-4">
              <p className="label mb-2 text-ink-500">{t('scanFoundSoFar')}</p>
              <ul className="flex flex-wrap gap-2">
                {FIELD_ORDER.filter((field) => found.includes(field)).map((field) => (
                  <li
                    key={field}
                    className="inline-flex items-center gap-1.5 rounded-chip bg-ok-bg px-2.5 py-1 text-sm font-semibold text-ok-fg"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                         className="size-3.5" aria-hidden="true">
                      <path d="m5 12.5 4.5 4.5L19 7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {t(FIELD_LABELS[field])}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* There was no way out of this screen but reloading the page. */}
          <div className="mt-5">
            <Button variant="ghost" onClick={onCancel}>
              {t('scanTypeInstead')}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * What to call the current phase.
 *
 * `verifying` is the state where the device read has landed and only the model is
 * outstanding — the one moment the bar genuinely cannot move, so the label has to carry the
 * explanation instead.
 */
function phaseLabel(progress: ReadProgress, hasFields: boolean): Key {
  if (progress.phase === 'orientation') return 'findingOrientation';
  if (progress.status === 'verifying') return 'scanWaitingServer';
  if (progress.status === 'model' && !hasFields) return 'readingTwice';
  return 'reading';
}
