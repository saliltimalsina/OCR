'use client';

import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/BillList';
import {
  BackLink, Button, Card, LinkButton, Notice, ScreenLoading, ScreenNotFound,
} from '@/components/ui';
import { ItemList } from '@/components/review/ItemList';
import { useI18n } from '@/lib/i18n/provider';
import { useBill, useBillImage, useCouponForBill } from '@/lib/store/hooks';
import { deleteBill } from '@/lib/store/bills';
import { adToBs, formatAdForPortal, formatBs } from '@/lib/rules/bs-date';
import { formatPan } from '@/lib/rules/pan';
import { toDevanagari } from '@/lib/rules/numerals';
import { assess } from '@/lib/rules';
import { isIneligible, isInProgramme } from '@/lib/rules/eligibility';

export default function BillDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, locale, money } = useI18n();
  const router = useRouter();

  const { data: bill, loading } = useBill(id);
  const { data: coupon } = useCouponForBill(id);
  const { url: photoUrl } = useBillImage(id);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (loading) {
    return (
      <AppShell current="/bills" hideChrome>
        <ScreenLoading />
      </AppShell>
    );
  }

  if (!bill) {
    return (
      <AppShell current="/bills" hideChrome>
        <ScreenNotFound />
      </AppShell>
    );
  }

  const billDate = bill.billDateAd === null ? null : new Date(bill.billDateAd);
  const verdict = assess(
    {
      billNo: bill.billNo,
      sellerPan: bill.sellerPan,
      billDateAd: billDate,
      total: bill.total,
      taxable: bill.taxable,
      vat: bill.vat,
      sellerName: bill.sellerName,
    },
    {
      paymentMethod: bill.paymentMethod,
      purpose: bill.purpose,
      recipient: bill.recipient,
      category: bill.category ?? undefined,
    },
  );

  const rows: Array<{ label: string; value: string }> = [
    { label: t('fieldSellerPan'), value: bill.sellerPan ? formatPan(bill.sellerPan) : '—' },
    { label: t('fieldBillNo'), value: bill.billNo ?? '—' },
    {
      label: t('fieldBillDate'),
      value: billDate
        ? `${formatBs(adToBs(billDate), locale)} · ${formatAdForPortal(billDate)}`
        : '—',
    },
  ];
  // The total is the heading now, so it is deliberately absent here — repeating it as a
  // row is the same number twice on one screen.

  if (bill.taxable !== null && bill.vat !== null) {
    rows.push(
      { label: 'VAT 13%', value: money(bill.vat) },
    );
  }

  return (
    <AppShell current="/bills" hideChrome>
      <div className="mx-auto max-w-2xl px-5 py-6 sm:py-10">
        <BackLink href="/bills" />

        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {/* The amount is what this screen exists to confirm, so it gets the money
                treatment the app already built for it, and the shop name becomes the
                caption above it. It was the other way round — the total set as muted
                body text under the heading, quieter than the status pill beside it. */}
            {/* `lang` only when the value really is the transcribed shop name — the
                fallback is Nepali UI copy and must not be tagged as Latin. */}
            <p
              lang={bill.sellerName ? 'en' : undefined}
              className="truncate font-semibold text-ink-500"
            >
              {bill.sellerName ?? t('billDetail')}
            </p>
            <h1 className="money-hero mt-1 text-4xl font-bold text-ink-900">
              {bill.total === null ? '—' : money(bill.total)}
            </h1>
          </div>
          <StatusPill status={bill.status} />
        </div>

        {coupon && (
          <div className="mt-5">
            <Card className="p-5">
              <p className="label text-ink-500">{t('fieldCoupon')}</p>
              <p className="tabular mt-1 text-2xl font-bold tracking-wider text-blue-600">
                {locale === 'ne' ? toDevanagari(coupon.couponNo) : coupon.couponNo}
              </p>
              {locale === 'ne' && (
                <p className="tabular mt-0.5 text-sm text-ink-400">{coupon.couponNo}</p>
              )}
            </Card>
          </div>
        )}

        {isIneligible(verdict.eligibility) && (
          <div className="mt-5">
            <Notice tone="neutral" title={t('notEligibleTitle')}>
              <ul className="list-disc space-y-1 pl-4">
                {verdict.eligibility.reasons
                  .filter((reason) => reason.blocking)
                  .map((reason) => (
                    <li key={reason.code}>{locale === 'ne' ? reason.ne : reason.en}</li>
                  ))}
              </ul>
            </Notice>
          </div>
        )}

        <Card className="mt-5 divide-y divide-paper-200">
          {rows.map((row) => (
            <div key={row.label} className="flex items-baseline gap-4 px-4 py-3.5">
              <p className="flex-1 text-sm text-ink-500">{row.label}</p>
              <p className="tabular text-right font-semibold text-ink-900">{row.value}</p>
            </div>
          ))}
        </Card>

        {/* A saved bill is opened here, not on the review screen, so this is where someone
            actually goes to see what a receipt was for. */}
        <ItemList
          items={bill.items ?? []}
          sum={bill.itemsSum}
          proved={bill.itemsProved}
          total={bill.total}
          money={money}
        />

        <div className="mt-5 flex flex-wrap gap-3">
          <LinkButton variant="secondary" href={`/bills/${id}/review`}>
            {t('edit')}
          </LinkButton>
          {!coupon && verdict.eligibility.eligible && (
            <LinkButton href={`/bills/${id}/enroll`}>{t('enrollNow')}</LinkButton>
          )}
          {/* A wallet-enrolled bill has a coupon somewhere else. Pulling it in here is
              what makes one list cover every coupon a household holds. */}
          {!coupon && !verdict.eligibility.eligible && isInProgramme(verdict.eligibility) && (
            <LinkButton href={`/bills/${id}/coupon`}>{t('addCouponCta')}</LinkButton>
          )}
        </div>

        {photoUrl && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={photoUrl}
            alt=""
            className="mt-6 w-full rounded-card border border-paper-200"
          />
        )}

        <div className="mt-8 border-t border-paper-200 pt-5">
          {confirmingDelete ? (
            <Notice
              tone="warn"
              title={t('deleteBillConfirm')}
              action={
                <div className="flex gap-3">
                  <Button
                    variant="danger"
                    onClick={async () => {
                      await deleteBill(id);
                      router.push('/bills');
                    }}
                  >
                    {t('deleteAction')}
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmingDelete(false)}>
                    {t('cancel')}
                  </Button>
                </div>
              }
            />
          ) : (
            /* Destructive from the first tap. This was `ghost` — identical to the
               "Cancel" beside the confirm — so nothing on screen said the button
               deleted anything until after it had been pressed. */
            <Button variant="danger" onClick={() => setConfirmingDelete(true)}>
              {t('deleteAction')}
            </Button>
          )}
        </div>
      </div>
    </AppShell>
  );
}
