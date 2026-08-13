/**
 * Turn a camera capture into something worth uploading and reading.
 *
 * The photo is the single largest accuracy lever in this product — larger than the
 * choice of OCR engine — so this runs before anything reads the bill.
 *
 * Three jobs:
 *   1. Fix orientation. iOS photos routinely arrive rotated with the correction
 *      living only in EXIF, and OCR on a sideways receipt returns nothing.
 *   2. Downscale and re-encode. 3–4 MB → ~250 KB, which matters a great deal on
 *      Nepali mobile data and keeps IndexedDB from filling up.
 *   3. Drop EXIF entirely. Bill photos carry GPS by default; re-encoding through a
 *      canvas strips every tag, which is the simplest correct way to do it.
 */

/** Long-edge target for the stored copy. Small enough for IndexedDB and uploads. */
export const MAX_EDGE = 1600;

/**
 * Long-edge target for the copy OCR reads.
 *
 * Measured, not guessed: a real receipt occupying ~40% of a 1600px frame gave Tesseract
 * roughly 8px of x-height, and it found 3 lines out of ~25. Tesseract wants about 20px.
 * Reading a larger copy than we store costs memory for a few seconds and nothing else.
 */
export const OCR_MAX_EDGE = 2600;

/** Long-edge target for the cheap orientation probe. Small on purpose — it's 4 passes. */
export const PROBE_MAX_EDGE = 1000;

export const JPEG_QUALITY = 0.85;

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
  /** Bytes saved by the resize, for the debug readout. */
  originalBytes: number;
}

/**
 * `createImageBitmap` applies EXIF orientation when asked, which avoids
 * hand-parsing the tag. Falls back to an `<img>` for older Safari, which applies
 * orientation itself when decoding.
 */
async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // Fall through — some Safari versions reject the option rather than ignoring it.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'sync';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode the image'));
      img.src = url;
    });
    return img;
  } finally {
    // Safe: the bitmap is already decoded into the element by this point.
    URL.revokeObjectURL(url);
  }
}

function dimensionsOf(source: ImageBitmap | HTMLImageElement) {
  return source instanceof HTMLImageElement
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : { width: source.width, height: source.height };
}

/** Clockwise quarter-turns. EXIF can't fix these — the photo was simply taken sideways. */
export type Rotation = 0 | 90 | 180 | 270;

export interface PrepareOptions {
  rotation?: Rotation;
  /** Long-edge cap. Defaults to the storage size. */
  maxEdge?: number;
  /**
   * Grayscale plus a contrast stretch. Thermal receipts are low-contrast grey-on-grey
   * and the paper is rarely evenly lit, so pushing the histogram to the full range
   * meaningfully helps the engine. Off for the stored copy — the user should see their
   * actual photo, not a processed one.
   */
  enhance?: boolean;
}

export async function prepareImage(
  file: Blob,
  rotationOrOptions: Rotation | PrepareOptions = 0,
): Promise<PreparedImage> {
  const options: PrepareOptions =
    typeof rotationOrOptions === 'number' ? { rotation: rotationOrOptions } : rotationOrOptions;
  const { rotation = 0, maxEdge = MAX_EDGE, enhance = false } = options;

  const source = await decode(file);
  const { width: sourceWidth, height: sourceHeight } = dimensionsOf(source);

  if (!sourceWidth || !sourceHeight) {
    throw new Error('Could not read the image dimensions');
  }

  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  const scaledWidth = Math.round(sourceWidth * scale);
  const scaledHeight = Math.round(sourceHeight * scale);

  // A quarter-turn swaps the canvas dimensions.
  const swaps = rotation === 90 || rotation === 270;
  const width = swaps ? scaledHeight : scaledWidth;
  const height = swaps ? scaledWidth : scaledHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas is unavailable');

  // Better downsampling than the default, which matters for small printed digits.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (rotation !== 0) {
    ctx.translate(width / 2, height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-scaledWidth / 2, -scaledHeight / 2);
  }
  ctx.drawImage(source, 0, 0, scaledWidth, scaledHeight);

  if ('close' in source) source.close();

  if (enhance) stretchContrast(ctx, width, height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', enhance ? 0.92 : JPEG_QUALITY),
  );
  if (!blob) throw new Error('Could not encode the image');

  return { blob, width, height, originalBytes: file.size };
}

/**
 * Grayscale, then rescale luminance to the full 0-255 range.
 *
 * Percentile clipping rather than true min/max, so one dark speck or a blown
 * highlight can't flatten the whole image.
 */
function stretchContrast(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  const histogram = new Uint32Array(256);

  for (let i = 0; i < data.length; i += 4) {
    // Rec. 601 luma — cheap and fine for text.
    const grey = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    const value = grey < 0 ? 0 : grey > 255 ? 255 : Math.round(grey);
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    histogram[value] += 1;
  }

  const pixels = width * height;
  const clip = Math.max(1, Math.round(pixels * 0.005));

  let low = 0;
  let seen = 0;
  while (low < 255 && (seen += histogram[low]) < clip) low += 1;

  let high = 255;
  seen = 0;
  while (high > low && (seen += histogram[high]) < clip) high -= 1;

  const span = high - low;
  if (span < 24) return; // Already flat; stretching would only amplify noise.

  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v += 1) {
    const scaled = ((v - low) * 255) / span;
    lut[v] = scaled < 0 ? 0 : scaled > 255 ? 255 : Math.round(scaled);
  }

  for (let i = 0; i < data.length; i += 4) {
    const value = lut[data[i]];
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
  }

  ctx.putImageData(image, 0, 0);
}

/**
 * Crop a normalised region out of an image, for showing a field's source beside
 * the input. Widened a little and clamped, because a box flush to the glyph edges
 * is hard to read.
 */
export async function cropRegion(
  blob: Blob,
  box: { x: number; y: number; w: number; h: number },
  options: { padX?: number; padY?: number; maxWidth?: number } = {},
): Promise<string> {
  const { padX = 0.02, padY = 0.6, maxWidth = 640 } = options;
  const source = await decode(blob);
  const { width: imageWidth, height: imageHeight } = dimensionsOf(source);

  // Vertical padding is a fraction of the box height so short boxes get relatively
  // more breathing room than tall ones.
  const padPixelsY = box.h * imageHeight * padY;
  const padPixelsX = imageWidth * padX;

  const sx = Math.max(0, box.x * imageWidth - padPixelsX);
  const sy = Math.max(0, box.y * imageHeight - padPixelsY);
  const sw = Math.min(imageWidth - sx, box.w * imageWidth + padPixelsX * 2);
  const sh = Math.min(imageHeight - sy, box.h * imageHeight + padPixelsY * 2);

  const scale = Math.min(3, maxWidth / Math.max(sw, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas is unavailable');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

  if ('close' in source) source.close();
  return canvas.toDataURL('image/jpeg', 0.9);
}

/** Human-readable bytes, for the storage readout in settings. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
