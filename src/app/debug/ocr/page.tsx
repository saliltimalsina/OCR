'use client';

import { useRef, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { BackLink, Button, Card, SectionLabel } from '@/components/ui';
import type { Rotation } from '@/lib/image/prepare';
import { prepareForOcr } from '@/lib/image/ocr-prep';
import { recognise } from '@/lib/ocr/recognise';
import { recogniseWithPaddle, type PaddleModels } from '@/lib/ocr/paddle';
import { extractFields } from '@/lib/rules/extract';

/**
 * OCR bench.
 *
 * Drop a bill photo in and see exactly what Tesseract reads at each orientation,
 * alongside what the extractor makes of it. Built because a real Bhat-Bhateni receipt
 * came back unreadable and "it failed" is not a diagnosis — you need the raw text to
 * tell a rotation problem from an image-quality problem from an extraction problem.
 *
 * This is also the harness for the 200-bill benchmark: it reports per-orientation
 * confidence, line count and field yield for one image at a time.
 */

const ORIENTATIONS: Rotation[] = [0, 90, 180, 270];

/** Preprocessing variants, so each step earns its place on evidence. */
/**
 * Preprocessing variants, so each step earns its place on evidence rather than intuition.
 * The defaults are the first row; the rest are what they were measured against.
 */
const VARIANTS: Array<{
  label: string; crop: boolean; binarise: boolean; psm: string;
  engine?: 'tesseract' | 'paddle'; models?: PaddleModels;
}> = [
  { label: 'paddle tiny (default)', crop: true, binarise: false, psm: '3', engine: 'paddle', models: 'tiny' },
  { label: 'tesseract (fallback)', crop: true, binarise: false, psm: '3' },
];

interface Attempt {
  variant: string;
  cropped: boolean;
  rotation: Rotation;
  ms: number;
  confidence: number;
  lines: number;
  fields: number;
  proved: boolean;
  text: string;
  extracted: Record<string, string>;
}

export default function OcrBenchPage() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [preview, setPreview] = useState<string | null>(null);

  const run = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setAttempts([]);
    const results: Attempt[] = [];

    for (const variant of VARIANTS) {
     for (const rotation of ORIENTATIONS) {
      setBusy(`${variant.label} @ ${rotation}°`);
      const prepared = await prepareForOcr(file, {
        rotation,
        crop: variant.crop,
        binarise: variant.binarise,
      });
      if (rotation === 270 && variant.crop && variant.binarise) {
        setPreview(URL.createObjectURL(prepared.blob));
      }

      const result =
        variant.engine === 'paddle'
          ? await recogniseWithPaddle(prepared.blob, variant.models)
          : await recognise(
              prepared.blob,
              { width: prepared.width, height: prepared.height },
              undefined,
              undefined,
              variant.psm,
            );
      const extraction = extractFields(result.lines);
      const f = extraction.fields;

      results.push({
        variant: variant.label,
        cropped: prepared.crop !== null,
        rotation,
        ms: result.ms,
        confidence: Math.round(result.confidence * 100),
        lines: result.lines.length,
        fields: [f.billNo, f.sellerPan, f.billDateAd, f.total].filter((v) => v !== null).length,
        proved: extraction.amountsProved,
        text: result.text.slice(0, 1200),
        extracted: {
          pan: f.sellerPan ?? '—',
          billNo: f.billNo ?? '—',
          date: f.billDateAd ? f.billDateAd.toDateString() : '—',
          total: f.total === null ? '—' : String(f.total),
          taxable: f.taxable === null ? '—' : String(f.taxable),
          vat: f.vat === null ? '—' : String(f.vat),
        },
      });
      setAttempts([...results]);
     }
    }

    setBusy(null);
  };

  const best = attempts.reduce<Attempt | null>(
    (winner, a) => (winner === null || a.fields > winner.fields ? a : winner),
    null,
  );

  return (
    <AppShell current="/debug/ocr" hideChrome>
      <div className="mx-auto max-w-3xl px-5 py-6">
        <BackLink href="/" />
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink-900">OCR bench</h1>
        <p className="mt-1 text-ink-500">
          Reads one image at every orientation and shows the raw text, so a rotation
          problem can be told apart from an image-quality problem.
        </p>

        <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={run} />
        <Button className="mt-5" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
          {busy ? `Reading ${busy}…` : 'Choose a bill photo'}
        </Button>

        {preview && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={preview} alt="" className="mt-5 w-full rounded-card border border-paper-200" />
        )}

        {best && (
          <Card className="mt-5 p-4">
            <SectionLabel>Best orientation</SectionLabel>
            <p className="text-lg font-bold text-ink-900">
              {best.variant} @ {best.rotation}° — {best.fields}/4 fields
              {best.proved ? ' · 13% proved' : ''}
            </p>
          </Card>
        )}

        <div className="mt-5 space-y-4">
          {attempts.map((a) => (
            <Card key={`${a.variant}-${a.rotation}`} className="p-4">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <p className="text-lg font-bold text-ink-900">
                  {a.variant} @ {a.rotation}°{a.cropped ? '' : ' (uncropped)'}
                </p>
                <p className="tabular text-sm text-ink-500">
                  {a.fields}/4 fields · {a.lines} lines · {a.confidence}% conf · {a.ms} ms
                  {a.proved ? ' · proved' : ''}
                </p>
              </div>

              <dl className="tabular mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                {Object.entries(a.extracted).map(([key, value]) => (
                  <div key={key} className="min-w-0">
                    <dt className="text-ink-400">{key}</dt>
                    <dd className="truncate font-semibold text-ink-900">{value}</dd>
                  </div>
                ))}
              </dl>

              <details className="group mt-3">
                <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-ink-700 [&::-webkit-details-marker]:hidden">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
                       className="size-4 shrink-0 text-ink-400 transition-transform group-open:rotate-90"
                       aria-hidden="true">
                    <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  raw text ({a.text.length} chars)
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-paper-50 p-3 text-xs whitespace-pre-wrap text-ink-700">
                  {a.text || '(nothing)'}
                </pre>
              </details>
            </Card>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
