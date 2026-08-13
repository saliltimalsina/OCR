'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Notice, TextField } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { isValidCouponNo, normaliseCouponNo, saveCoupon } from '@/lib/store/bills';
import { toDevanagari } from '@/lib/rules/numerals';

/**
 * Coupon capture.
 *
 * This is the asset the app exists to hold. The portal renders the number on screen and
 * offers a PNG/PDF download, which is where most people's copy ends up — and then gets
 * lost in a Downloads folder.
 *
 * One component, two screens. The enrollment hand-off and the wallet-coupon screen each
 * had their own copy of the validation, the save and the redirect, and they had already
 * drifted: one confirmed the save before navigating and the other vanished mid-action,
 * which on the screen whose entire job is capturing a number reads as having lost it.
 */
export function CouponForm({
  billId,
  fiscalYear,
  existing,
  submitLabel,
}: {
  billId: string;
  fiscalYear: string | null;
  /** The number already saved against this bill, if the screen is being revisited. */
  existing?: string;
  submitLabel: string;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(existing ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isValidCouponNo(value)) {
      setError(t('couponInvalid'));
      return;
    }
    await saveCoupon(billId, value, fiscalYear);
    // Confirmed on screen, then the move. A save that navigates away in the same frame
    // gives no evidence it happened, and this is the one number the user cannot recover
    // from anywhere else in the app.
    setSaved(true);
    setTimeout(() => router.push('/prizes'), 900);
  };

  const normalised = normaliseCouponNo(value);
  /** The number this bill is on record with — freshly saved, or saved on an earlier visit. */
  const confirmed = saved ? normalised : existing;

  return (
    <form onSubmit={submit}>
      {confirmed && (
        <div className="mb-4">
          <Notice tone="good" title={t('couponSaved')}>
            <span className="tabular">
              {locale === 'ne' ? toDevanagari(confirmed) : confirmed}
            </span>
          </Notice>
        </div>
      )}

      <TextField
        label={t('fieldCoupon')}
        placeholder={t('couponPlaceholder')}
        value={value}
        inputMode="numeric"
        disabled={saved}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        error={error}
        // Devanagari echoed back because the published winners list is in Devanagari — a
        // user cross-checking the portal needs to see that shape.
        hint={
          normalised.length === 12 && locale === 'ne'
            ? toDevanagari(normalised)
            : undefined
        }
        className="tabular"
      />

      <Button type="submit" full className="mt-4" disabled={saved}>
        {saved ? t('couponSaved') : submitLabel}
      </Button>
    </form>
  );
}
