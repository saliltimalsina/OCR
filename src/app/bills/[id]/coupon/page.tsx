'use client';

import { use } from 'react';
import { AppShell } from '@/components/AppShell';
import { CouponForm } from '@/components/CouponForm';
import { BackLink, Notice, ScreenLoading } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { useBill, useCouponForBill } from '@/lib/store/hooks';
import { adToBs, fiscalYearOf } from '@/lib/rules/bs-date';

/**
 * Add a coupon number that came from somewhere other than our own hand-off — eSewa,
 * Khalti, a bank app, or a coupon PDF saved weeks ago.
 *
 * This is what makes one list cover every coupon a household holds. Without it, a
 * QR-paid bill's coupon stays stranded in whichever app enrolled it, and the win
 * check can never see it.
 */
export default function CouponPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = useI18n();

  const { data: bill, loading } = useBill(id);
  const { data: existing } = useCouponForBill(id);

  const billDate = bill?.billDateAd ? new Date(bill.billDateAd) : null;

  if (loading) {
    return (
      <AppShell current="/bills" hideChrome>
        <ScreenLoading />
      </AppShell>
    );
  }

  return (
    <AppShell current="/bills" hideChrome>
      <div className="mx-auto max-w-lg px-5 py-6 sm:py-10">
        <BackLink href={`/bills/${id}`} />
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink-900">
          {t('couponTitle')}
        </h1>
        <p className="mt-1 text-ink-500">{t('couponFromWallet')}</p>

        {bill?.paymentMethod === 'electronic' && (
          <div className="mt-5">
            <Notice tone="info" title={t('autoEnrolledTitle')}>
              {t('autoEnrolledBody')}
            </Notice>
          </div>
        )}

        {/* The "already saved" confirmation lives inside CouponForm now, next to the
            field holding the number, rather than as a second notice up here saying the
            same thing. */}
        <div className="mt-6">
          <CouponForm
            billId={id}
            fiscalYear={billDate ? fiscalYearOf(adToBs(billDate)) : null}
            existing={existing?.couponNo}
            submitLabel={t('save')}
          />
        </div>
      </div>
    </AppShell>
  );
}
