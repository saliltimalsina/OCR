'use client';

import { use } from 'react';
import { AppShell } from '@/components/AppShell';
import { CouponForm } from '@/components/CouponForm';
import {
  BackLink, Card, CopyButton, LinkButton, Notice, ScreenLoading, ScreenNotFound,
} from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { useBill, useCouponForBill, useProfileRecord } from '@/lib/store/hooks';
import { isProfileComplete } from '@/lib/store/profile';
import { adToBs, fiscalYearOf, formatAdForPortal } from '@/lib/rules/bs-date';
import { formatForPortal } from '@/lib/rules/money';

const PORTAL_URL = 'https://prize.ird.gov.np';

/**
 * Enrollment hand-off.
 *
 * The portal's form is protected by Cloudflare Turnstile, and the same page warns
 * that unauthorised submissions may carry legal consequences. So this screen never
 * submits anything — it makes the seven values trivial to paste and then gets out
 * of the way. We are a clipboard and a checklist, not a robot.
 */
export default function EnrollPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = useI18n();
  const { data: bill, loading } = useBill(id);
  const { data: profile } = useProfileRecord();
  const { data: coupon } = useCouponForBill(id);

  if (loading || !profile) {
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

  // The portal's date picker takes AD. This is the one screen in the app where BS
  // would be wrong — everything else in the programme runs on Bikram Sambat.
  const fromBill: Array<{ label: string; value: string; note?: string }> = [
    { label: t('fieldBillNo'), value: bill.billNo ?? '' },
    { label: t('fieldSellerPan'), value: bill.sellerPan ?? '' },
    {
      label: t('fieldBillDate'),
      value: billDate ? formatAdForPortal(billDate) : '',
      note: t('dateForPortal'),
    },
    { label: t('fieldTotal'), value: bill.total === null ? '' : formatForPortal(bill.total) },
  ];

  const fromProfile = [
    { label: t('fieldName'), value: profile.name },
    { label: t('fieldMobile'), value: profile.mobile },
    { label: t('fieldAddress'), value: profile.address },
  ];

  const allValues = [...fromBill, ...fromProfile]
    .map((row) => `${row.label}: ${row.value}`)
    .join('\n');

  // The review screen one step earlier gives every field three explicit trust states;
  // these seven values then landed here with none at all, and a blank rendered as a
  // neutral em dash — indistinguishable from a value, on the screen where a missing
  // field means a form the portal will reject.
  const missing = [...fromBill, ...fromProfile].filter((row) => !row.value);

  return (
    <AppShell current="/bills" hideChrome>
      <div className="mx-auto max-w-2xl px-5 py-6 sm:py-10">
        <BackLink href={`/bills/${id}`} />
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink-900">
          {t('handoffTitle')}
        </h1>
        <p className="mt-1 text-ink-500">{t('handoffHint')}</p>

        {!isProfileComplete(profile) && (
          <div className="mt-5">
            <Notice
              tone="warn"
              title={t('settingYourDetails')}
              action={
                <LinkButton variant="secondary" href="/settings">
                  {t('settingYourDetails')}
                </LinkButton>
              }
            >
              {t('settingYourDetailsHint')}
            </Notice>
          </div>
        )}

        {missing.length > 0 && (
          <div className="mt-5">
            <Notice
              tone="warn"
              title={t('handoffMissingTitle')}
              action={
                <LinkButton variant="secondary" href={`/bills/${id}/review`}>
                  {t('edit')}
                </LinkButton>
              }
            >
              <p>{t('handoffMissingHint')}</p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {missing.map((row) => (
                  <li key={row.label}>{row.label}</li>
                ))}
              </ul>
            </Notice>
          </div>
        )}

        <Step number={1} title={t('enrollStep1')}>
          <Card className="divide-y divide-paper-200">
            <FieldGroup label={t('fromYourBill')} rows={fromBill} />
            <FieldGroup label={t('fromYourProfile')} rows={fromProfile} />
          </Card>
          <div className="mt-3">
            <CopyButton value={allValues} label={t('copyAll')} />
          </div>
        </Step>

        <Step number={2} title={t('enrollStep2')}>
          <Notice tone="info">{t('portalNote')}</Notice>
          <LinkButton
            className="mt-3"
            href={PORTAL_URL}
            target="_blank"
            rel="noreferrer noopener"
          >
            {t('openPortal')}
            {/* Was a bare ↗ character. Every other directional mark in this flow is a
                stroked icon that inherits colour and weight; a text glyph inherits
                neither and renders at whatever size the fallback font decides. */}
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
                 className="size-3.5" aria-hidden="true">
              <path d="M5.5 10.5 10.5 5.5M6 5.5h4.5V10" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </LinkButton>
        </Step>

        <Step number={3} title={t('enrollStep3')}>
          {/* The saved number, when there is one. This passed `undefined`
              unconditionally, so coming back to the screen after saving showed an empty
              form — which reads as the coupon having been lost. */}
          <CouponForm
            billId={id}
            fiscalYear={billDate ? fiscalYearOf(adToBs(billDate)) : null}
            existing={coupon?.couponNo}
            submitLabel={t('gotCoupon')}
          />
        </Step>
      </div>
    </AppShell>
  );
}

function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  const { num } = useI18n();
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2.5 text-lg font-bold text-ink-900">
        {/* Crimson, not blue. This is the prize programme's own enrollment flow, which
            is the case the accent is reserved for — see the token comment in
            globals.css. Blue was the generic-UI colour standing in for it. */}
        <span
          aria-hidden="true"
          className="tabular grid size-7 shrink-0 place-items-center rounded-pill bg-crimson-500 text-sm text-white"
        >
          {num(number)}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function FieldGroup({
  label,
  rows,
}: {
  label: string;
  rows: Array<{ label: string; value: string; note?: string }>;
}) {
  const { t } = useI18n();

  return (
    <div className="p-4">
      <p className="label mb-3 text-ink-500">{label}</p>
      <div className="space-y-3">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-ink-500">{row.label}</p>
              {row.value ? (
                <p className="tabular truncate font-semibold text-ink-900">{row.value}</p>
              ) : (
                /* Named as missing rather than drawn as an em dash. A dash is a value
                   in a form that has to be filled completely. */
                <p className="truncate font-semibold text-warn-fg">{t('handoffMissing')}</p>
              )}
              {row.note && <p className="text-xs text-ink-400">{row.note}</p>}
            </div>
            {row.value && <CopyButton value={row.value} label={row.label} />}
          </div>
        ))}
      </div>
    </div>
  );
}
