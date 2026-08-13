'use client';

import { useEffect, useState } from 'react';
import { cropRegion } from '@/lib/image/prepare';
import { useI18n } from '@/lib/i18n/provider';
import type { BBox, FieldTrust } from '@/lib/rules/types';

/**
 * One editable field, with a crop of where its value was read from.
 *
 * The crop is the whole point of this screen. Asking someone to verify a number
 * against a bill they're holding is slow and error-prone; showing them the exact
 * pixels the value came from turns it into a glance. Nothing else in the app buys
 * as much accuracy for as little UI.
 */
export function FieldRow({
  label,
  hint,
  value,
  onChange,
  bbox,
  imageBlob,
  trust,
  error,
  inputMode = 'text',
  type = 'text',
  placeholder,
  onFocusRegion,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (next: string) => void;
  bbox?: BBox;
  imageBlob?: Blob;
  /** How much this value is worth. Undefined means nothing has vouched for it. */
  trust?: FieldTrust;
  error?: string | null;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  type?: string;
  placeholder?: string;
  /** Ask the parent to zoom the full photo to this region. */
  onFocusRegion?: (bbox: BBox) => void;
}) {
  const crop = useCrop(imageBlob, bbox);
  const verified = trust?.level === 'verified' || trust?.level === 'typed';
  // A filled value nothing vouched for is the dangerous case: it reads as fact.
  const unconfirmed = Boolean(value) && !verified;

  return (
    <div
      className={`rounded-xl border p-4 transition-colors ${
        error
          ? 'border-crimson-500 bg-crimson-50'
          : unconfirmed
            ? 'border-warn-fg bg-warn-bg'
            : verified
              ? 'border-ok-fg bg-paper-0'
              : 'border-paper-200 bg-paper-0'
      }`}
    >
      {/* The crop sits above the input, not beside it — on a phone a side-by-side
          layout squeezes both into uselessness. */}
      {crop && (
        <button
          type="button"
          onClick={() => bbox && onFocusRegion?.(bbox)}
          className="mb-3 block w-full overflow-hidden rounded-control border border-paper-200 bg-paper-inset"
          aria-label={`${label} — as printed on the bill`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={crop}
            alt={`${label} as printed on the bill`}
            className="max-h-20 w-full object-contain"
          />
        </button>
      )}

      <label className="block">
        <span className="mb-1.5 flex flex-wrap items-center gap-2 font-semibold text-ink-700">
          {label}
          {!error && trust && <TrustBadge trust={trust} />}
          {!error && unconfirmed && !trust && (
            <span className="label rounded-pill bg-paper-0 px-2 py-0.5 text-warn-fg">?</span>
          )}
        </span>
        <input
          type={type}
          inputMode={inputMode}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          className="tabular w-full rounded-control border border-paper-300 bg-paper-inset px-3.5 py-2.5 text-ink-900 transition-colors placeholder:text-ink-400 focus:border-blue-500"
        />
      </label>

      {error ? (
        <p className="mt-1.5 text-sm font-semibold text-crimson-500">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-sm text-ink-500">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * Render the crop lazily; a data URL per field is cheap but not free.
 *
 * The result is tagged with the region it came from, so a crop for a previous field
 * position is never shown against a new one. That's why this returns null by
 * comparison rather than clearing state when the inputs change.
 */
function useCrop(blob: Blob | undefined, bbox: BBox | undefined): string | null {
  const token = bbox ? `${bbox.x},${bbox.y},${bbox.w},${bbox.h}` : '';
  const [result, setResult] = useState<{ token: string; url: string } | null>(null);

  useEffect(() => {
    if (!blob || !bbox) return;
    let cancelled = false;

    cropRegion(blob, bbox).then(
      (url) => {
        if (!cancelled) setResult({ token, url });
      },
      () => {
        // A failed crop just means no preview; the input still works.
      },
    );

    return () => {
      cancelled = true;
    };
  }, [blob, bbox, token]);

  return result?.token === token && token !== '' ? result.url : null;
}

/**
 * Says why a value can be trusted, in the user's terms.
 *
 * The distinction that matters is "safe to paste into the portal" versus "look at this
 * first" — so the badge names the evidence rather than showing a number. "Checked twice"
 * means something; "87% confident" means nothing to anyone.
 */
function TrustBadge({ trust }: { trust: FieldTrust }) {
  const { t } = useI18n();

  const style =
    trust.level === 'verified' || trust.level === 'typed'
      ? 'bg-ok-bg text-ok-fg'
      : 'bg-warn-bg text-warn-fg';

  const label =
    trust.level === 'typed' ? t('trustTyped')
      : trust.basis === 'vat-relation' ? t('trustByVat')
        : trust.basis === 'items-sum' ? t('trustByItems')
          : trust.basis === 'agreement' ? t('trustByAgreement')
            : t('trustSingle');

  return <span className={`label rounded-pill px-2 py-0.5 ${style}`}>{label}</span>;
}
