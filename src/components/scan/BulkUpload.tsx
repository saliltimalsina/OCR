'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Button, Card, Notice, SectionLabel } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { prepareImage } from '@/lib/image/prepare';
import { createBillFromCapture } from '@/lib/store/bills';
import { readAndApply } from '@/lib/ocr/pipeline';
import type { PaymentMethod } from '@/lib/rules/types';

/**
 * Several bills in one go, from a computer.
 *
 * The phone flow is one bill at a time because that is how a phone is used — you are standing
 * in the shop, or holding one receipt. On a desktop the bills arrive in a batch: a folder of
 * photos synced off the phone, a month of receipts at once. Making somebody click through
 * capture-review-back-capture five times is the whole friction of the archive.
 *
 * Five is the cap, and it is not arbitrary. Each bill costs one vision-model request against a
 * shared free-tier pool, plus an on-device PP-OCR read; a folder of forty dropped in at once
 * would exhaust the day's allowance in one gesture and every later bill would silently fall
 * back to the weaker reader. Five keeps a batch inside what the quota comfortably serves and
 * still leaves the user in the loop.
 */
const MAX_FILES = 5;

type ItemState = 'queued' | 'reading' | 'done' | 'needs-you';

interface Item {
  /** Stable across re-renders, and the review link once the bill exists. */
  billId: string | null;
  name: string;
  state: ItemState;
  /**
   * 0-1 through this bill's own read.
   *
   * The bills are read one at a time and each takes seconds, so without this the row said
   * only "Reading" for the whole run — the same flat state the single-bill screen was
   * criticised for, five times over. `readAndApply` was already being called with no
   * progress callback at all here.
   */
  ratio?: number;
}

export function BulkUpload({ paymentMethod }: { paymentMethod: PaymentMethod }) {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (index: number, patch: Partial<Item>) =>
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    // Let the input be re-picked with the same files; without this, choosing the same
    // folder twice fires no change event.
    event.target.value = '';
    if (chosen.length === 0) return;

    const files = chosen.slice(0, MAX_FILES);
    setTruncated(chosen.length > MAX_FILES);
    setError(null);
    setItems(files.map((file) => ({ billId: null, name: file.name, state: 'queued' })));
    setRunning(true);

    /**
     * Save every photo first, then read them.
     *
     * Two passes rather than one, because a read is the part that can fail and a save is the
     * part that must not. If reading bill three throws, bills four and five are already in the
     * archive with their photos — the user has lost nothing and can type the details. A single
     * interleaved pass would leave the tail of the batch unsaved.
     */
    // The ids are tracked here rather than read back out of state: `items` is only current
    // on the next render, and a loop cannot await one.
    const saved: Array<string | null> = [];

    for (const [index, file] of files.entries()) {
      try {
        const prepared = await prepareImage(file);
        const billId = await createBillFromCapture({
          paymentMethod,
          blob: prepared.blob,
          width: prepared.width,
          height: prepared.height,
        });
        saved.push(billId);
        update(index, { billId });
      } catch (cause) {
        saved.push(null);
        update(index, { state: 'needs-you' });
        setError(cause instanceof Error ? cause.message : t('errorTitle'));
      }
    }

    // Read them one at a time. Not parallelised, on purpose: five concurrent model requests is
    // the quickest way to trip the per-minute limit, and five concurrent PP-OCR runs would
    // fight over one wasm worker and the device's memory.
    for (const [index, billId] of saved.entries()) {
      if (!billId) continue;
      update(index, { state: 'reading', ratio: 0 });
      try {
        const result = await readAndApply(billId, {
          onProgress: (progress) => update(index, { ratio: progress.overall }),
        });
        update(index, { state: result.outcome === 'ok' ? 'done' : 'needs-you' });
      } catch {
        // The photo is saved either way; a failed read is a bill to type, not a bill lost.
        update(index, { state: 'needs-you' });
      }
    }

    setRunning(false);
  };

  const firstReviewable = items.find((item) => item.billId)?.billId ?? null;
  const finished = items.length > 0 && !running;

  return (
    <Card className="p-5">
      <SectionLabel>{t('bulkTitle')}</SectionLabel>
      <p className="text-sm leading-relaxed text-ink-500">{t('bulkHint')}</p>

      {/*
        No `capture` attribute and `multiple` on: this is the desktop door. On a phone the
        same input still opens the photo library, which is a reasonable second-best rather
        than something to hide.
      */}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFiles}
      />

      <Button
        variant="secondary"
        full
        className="mt-4"
        disabled={running}
        onClick={() => fileInput.current?.click()}
      >
        {running ? `${t('bulkReading')}…` : t('bulkCta')}
      </Button>

      {truncated && (
        <p className="mt-3 text-sm font-semibold text-warn-fg">{t('bulkTooMany')}</p>
      )}

      {items.length > 0 && (
        <ol className="mt-4 space-y-2">
          {items.map((item, index) => (
            <li
              key={`${item.name}-${index}`}
              className="flex items-center gap-3 rounded-control bg-paper-inset px-3 py-2.5"
            >
              <StateDot state={item.state} />
              <span className="min-w-0 flex-1 truncate text-sm text-ink-700">{item.name}</span>
              {item.billId && item.state !== 'queued' && item.state !== 'reading' ? (
                <Link
                  href={`/bills/${item.billId}/review`}
                  className="shrink-0 text-sm font-semibold text-crimson-500 hover:underline"
                >
                  {item.state === 'needs-you' ? t('bulkNeedsYou') : t('bulkDone')}
                </Link>
              ) : item.state === 'reading' ? (
                /* A per-bill meter, so a five-bill run shows movement on the one being read
                   instead of five identical "Reading" labels. */
                <span className="flex shrink-0 items-center gap-2">
                  <span
                    role="progressbar"
                    aria-valuenow={Math.round((item.ratio ?? 0) * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={t('bulkReading')}
                    className="block h-1.5 w-16 overflow-hidden rounded-chip bg-paper-300/50"
                  >
                    <span
                      className="block h-full rounded-chip bg-crimson-500 transition-[width] duration-300"
                      style={{ width: `${Math.round((item.ratio ?? 0) * 100)}%` }}
                    />
                  </span>
                  <span className="label text-ink-400">{t('bulkReading')}</span>
                </span>
              ) : (
                <span className="label shrink-0 text-ink-400">{t('bulkQueued')}</span>
              )}
            </li>
          ))}
        </ol>
      )}

      {finished && (
        <div className="mt-4 space-y-3">
          {/* Said plainly, because a batch with two amber rows reads as a failure otherwise. */}
          <Notice tone="info">{t('bulkKept')}</Notice>
          <div className="flex flex-wrap gap-3">
            {firstReviewable && (
              <Link
                href={`/bills/${firstReviewable}/review`}
                className="rounded-control bg-crimson-500 px-4 py-2.5 font-semibold text-white"
              >
                {t('bulkReviewAll')}
              </Link>
            )}
            <Link
              href="/bills"
              className="rounded-control border border-paper-300 px-4 py-2.5 font-semibold text-ink-700"
            >
              {t('bulkSeeAll')}
            </Link>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4">
          <Notice tone="warn" title={t('errorTitle')}>{error}</Notice>
        </div>
      )}
    </Card>
  );
}

/** State as shape and colour, never colour alone. */
function StateDot({ state }: { state: ItemState }) {
  const shared = 'grid size-5 shrink-0 place-items-center rounded-pill';

  if (state === 'done') {
    return (
      <span className={`${shared} bg-ok-bg text-ok-fg`} aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="size-3">
          <path d="m5 13 4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }
  if (state === 'needs-you') {
    return (
      <span className={`${shared} bg-warn-bg text-warn-fg font-bold`} aria-hidden="true">
        !
      </span>
    );
  }
  if (state === 'reading') {
    return (
      <span
        className={`${shared} border-2 border-blue-500 border-t-transparent motion-safe:animate-spin`}
        aria-hidden="true"
      />
    );
  }
  return <span className={`${shared} border-2 border-paper-300`} aria-hidden="true" />;
}
