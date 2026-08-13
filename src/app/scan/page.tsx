'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { BackLink, Button, Card, LinkButton, Notice, SectionLabel } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { prepareImage } from '@/lib/image/prepare';
import { prewarm } from '@/lib/ocr/recognise';
import { createBillFromCapture, createBlankBill } from '@/lib/store/bills';
import { BulkUpload } from '@/components/scan/BulkUpload';
import type { PaymentMethod } from '@/lib/rules/types';

const PORTAL_URL = 'https://prize.ird.gov.np';

/**
 * Capture.
 *
 * Two separate questions, which an earlier version wrongly collapsed into one:
 *
 *   Can this bill be **saved**?    Always. The archive is a first-class purpose —
 *                                  electricity bills and QR payments included.
 *   Can it be **enrolled** by us?  Only cash bills that pass the programme's rules.
 *
 * So payment method is asked first, but it changes what happens *after* the save,
 * not whether a save is offered. Enrollment is still hard-gated: QR and card bills
 * are already enrolled by the bank or wallet, and enrolling one again is a duplicate
 * entry the portal attaches penalties to.
 */
export default function ScanPage() {
  const { t } = useI18n();
  const [method, setMethod] = useState<PaymentMethod | null>(null);

  /*
    Warm the OCR bundle as soon as this screen opens.

    It was only bound to `onMouseEnter` and `onFocus` on the capture button, which is a
    desktop-only trigger: phones have no hover, so on the platform the whole flow is designed
    around the prewarm effectively never ran, and the wasm load landed inside the read where
    the user is watching a progress bar. Opening this screen is a strong enough signal of
    intent — a scan is the only thing here.
  */
  useEffect(() => {
    prewarm();
  }, []);

  return (
    /*
      Chrome is hidden on a phone — a vertical nav column above a capture flow would push the
      camera button below the fold — but kept from `xl` up, where hiding it stranded a
      phone-width column in the middle of a desktop window with no way back into the app.
    */
    <AppShell current="/scan" hideChromeBelowXl>
      <div className="mx-auto w-full max-w-2xl px-5 py-6 sm:py-10 xl:max-w-6xl xl:px-8 xl:py-10">
        <div className="xl:hidden">
          <BackLink href="/" />
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink-900 xl:mt-0 xl:text-3xl">
          {t('scanTitle')}
        </h1>

        {/*
          Two columns from `xl`, because a capture flow at desktop width was leaving roughly a
          thousand pixels of empty page below itself. The guidance and the tips already existed;
          they were simply stacked below the fold on a column shaped for a phone. Beside the
          controls they are read at the moment they are useful.
        */}
        <div className="mt-6 xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start xl:gap-8">
          <div className="space-y-5">
            <PaymentChoice value={method} onChange={setMethod} />

            {method === 'electronic' && <AutoEnrolledNote />}
            {method && <Capture paymentMethod={method} />}
          </div>

          <aside className="mt-6 xl:mt-0">
            <PhotoGuidance />
          </aside>
        </div>
      </div>
    </AppShell>
  );
}

function PaymentChoice({
  value,
  onChange,
}: {
  value: PaymentMethod | null;
  onChange: (next: PaymentMethod) => void;
}) {
  const { t } = useI18n();

  const options: Array<{ id: PaymentMethod; label: string; hint: string }> = [
    { id: 'cash', label: t('paymentCash'), hint: t('paymentCashHint') },
    { id: 'electronic', label: t('paymentElectronic'), hint: t('paymentElectronicHint') },
  ];

  return (
    <fieldset>
      <legend className="mb-1 text-lg font-bold text-ink-900">{t('paymentQuestion')}</legend>
      {/* Was `paymentCashHint`, which printed the cash card's own hint twice on one screen. */}
      <p className="mb-3 text-sm text-ink-500">{t('paymentWhy')}</p>

      <div className="grid gap-3 sm:grid-cols-2">
        {options.map((option) => {
          const selected = value === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onChange(option.id)}
              aria-pressed={selected}
              className={`rounded-card border-2 p-4 text-left transition-colors ${
                selected
                  ? 'border-blue-500 bg-blue-50'
                  : 'border-paper-200 bg-paper-0 hover:border-paper-300'
              }`}
            >
              <span className="flex items-center gap-2 font-semibold text-ink-900">
                <span
                  aria-hidden="true"
                  className={`grid size-4 place-items-center rounded-pill border-2 ${
                    selected ? 'border-blue-500' : 'border-paper-300'
                  }`}
                >
                  {selected && <span className="size-2 rounded-pill bg-blue-500" />}
                </span>
                {option.label}
              </span>
              <span className="mt-1.5 block text-sm text-ink-500">{option.hint}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * Explains what happens to a QR/card bill: it is already in the programme, its
 * coupon lives in the wallet app, and it can still be kept here for the record —
 * with the coupon pasted in so one list covers everything.
 */
function AutoEnrolledNote() {
  const { t } = useI18n();
  return (
    <Notice tone="info" title={t('scanElectronicWhere')}>
      <p>{t('scanElectronicSteps')}</p>
      <p className="mt-2">{t('scanElectronicKeep')}</p>
      <div className="mt-3">
        <LinkButton
          variant="secondary"
          href={PORTAL_URL}
          target="_blank"
          rel="noreferrer noopener"
        >
          prize.ird.gov.np
        </LinkButton>
      </div>
    </Notice>
  );
}

/**
 * What makes a bill readable, stated where it can be acted on.
 *
 * Measured on real bills: the largest single cause of an unreadable scan is a receipt filling
 * a small part of the frame, which leaves the print below the size any engine can resolve.
 * These four lines are the cheapest accuracy work in the product — and until now they sat
 * inside the capture card, which on a phone means below the button and on a desktop meant
 * halfway down an otherwise empty page.
 */
function PhotoGuidance() {
  const { t } = useI18n();
  return (
    <Card className="p-5">
      <SectionLabel>{t('scanTakePhotoHintTitle')}</SectionLabel>
      <p className="text-sm leading-relaxed text-ink-500">{t('scanTakePhotoHint')}</p>
      <ul className="mt-3 space-y-2 text-sm text-ink-700">
        {(['scanTip1', 'scanTip2', 'scanTip3', 'scanTip4'] as const).map((tip) => (
          <li key={tip} className="flex gap-2.5">
            <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-chip bg-crimson-500" />
            {t(tip)}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs leading-relaxed text-ink-400">{t('scanTipWhy')}</p>
    </Card>
  );
}

function Capture({ paymentMethod }: { paymentMethod: PaymentMethod }) {
  const { t } = useI18n();
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setBusy(true);
    setError(null);
    try {
      // Rotate, downscale, re-encode — which also strips EXIF, GPS included.
      const prepared = await prepareImage(file);
      // Save before reading. A crash or a bad OCR pass must never lose a bill.
      const billId = await createBillFromCapture({
        paymentMethod,
        blob: prepared.blob,
        width: prepared.width,
        height: prepared.height,
      });
      router.push(`/bills/${billId}/review`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errorTitle'));
      setBusy(false);
    }
  };

  const startManual = async () => {
    setBusy(true);
    try {
      const billId = await createBlankBill(paymentMethod);
      router.push(`/bills/${billId}/review`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errorTitle'));
      setBusy(false);
    }
  };

  return (
    <>
      <Card className="p-5">
        <SectionLabel>{t('scanTakePhoto')}</SectionLabel>
        {/* The framing guidance lives in `PhotoGuidance`, beside this on desktop and below it
            on a phone — it was previously repeated between the button and the tips list. */}
        <p className="text-sm leading-relaxed text-ink-500">{t('scanTakePhotoLead')}</p>

        {/*
          The OS camera, not getUserMedia. It gives autofocus, HDR and exposure
          control; a canvas grab off a video stream gives none of that, and iOS
          Safari exposes no torch on a stream — which matters on glossy thermal
          receipts.
        */}
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleFile}
        />

        <Button
          full
          className="mt-4"
          disabled={busy}
          onMouseEnter={prewarm}
          onFocus={prewarm}
          onClick={() => fileInput.current?.click()}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
               className="size-5" aria-hidden="true">
            <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1-1.8h6.6l1 1.8h1.2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" strokeLinejoin="round" />
            <circle cx="12" cy="12.5" r="3.5" />
          </svg>
          {busy ? t('preparing') : t('scanTakePhoto')}
        </Button>
      </Card>

      <Divider label={t('scanOr')} />

      {/* Desktop-shaped work: a batch of photos already synced off the phone. */}
      <BulkUpload paymentMethod={paymentMethod} />

      <Divider label={t('scanOr')} />

      {/*
        Manual entry is a first-class path, not a fallback. Four fields take twenty
        seconds, and having this here means the product works before OCR is good.
      */}
      <Card className="p-5">
        <SectionLabel>{t('scanManual')}</SectionLabel>
        <p className="text-sm text-ink-500">{t('scanManualHint')}</p>
        <Button variant="secondary" full className="mt-4" disabled={busy} onClick={startManual}>
          {t('scanManual')}
        </Button>
      </Card>

      {error && <Notice tone="warn" title={t('errorTitle')}>{error}</Notice>}
    </>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-ink-400">
      <span className="h-px flex-1 bg-paper-200" />
      {label}
      <span className="h-px flex-1 bg-paper-200" />
    </div>
  );
}
