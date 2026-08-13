'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { FieldRow } from '@/components/review/FieldRow';
import { ItemList } from '@/components/review/ItemList';
import { CategoryPicker } from '@/components/review/CategoryPicker';
import { ScanningView } from '@/components/review/ScanningView';
import {
  BackLink, Button, LinkButton, Notice, ScreenLoading, ScreenNotFound,
} from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { useBill, useBillImage } from '@/lib/store/hooks';
import {
  applyExtraction, findDuplicate, getBill, getImage, replaceImage, updateBill,
} from '@/lib/store/bills';
import { readAndApply } from '@/lib/ocr/pipeline';
import { assistedRead, AssistFailure } from '@/lib/ocr/assist';
import type { FoundField, ReadProgress } from '@/lib/ocr/readBill';
import type { Box } from '@/lib/image/document';
import { prepareImage, type Rotation } from '@/lib/image/prepare';
import { assess } from '@/lib/rules';
import { adToBs, formatBs } from '@/lib/rules/bs-date';
import { parseAmount } from '@/lib/rules/numerals';
import { isValidPan, normalisePan } from '@/lib/rules/pan';
import { isIneligible, isInProgramme } from '@/lib/rules/eligibility';
import type { BBox } from '@/lib/rules/types';

/** `<input type="date">` wants `yyyy-mm-dd` in local time, not an ISO instant. */
function toDateInput(epoch: number | null): string {
  if (epoch === null) return '';
  const d = new Date(epoch);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function fromDateInput(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

export default function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, locale, money } = useI18n();
  const router = useRouter();

  const { data: bill, loading } = useBill(id);
  const { url: photoUrl } = useBillImage(id);
  const [imageBlob, setImageBlob] = useState<Blob>();

  const [ocr, setOcr] = useState<ReadProgress | null>(null);
  /**
   * The parts of the read that persist rather than replace.
   *
   * Every one of these arrives on a single event and then has to survive the dozens that
   * follow. `rotation` is sent once, when orientation settles. `lines` is sent once per
   * engine pass — reading it straight off the latest event made the boxes flash and vanish,
   * because the very next progress tick carries none. And `found` must only ever grow: the
   * engines run in sequence, and the second finding fewer fields does not un-find the
   * first's. Folded here, in the handler that receives the stream.
   */
  const [scan, setScan] = useState<{
    rotation: number;
    lines: Box[];
    found: FoundField[];
  }>({ rotation: 0, lines: [], found: [] });
  const [rotating, setRotating] = useState(false);
  const [assisting, setAssisting] = useState(false);
  const [assistError, setAssistError] = useState<string | null>(null);
  /**
   * How the read ended, not merely whether it threw.
   *
   * This was a boolean set only in the `catch`, so a read that completed and found nothing
   * said nothing — the user got a silent empty form and reasonably concluded the scan had
   * not run. `handwritten` is separated from `unreadable` because the advice is opposite:
   * one is "type it in, no scanner will get this", the other is "retake the photo".
   */
  const [outcome, setOutcome] = useState<'ok' | 'unreadable' | 'handwritten'>('ok');
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState<BBox | null>(null);
  const started = useRef(false);
  /**
   * The user's way out of the wait.
   *
   * `readAndApply` already checks `isCancelled` between every step, so stopping the read is
   * a matter of flipping this — there was simply nothing on screen to flip it, and reloading
   * the page was the only escape from a read that stalled.
   */
  const abandoned = useRef(false);
  const [stopped, setStopped] = useState(false);
  // `t` is re-created when the locale changes. Depending on it inside the read effect
  // would restart an in-flight read on a language switch, so the read reaches it through
  // a ref that is updated in its own effect rather than during render.
  const translate = useRef(t);
  useEffect(() => {
    translate.current = t;
  });

  // Local edit buffer so typing stays responsive and we write on blur/confirm.
  const [draft, setDraft] = useState({ billNo: '', sellerPan: '', date: '', total: '', sellerName: '' });
  const hydrated = useRef(false);

  useEffect(() => {
    getImage(id).then((image) => setImageBlob(image?.blob));
  }, [id]);

  useEffect(() => {
    if (!bill || hydrated.current) return;
    hydrated.current = true;
    setDraft({
      billNo: bill.billNo ?? '',
      sellerPan: bill.sellerPan ?? '',
      date: toDateInput(bill.billDateAd),
      total: bill.total === null ? '' : String(bill.total),
      sellerName: bill.sellerName ?? '',
    });
  }, [bill]);

  /**
   * Read the bill once.
   *
   * Depends on `id` alone — deliberately **not** on `bill`.
   *
   * It used to depend on `bill`, and that was a real bug: `applyExtraction` writes to the
   * store, the store broadcasts, `bill` gets a new identity, and React tears down the very
   * effect that is mid-flight. Its cleanup set `cancelled = true`, so the `finally` never
   * cleared the progress state — the bar stuck at 100% forever and everything gated behind
   * `!reading` (the assist button, the eligibility verdict) never appeared.
   *
   * So the current record is read imperatively inside the effect instead of coming in as a
   * reactive dependency.
   */
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const current = await getBill(id);
      if (cancelled || !current) return;
      if (current.status !== 'captured' || !current.imageId) return;
      if (started.current) return;
      started.current = true;

      try {
        const result = await readAndApply(id, {
          onProgress: (progress) => {
            if (cancelled) return;
            setOcr(progress);
            setScan((previous) => ({
              rotation: progress.rotation ?? previous.rotation,
              // A later pass replaces the batch wholesale — it is a better reading of the
              // same photo, not more of the same one.
              lines: progress.lines ?? previous.lines,
              found: progress.found
                ? [...new Set([...previous.found, ...progress.found])]
                : previous.found,
            }));
          },
          // Either the screen went away, or the user chose to type it in themselves.
          isCancelled: () => cancelled || abandoned.current,
        });
        if (cancelled) return;

        if (result.assistFailure) {
          setAssistError(
            result.assistFailure.kind === 'rate-limited'
              ? rateLimitMessage(result.assistFailure, translate.current)
              // A slow network is a different message from a refusal, and it is the one
              // people on Nepali mobile data will actually hit.
              : result.assistFailure.kind === 'timed-out'
                ? translate.current('assistTimedOut')
                : translate.current('assistFellBack'),
          );
        }

        setOutcome(result.outcome);

        if (result.bill) {
          hydrated.current = true;
          setDraft({
            billNo: result.bill.billNo ?? '',
            sellerPan: result.bill.sellerPan ?? '',
            date: toDateInput(result.bill.billDateAd),
            total: result.bill.total === null ? '' : String(result.bill.total),
            sellerName: result.bill.sellerName ?? '',
          });
        }
      } catch {
        if (!cancelled) setOutcome('unreadable');
      } finally {
        if (!cancelled) setOcr(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id]);

  // Live assessment of the draft, so the 13% check and eligibility update as you type.
  const live = useMemo(() => {
    const total = parseAmount(draft.total);
    const dateEpoch = fromDateInput(draft.date);
    return assess(
      {
        billNo: draft.billNo.trim() || null,
        sellerPan: draft.sellerPan.trim() ? normalisePan(draft.sellerPan) : null,
        billDateAd: dateEpoch === null ? null : new Date(dateEpoch),
        total,
        taxable: bill?.taxable ?? null,
        vat: bill?.vat ?? null,
        sellerName: draft.sellerName.trim() || null,
      },
      {
        paymentMethod: bill?.paymentMethod ?? 'cash',
        purpose: bill?.purpose,
        recipient: bill?.recipient,
        category: bill?.category ?? undefined,
      },
    );
  }, [draft, bill]);

  const persist = useCallback(async () => {
    await updateBill(id, {
      billNo: draft.billNo.trim() || null,
      sellerPan: draft.sellerPan.trim() ? normalisePan(draft.sellerPan) : null,
      billDateAd: fromDateInput(draft.date),
      total: parseAmount(draft.total),
      sellerName: draft.sellerName.trim() || null,
    });
  }, [draft, id]);

  const confirm = async () => {
    await persist();

    const total = parseAmount(draft.total);
    const dateEpoch = fromDateInput(draft.date);
    const pan = normalisePan(draft.sellerPan);

    if (draft.billNo.trim() && pan && dateEpoch !== null && total !== null) {
      const duplicate = await findDuplicate(id, {
        sellerPan: pan,
        billNo: draft.billNo.trim(),
        billDateAd: new Date(dateEpoch),
        total,
      });
      if (duplicate) {
        setDuplicateId(duplicate.id);
        return;
      }
    }

    // Three destinations, because there are three things a saved bill can be:
    // ours to enroll, already enrolled by a wallet, or archive-only.
    if (live.eligibility.eligible) router.push(`/bills/${id}/enroll`);
    else if (isInProgramme(live.eligibility)) router.push(`/bills/${id}/coupon`);
    else router.push(`/bills/${id}`);
  };

  if (loading) {
    return (
      <AppShell current="/scan" hideChrome>
        <ScreenLoading />
      </AppShell>
    );
  }

  if (!bill) {
    return (
      <AppShell current="/scan" hideChrome>
        <ScreenNotFound />
      </AppShell>
    );
  }

  const reading = ocr !== null;
  const bandHint =
    live.band === 'green' ? t('reviewHintGreen')
      : live.band === 'amber' ? t('reviewHintAmber')
        : t('reviewHintRed');
  /*
    The verdict outranks the notices under it.

    It was `text-ink-500` body text while up to five subordinate notices below — duplicate,
    VAT proof, ineligibility, handwritten, assist — each got a full tinted card. The one
    line that tells the user what to do with this screen read as the quietest thing on it.
    Weight and a status colour, not a sixth card: another tinted panel would join the stack
    it is supposed to sit above.
  */
  const bandTone =
    live.band === 'green' ? 'text-ok-fg' : live.band === 'amber' ? 'text-warn-fg' : 'text-ink-900';

  const dateEpoch = fromDateInput(draft.date);
  const panError =
    draft.sellerPan.trim() && !isValidPan(draft.sellerPan) ? t('fieldSellerPan') : null;

  return (
    <AppShell current="/scan" hideChrome>
      {/*
        One wrapper, one clearance.

        The sticky bar's height and the space above it were two independently hand-tuned
        paddings (`pb-32` here, `pb-24` on the rotate block), which is two chances to be
        wrong and no way to fix both at once — and whichever block happened to be last
        was the one that had to carry it. The clearance now sits on the column that
        contains all of them, derived from the same token as the bar's own height.
      */}
      <div className="pb-action-bar">
        <div className="mx-auto max-w-2xl px-5 py-6 sm:py-10">
          {/* Back to *this* bill, not to the whole list. This screen is reached from a bill,
              and every sibling screen (detail, enroll, coupon) returns to it — only this one
              dropped the user at the top of the archive and made them find their place again. */}
          <BackLink href={`/bills/${id}`} />
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink-900">
            {t('reviewTitle')}
          </h1>

          {reading ? (
            /* The read, shown on the bill itself. The bar alone was what people read as a
               hang — see the note in ScanningView. */
            <ScanningView
              progress={ocr}
              rotation={scan.rotation}
              lines={scan.lines}
              found={scan.found}
              photoUrl={photoUrl}
              onCancel={() => {
                abandoned.current = true;
                setStopped(true);
                setOcr(null);
              }}
            />
          ) : (
            <p className={`mt-2 flex items-start gap-2 text-lg leading-snug font-semibold ${bandTone}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                   className="mt-1 size-5 shrink-0" aria-hidden="true">
                {live.band === 'green' ? (
                  <path d="m5 12.5 4.5 4.5L19 7" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                  <>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 8v4.5M12 16h.01" strokeLinecap="round" />
                  </>
                )}
              </svg>
              {bandHint}
            </p>
          )}

          {/* Cancelling is a choice, not a failure, so it gets a neutral notice rather than
              the "could not read" one — the photo is fine and nothing was lost. */}
          {stopped && (
            <div className="mt-5">
              <Notice tone="neutral">{t('scanStopped')}</Notice>
            </div>
          )}

          {/* "We couldn't read this" is a different message from "this doesn't
              qualify" — never style one as the other. And a handwritten bill is neither:
              the photo is fine and the bill counts, the numbers just aren't typeset. */}
          {!reading && outcome === 'handwritten' && (
            <div className="mt-5">
              <Notice tone="info" title={t('handwrittenTitle')}>
                <p>{t('handwrittenHint')}</p>
                <p className="mt-2">{t('handwrittenKeep')}</p>
              </Notice>
            </div>
          )}

          {!reading && outcome === 'unreadable' && (
            <div className="mt-5">
              <Notice tone="neutral" title={t('couldNotRead')}>
                {t('couldNotReadHint')}
              </Notice>
            </div>
          )}

          {duplicateId && (
            <div className="mt-5">
              <Notice
                tone="warn"
                title={t('duplicateTitle')}
                action={
                  <LinkButton variant="secondary" href={`/bills/${duplicateId}`}>
                    {t('viewExisting')}
                  </LinkButton>
                }
              >
                {t('duplicateHint')}
              </Notice>
            </div>
          )}

          <div className="mt-6 space-y-3">
            <FieldRow
              label={t('fieldSellerPan')}
              value={draft.sellerPan}
              onChange={(next) => setDraft((d) => ({ ...d, sellerPan: next }))}
              bbox={bill.boxes.sellerPan}
              imageBlob={imageBlob}
              trust={bill.trust.sellerPan}
              error={panError}
              inputMode="numeric"
              placeholder="123456789"
              onFocusRegion={setZoomed}
              hint={t('panNineDigits')}
            />

            <FieldRow
              label={t('fieldBillNo')}
              value={draft.billNo}
              onChange={(next) => setDraft((d) => ({ ...d, billNo: next }))}
              bbox={bill.boxes.billNo}
              imageBlob={imageBlob}
              trust={bill.trust.billNo}
              onFocusRegion={setZoomed}
            />

            <FieldRow
              label={t('fieldBillDate')}
              value={draft.date}
              onChange={(next) => setDraft((d) => ({ ...d, date: next }))}
              bbox={bill.boxes.billDateAd}
              imageBlob={imageBlob}
              trust={bill.trust.billDateAd}
              type="date"
              // BS shown alongside, because the bill itself is usually printed in BS
              // even though the portal's form takes AD.
              hint={
                dateEpoch === null
                  ? undefined
                  : formatBs(adToBs(new Date(dateEpoch)), locale)
              }
              onFocusRegion={setZoomed}
            />

            <FieldRow
              label={t('fieldTotal')}
              value={draft.total}
              onChange={(next) => setDraft((d) => ({ ...d, total: next }))}
              bbox={bill.boxes.total}
              imageBlob={imageBlob}
              trust={bill.trust.total}
              inputMode="decimal"
              hint={parseAmount(draft.total) !== null ? money(parseAmount(draft.total)!) : undefined}
              onFocusRegion={setZoomed}
            />

            <FieldRow
              label={`${t('fieldMerchant')} · ${t('optional')}`}
              value={draft.sellerName}
              onChange={(next) => setDraft((d) => ({ ...d, sellerName: next }))}
              imageBlob={undefined}
              placeholder="Bhat-Bhateni"
            />
          </div>

          {/* The 13% relation is what proves the total was read correctly, so its
              verdict is stated plainly rather than hidden in a confidence score. */}
          <div className="mt-5">
            {reading ? null : live.proof.proved ? (
              <Notice tone="good">{t('vatCheckPassed')}</Notice>
            ) : live.proof.from.length >= 2 ? (
              <Notice tone="warn">{t('vatCheckFailed')}</Notice>
            ) : live.proof.total !== null ? (
              <Notice tone="neutral">{t('vatCheckUnproved')}</Notice>
            ) : null}
          </div>

          {!reading && isIneligible(live.eligibility) && (
            <div className="mt-4">
              <Notice tone="neutral" title={t('notEligibleTitle')}>
                <ul className="list-disc space-y-1 pl-4">
                  {live.eligibility.reasons
                    .filter((reason) => reason.blocking)
                    .map((reason) => (
                      <li key={reason.code}>{locale === 'ne' ? reason.ne : reason.en}</li>
                    ))}
                </ul>
                <p className="mt-2">{t('notEligibleKeep')}</p>
              </Notice>
            </div>
          )}

          {/* Below the four programme fields, on purpose: these are for the archive and for the
              arithmetic, and must not slow the hand-off down. */}
          {!reading && (
            <>
              <ItemList
                items={bill.items ?? []}
                sum={bill.itemsSum}
                proved={bill.itemsProved}
                total={bill.total}
                money={money}
              />
              <CategoryPicker
                value={bill.category}
                onChange={(next) => void updateBill(id, { category: next })}
              />
            </>
          )}

          {photoUrl && (
            <details className="group mt-6">
              <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-ink-700 [&::-webkit-details-marker]:hidden">
                {/* The browser's default marker is an unstyled black triangle that inherits
                    nothing — no colour, no size, no transition. Hidden in favour of a chevron
                    that matches the icon set and turns as the section opens. */}
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
                     className="size-4 shrink-0 text-ink-400 transition-transform group-open:rotate-90"
                     aria-hidden="true">
                  <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {t('billDetail')}
              </summary>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoUrl}
                alt=""
                className="mt-3 w-full rounded-card border border-paper-200"
              />
            </details>
          )}
        </div>

        {/*
          Escalation to the server model.
        
          Offered only when the on-device read actually came up short — Tesseract is free
          and runs locally, so it stays the default. This is for the creased, compressed,
          angled photos that measurement showed it cannot handle.
        */}
        {/*
          Always offered while a photo exists.
        
          This used to require `needsReview.length > 1`, which meant a read that produced two
          plausible-but-wrong fields left the user with no way to ask for a better one. A
          partly-wrong read is worse than an empty one, so the escalation cannot be gated on
          how confident the local pass happened to look.
        */}
        {bill.imageId && !reading && (
          <div className="mx-auto max-w-2xl px-5">
            <Notice tone="info" title={t('assistTitle')}>
              <p>{t('assistHint')}</p>
              <p className="mt-2 text-xs text-ink-400">{t('assistUpload')}</p>
              <div className="mt-3">
                {/* `busy` rather than a swapped label. This is a server round-trip over a
                    photo — the longest wait in the app — and AskBill.tsx settled the rule
                    for exactly this case: a control that only changes its words reads as
                    a hang, and the next thing a person does is press it again. */}
                <Button
                  variant="secondary"
                  busy={assisting}
                  onClick={async () => {
                    setAssisting(true);
                    setAssistError(null);
                    try {
                      const image = await getImage(id);
                      if (!image) return;
                      const result = await assistedRead(image.blob);
                      // Straight through the same validation as a local read — a model's
                      // failure mode is a confident wrong number.
                      // Overwrite: the user pressed this precisely because the local
                      // read was wrong, so keeping its values would discard the answer
                      // they asked for.
                      const saved = await applyExtraction(
                        id, result.fields, bill.boxes, 'vlm',
                        { overwrite: true, agreed: result.agreed },
                      );
                      if (saved) {
                        setDraft({
                          billNo: saved.billNo ?? '',
                          sellerPan: saved.sellerPan ?? '',
                          date: toDateInput(saved.billDateAd),
                          total: saved.total === null ? '' : String(saved.total),
                          sellerName: saved.sellerName ?? '',
                        });
                      }
                    } catch (cause) {
                      const kind = cause instanceof AssistFailure ? cause.kind : 'failed';
                      const detail = cause instanceof Error ? cause.message : '';
                      setAssistError(
                        kind === 'not-configured' ? t('assistNotSetUp')
                          : kind === 'rate-limited' ? t('assistRateLimited')
                            : kind === 'too-large' ? t('assistTooLarge')
                              // Show the real reason. A generic "couldn't read it" gives the
                              // user nothing to act on and hides configuration problems.
                              : `${t('assistFailed')} ${detail}`.trim(),
                      );
                    } finally {
                      setAssisting(false);
                    }
                  }}
                >
                  {assisting ? t('assistReading') : t('assistCta')}
                </Button>
              </div>
            </Notice>

            {/* Its own notice. This was bare warn-coloured text glued inside the info
                notice above, which is the one status on this screen that did not get the
                standalone treatment every other status here gets. */}
            {assistError && (
              <div className="mt-3">
                <Notice tone="warn" title={t('errorTitle')}>
                  {assistError}
                </Notice>
              </div>
            )}
          </div>
        )}

        {/* Manual rotate. Auto-detection handles the common cases, but a human can see
            the right orientation instantly and this never guesses wrong. */}
        {bill.imageId && (
          <div className="mx-auto max-w-2xl px-5 pt-4">
            <Button
              variant="secondary"
              busy={rotating}
              disabled={reading}
              onClick={async () => {
                setRotating(true);
                try {
                  const image = await getImage(id);
                  if (!image) return;
                  const rotated = await prepareImage(image.blob, 90 as Rotation);
                  await replaceImage(id, rotated);
                  started.current = false;
                  hydrated.current = false;
                  // Re-read at the new orientation.
                  router.refresh();
                  window.location.reload();
                } finally {
                  setRotating(false);
                }
              }}
            >
              {/* The rotate glyph is the button's idle icon; while the re-read is in flight
                  `busy` puts the spinner in its place rather than leaving a static icon
                  beside changed text. */}
              {!rotating && (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
                     className="size-4" aria-hidden="true">
                  <path d="M4 12a8 8 0 1 1 2.5 5.8" strokeLinecap="round" />
                  <path d="M4 7v5h5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {t('rotateAndReread')}
            </Button>
          </div>
        )}
      </div>

      {/* Sticky action bar — the confirm is always reachable without scrolling back.
          Its height is the `--action-bar-h` token, and the clearance above it is the
          `.pb-action-bar` utility derived from the same value, so the two cannot drift
          and the Nepali metrics are handled once in globals.css. */}
      <div className="fixed inset-x-0 bottom-0 flex min-h-[var(--action-bar-h)] items-center border-t border-paper-200 bg-paper-0/95 px-5 py-3 backdrop-blur">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3">
          {/* `min-h` rather than a fixed height, and no wrapping on the labels: the token
              is the bar's intended height, not a clamp that could clip a longer string. */}
          <Button variant="secondary" className="whitespace-nowrap" onClick={persist}>
            {t('save')}
          </Button>
          <Button full onClick={confirm} disabled={reading}>
            {live.eligibility.eligible
              ? t('continueAction')
              : isInProgramme(live.eligibility)
                ? t('addCouponCta')
                : t('archiveOnlyCta')}
          </Button>
        </div>
      </div>

      {zoomed && photoUrl && (
        <ZoomOverlay url={photoUrl} bbox={zoomed} onClose={() => setZoomed(null)} />
      )}
    </AppShell>
  );
}

/**
 * Full photo with the field's region outlined, for when the crop isn't enough
 * context to judge by.
 */
function ZoomOverlay({
  url,
  bbox,
  onClose,
}: {
  url: string;
  bbox: BBox;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const closeRef = useRef<HTMLButtonElement>(null);

  /*
    A dialog has to behave like one.

    It had `role="dialog"` and an Escape handler and nothing else — no initial focus, so a
    keyboard user's focus stayed on the field behind it; no trap, so Tab walked out of the
    dialog into a page it was covering; and no visible close control, so the only way out
    was Escape or guessing that the backdrop was clickable. The role was a claim the
    behaviour did not back up.
  */
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      // Two focusable elements at most, and only the close button is reachable, so the
      // trap is simply "keep focus here" rather than a tab-order ring.
      if (event.key === 'Tab') {
        event.preventDefault();
        closeRef.current?.focus();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('billDetail')}
      onClick={onClose}
      className="fixed inset-0 z-50 grid place-items-center bg-ink-900/80 p-4"
    >
      <div className="relative max-h-full max-w-3xl overflow-auto">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" className="block w-full" />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute rounded-sm border-2 border-crimson-500 shadow-[0_0_0_9999px_rgba(25,23,18,0.45)]"
          style={{
            left: `${bbox.x * 100}%`,
            top: `${bbox.y * 100}%`,
            width: `${bbox.w * 100}%`,
            height: `${bbox.h * 100}%`,
          }}
        />
      </div>

      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label={t('cancel')}
        className="absolute top-4 right-4 grid size-11 place-items-center rounded-pill bg-paper-0 text-ink-900 shadow-high transition-colors hover:bg-paper-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
             className="size-5" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Turn a rate-limit failure into something actionable.
 *
 * Google reports how long the quota window has left, so "try again in 12 seconds" is
 * available and is worth far more than "too many requests".
 */
function rateLimitMessage(cause: unknown, t: (key: 'assistRateLimited' | 'assistRetryIn') => string): string {
  const seconds = cause instanceof AssistFailure ? cause.retryAfter : undefined;
  if (seconds === undefined) return t('assistRateLimited');
  return `${t('assistRetryIn')} (${seconds}s)`;
}
