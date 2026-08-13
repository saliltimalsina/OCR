/**
 * Find the bill in the photo, and binarise it for OCR.
 *
 * Why this exists: a receipt photographed on a table typically fills less than half the
 * frame. Everything outside it is wasted resolution *and* it poisons any global contrast
 * adjustment, because the histogram is dominated by the table rather than the paper.
 * Cropping to the document was worth more than every other local improvement combined.
 *
 * Deliberately dependency-free. Otsu thresholding and Sauvola binarisation are both
 * short, and pulling in OpenCV-wasm to do them would cost several megabytes on a product
 * whose whole point is being cheap to load.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Otsu's method: the grey level that best separates the histogram into two classes.
 * Used here to tell paper from background.
 */
export function otsuThreshold(grey: Uint8ClampedArray): number {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < grey.length; i += 1) histogram[grey[i]] += 1;

  const total = grey.length;
  let sum = 0;
  for (let v = 0; v < 256; v += 1) sum += v * histogram[v];

  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let bestVariance = -1;

  for (let v = 0; v < 256; v += 1) {
    weightBackground += histogram[v];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;

    sumBackground += v * histogram[v];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const between =
      weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;

    if (between > bestVariance) {
      bestVariance = between;
      best = v;
    }
  }

  return best;
}

/** Convert RGBA pixels to a single grey plane, Rec. 601 luma. */
export function toGrey(data: Uint8ClampedArray, pixels: number): Uint8ClampedArray {
  const grey = new Uint8ClampedArray(pixels);
  for (let i = 0, p = 0; p < pixels; i += 4, p += 1) {
    grey[p] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
  }
  return grey;
}

/** The longest run of `true` in a boolean array, as [start, endInclusive]. */
function longestRun(flags: Uint8Array): [number, number] | null {
  let bestStart = -1;
  let bestLength = 0;
  let start = -1;

  for (let i = 0; i <= flags.length; i += 1) {
    if (i < flags.length && flags[i]) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      const length = i - start;
      if (length > bestLength) {
        bestLength = length;
        bestStart = start;
      }
      start = -1;
    }
  }

  return bestStart === -1 ? null : [bestStart, bestStart + bestLength - 1];
}

/** A row or column counts as "paper" when this share of it is bright. */
const COVERAGE = 0.35;

/** Reject a detection covering less than this share of the frame — probably noise. */
const MIN_AREA = 0.06;

/** Reject one covering nearly everything — nothing was actually found. */
const MAX_AREA = 0.92;

/**
 * Locate the document as a bounding box, normalised 0-1, or null when we aren't
 * confident.
 *
 * Row and column projections rather than connected components: a receipt on a table is
 * one bright blob on a dark ground, and projections are both simpler and harder to
 * mislead than a component walk over JPEG noise.
 *
 * Returning null is a real answer. A bill photographed on a *white* table has no
 * bright/dark separation to find, and a wrong crop would cut the total off the bill —
 * far worse than not cropping at all.
 */
export function detectDocument(
  grey: Uint8ClampedArray,
  width: number,
  height: number,
): Box | null {
  const threshold = otsuThreshold(grey);

  // Paper is the brighter class. If the two classes are barely separated there is no
  // document edge to find, so don't invent one.
  let brightCount = 0;
  for (let i = 0; i < grey.length; i += 1) if (grey[i] > threshold) brightCount += 1;
  const brightShare = brightCount / grey.length;
  if (brightShare < 0.04 || brightShare > 0.95) return null;

  const rowIsPaper = new Uint8Array(height);
  for (let y = 0; y < height; y += 1) {
    let bright = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) if (grey[row + x] > threshold) bright += 1;
    rowIsPaper[y] = bright >= width * COVERAGE ? 1 : 0;
  }

  const rows = longestRun(rowIsPaper);
  if (!rows) return null;
  const [top, bottom] = rows;

  // Columns are measured only within the row band, so the table above and below can't
  // drag the horizontal extent outwards.
  const colIsPaper = new Uint8Array(width);
  const bandHeight = bottom - top + 1;
  for (let x = 0; x < width; x += 1) {
    let bright = 0;
    for (let y = top; y <= bottom; y += 1) if (grey[y * width + x] > threshold) bright += 1;
    colIsPaper[x] = bright >= bandHeight * COVERAGE ? 1 : 0;
  }

  const cols = longestRun(colIsPaper);
  if (!cols) return null;
  const [left, right] = cols;

  const boxWidth = right - left + 1;
  const boxHeight = bottom - top + 1;
  const area = (boxWidth * boxHeight) / (width * height);

  if (area < MIN_AREA || area > MAX_AREA) return null;
  // A sliver is a reflection or a table edge, not a bill.
  if (boxWidth < width * 0.12 || boxHeight < height * 0.12) return null;

  return {
    x: left / width,
    y: top / height,
    w: boxWidth / width,
    h: boxHeight / height,
  };
}

/**
 * Sauvola local binarisation.
 *
 * Thermal receipts are grey-on-grey and rarely evenly lit — one end in shadow, a glare
 * band across the middle. A single global threshold loses whole regions, so each pixel
 * is compared against the mean and variance of its own neighbourhood instead. Integral
 * images make the window lookups O(1), which is what keeps this usable on a phone.
 */
export function sauvola(
  grey: Uint8ClampedArray,
  width: number,
  height: number,
  options: { window?: number; k?: number } = {},
): Uint8ClampedArray {
  // Window should span a character or two: too small erodes strokes, too large behaves
  // like a global threshold.
  const requested = options.window ?? Math.max(15, Math.round(Math.max(width, height) / 45));
  const window = requested % 2 === 0 ? requested + 1 : requested;
  const k = options.k ?? 0.25;
  const R = 128;
  const radius = Math.floor(window / 2);

  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  const sumSquares = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    let rowSquares = 0;
    for (let x = 0; x < width; x += 1) {
      const value = grey[y * width + x];
      rowSum += value;
      rowSquares += value * value;
      sum[(y + 1) * stride + (x + 1)] = sum[y * stride + (x + 1)] + rowSum;
      sumSquares[(y + 1) * stride + (x + 1)] = sumSquares[y * stride + (x + 1)] + rowSquares;
    }
  }

  const out = new Uint8ClampedArray(grey.length);

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);

    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const count = (y1 - y0 + 1) * (x1 - x0 + 1);

      const a = y0 * stride + x0;
      const b = y0 * stride + (x1 + 1);
      const c = (y1 + 1) * stride + x0;
      const d = (y1 + 1) * stride + (x1 + 1);

      const total = sum[d] - sum[b] - sum[c] + sum[a];
      const totalSquares = sumSquares[d] - sumSquares[b] - sumSquares[c] + sumSquares[a];

      const mean = total / count;
      const variance = Math.max(0, totalSquares / count - mean * mean);
      const threshold = mean * (1 + k * (Math.sqrt(variance) / R - 1));

      out[y * width + x] = grey[y * width + x] > threshold ? 255 : 0;
    }
  }

  return out;
}

/** Write a grey plane back into an RGBA buffer in place. */
export function greyToRgba(grey: Uint8ClampedArray, data: Uint8ClampedArray): void {
  for (let i = 0, p = 0; p < grey.length; i += 4, p += 1) {
    data[i] = grey[p];
    data[i + 1] = grey[p];
    data[i + 2] = grey[p];
    data[i + 3] = 255;
  }
}
