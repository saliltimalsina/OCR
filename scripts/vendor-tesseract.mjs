/**
 * Copy Tesseract's runtime assets out of node_modules and into `public/tesseract/`,
 * so the app serves them from its own origin.
 *
 * Why this exists: by default tesseract.js fetches its worker, wasm core and
 * language data from the jsDelivr CDN — roughly 15 MB on first scan. That breaks
 * three things this product claims:
 *
 *   1. **Offline.** The PWA promises to work without a network, but the first scan
 *      would need a third-party host to be reachable.
 *   2. **Privacy.** Bill data never leaves the device, but the *fact that you are
 *      scanning* would leak to a CDN on every cold start.
 *   3. **Cost.** 15 MB over Nepali mobile data is real money, and an international
 *      CDN round-trip is slow from Kathmandu.
 *
 * It also picks the smaller variants: `lstmOnly` lets us ship the LSTM-only wasm
 * core, and the `4.0.0_best_int` language data is 2.8 MB for English against 10 MB
 * for the default — while being the more accurate model, not the less.
 *
 * Runs on `prebuild` and `predev`, so the output is always reproducible from
 * node_modules and never committed.
 */

import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = process.cwd();
const OUT = path.join(root, 'public', 'tesseract');

/** Languages we load. English carries the digits; Nepali carries the labels. */
const LANGS = ['eng', 'nep'];

/** `_best_int` is the quantised best model — smaller *and* more accurate than fast. */
const DATA_VARIANT = '4.0.0_best_int';

/**
 * The wasm core ships several builds and tesseract.js picks one at runtime from SIMD
 * feature detection, so every LSTM variant has to be present — a device that reports
 * relaxed-SIMD support will 404 if only the plain SIMD build is here.
 *
 * The standalone `.wasm` files are deliberately *not* copied: the binary is inlined in
 * each `.wasm.js` (which is why those are 4 MB rather than 90 KB), and OCR was
 * verified to work without them. Only one variant is ever downloaded per device.
 */
const CORE_FILES = [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
];

const bytes = (n) =>
  n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;

async function copyInto(from, to) {
  await mkdir(path.dirname(to), { recursive: true });
  await cp(from, to);
  return (await stat(to)).size;
}

async function main() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  let total = 0;

  // --- worker script ---
  const worker = require.resolve('tesseract.js/dist/worker.min.js');
  total += await copyInto(worker, path.join(OUT, 'worker.min.js'));

  // --- wasm core ---
  const coreDir = path.dirname(require.resolve('tesseract.js-core/package.json'));
  const available = new Set(await readdir(coreDir));
  for (const file of CORE_FILES) {
    if (!available.has(file)) {
      console.warn(`  ! missing ${file} — SIMD-less devices may fall back to the CDN`);
      continue;
    }
    total += await copyInto(path.join(coreDir, file), path.join(OUT, 'core', file));
  }

  // --- language data ---
  for (const lang of LANGS) {
    const pkg = path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
    const source = path.join(pkg, DATA_VARIANT, `${lang}.traineddata.gz`);
    total += await copyInto(source, path.join(OUT, 'lang', `${lang}.traineddata.gz`));
  }

  console.log(`tesseract assets vendored to public/tesseract — ${bytes(total)} total`);
}

main().catch((cause) => {
  console.error('failed to vendor tesseract assets:', cause.message);
  process.exit(1);
});
