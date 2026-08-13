'use client';

/**
 * Build the image OCR actually reads.
 *
 * Separate from `prepare.ts` on purpose: that produces the copy the *user* keeps, which
 * should look like the photo they took. This produces something optimised for a machine —
 * cropped, upright and greyscaled — and is thrown away afterwards.
 *
 * Order matters, and each step is here because measurement showed the previous version
 * failing without it:
 *
 *   1. **Crop to the bill.** A receipt filling ~40% of the frame wastes most of the
 *      resolution and poisons any global contrast adjustment with table pixels.
 *   2. **Rotate.** People photograph long receipts in landscape; Tesseract cannot read
 *      sideways text and EXIF can't help, because the paper really was turned.
 *   3. **Size to the crop, and never upscale.** Fitting the *bill* to the target edge
 *      rather than the whole frame is what stops the receipt's own pixels being thrown
 *      away. Interpolating beyond native measurably hurts — see the note on `scale`.
 *   4. **Greyscale only.** Local binarisation is available but off by default; it raised
 *      line counts and lowered confidence on real thermal print. See `binarise`.
 */

import { detectDocument, greyToRgba, sauvola, toGrey, type Box } from './document';
import type { Rotation } from './prepare';

/** Long edge of the image handed to Tesseract, measured across the cropped bill. */
export const OCR_TARGET_EDGE = 2400;

/** Detection runs on a small copy — the bill's outline survives aggressive downscaling. */
const DETECT_EDGE = 480;

export interface OcrImage {
  blob: Blob;
  width: number;
  height: number;
  /**
   * The crop taken, normalised against the **rotated full frame**, or null when none was
   * confident enough to take. Field boxes come back relative to the cropped image, so
   * this is what maps them home to the stored photo.
   */
  crop: Box | null;
}

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // Some Safari versions reject the option rather than ignoring it.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode the image'));
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const sizeOf = (source: ImageBitmap | HTMLImageElement) =>
  source instanceof HTMLImageElement
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : { width: source.width, height: source.height };

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Draw `source` rotated, at `scale`, into a fresh canvas sized for the rotation.
 */
function drawRotated(
  source: ImageBitmap | HTMLImageElement,
  sourceWidth: number,
  sourceHeight: number,
  rotation: Rotation,
  scale: number,
) {
  const drawWidth = Math.max(1, Math.round(sourceWidth * scale));
  const drawHeight = Math.max(1, Math.round(sourceHeight * scale));
  const swaps = rotation === 90 || rotation === 270;

  const { canvas, ctx } = makeCanvas(
    swaps ? drawHeight : drawWidth,
    swaps ? drawWidth : drawHeight,
  );

  if (rotation !== 0) {
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-drawWidth / 2, -drawHeight / 2);
  }
  ctx.drawImage(source, 0, 0, drawWidth, drawHeight);

  return { canvas, ctx };
}

export interface OcrPrepOptions {
  rotation?: Rotation;
  targetEdge?: number;
  /** Skip document detection. Used by the bench to compare with and without. */
  crop?: boolean;
  /**
   * Local binarisation. **Off by default, on evidence.** On a real compressed thermal
   * receipt Sauvola raised the line count but dropped confidence from 54% to 27% at the
   * correct orientation — hard thresholding destroys the soft edges JPEG leaves on thin
   * thermal strokes, and promotes noise to "text". Kept switchable because it may still
   * win on a crisp, evenly-lit scan; the 200-bill benchmark is where that gets settled.
   */
  binarise?: boolean;
}

export async function prepareForOcr(
  file: Blob,
  options: OcrPrepOptions = {},
): Promise<OcrImage> {
  const {
    rotation = 0,
    targetEdge = OCR_TARGET_EDGE,
    crop: shouldCrop = true,
    binarise = false,
  } = options;

  const source = await decode(file);
  const { width: rawWidth, height: rawHeight } = sizeOf(source);
  if (!rawWidth || !rawHeight) throw new Error('Could not read the image dimensions');

  // --- 1. find the bill, on a small rotated copy ---
  let crop: Box | null = null;

  if (shouldCrop) {
    const detectScale = Math.min(1, DETECT_EDGE / Math.max(rawWidth, rawHeight));
    const detect = drawRotated(source, rawWidth, rawHeight, rotation, detectScale);
    const pixels = detect.canvas.width * detect.canvas.height;
    const image = detect.ctx.getImageData(0, 0, detect.canvas.width, detect.canvas.height);
    crop = detectDocument(toGrey(image.data, pixels), detect.canvas.width, detect.canvas.height);
  }

  // --- 2 & 3. rotate, then size so the *crop* hits the target edge ---
  const rotatedWidth = rotation === 90 || rotation === 270 ? rawHeight : rawWidth;
  const rotatedHeight = rotation === 90 || rotation === 270 ? rawWidth : rawHeight;

  const cropWidth = crop ? rotatedWidth * crop.w : rotatedWidth;
  const cropHeight = crop ? rotatedHeight * crop.h : rotatedHeight;

  // Never upscale.
  //
  // An earlier version interpolated the crop up to the target edge on the theory that
  // bigger glyphs read better. Measured on a clean receipt: at native 1200px it read
  // 94% confidence and the 13% relation *proved*; interpolated 2× to 2400px it dropped
  // to 90% and lost the taxable and VAT lines entirely. Interpolation adds no
  // information and softens exactly the thin strokes that matter.
  //
  // Cropping is what actually recovers resolution: sizing the *bill* to the target
  // instead of the whole frame means the receipt's own pixels stop being thrown away.
  const scale = Math.min(1, targetEdge / Math.max(cropWidth, cropHeight));

  const full = drawRotated(source, rawWidth, rawHeight, rotation, scale);
  if ('close' in source) source.close();

  const sx = crop ? Math.round(crop.x * full.canvas.width) : 0;
  const sy = crop ? Math.round(crop.y * full.canvas.height) : 0;
  const sw = crop ? Math.round(crop.w * full.canvas.width) : full.canvas.width;
  const sh = crop ? Math.round(crop.h * full.canvas.height) : full.canvas.height;

  const { canvas, ctx } = makeCanvas(Math.max(1, sw), Math.max(1, sh));
  ctx.drawImage(full.canvas, sx, sy, sw, sh, 0, 0, sw, sh);

  // --- 4. grey, then local threshold ---
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const grey = toGrey(image.data, canvas.width * canvas.height);
  const processed = binarise ? sauvola(grey, canvas.width, canvas.height) : grey;
  greyToRgba(processed, image.data);
  ctx.putImageData(image, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) =>
    // PNG for a binarised image: JPEG ringing around hard black/white edges is exactly
    // the artefact that costs characters.
    canvas.toBlob(resolve, binarise ? 'image/png' : 'image/jpeg', 0.95),
  );
  if (!blob) throw new Error('Could not encode the image');

  return { blob, width: canvas.width, height: canvas.height, crop };
}

/**
 * Map a box measured on the cropped OCR image back onto the rotated full frame, so the
 * correction UI can show crops from the photo the user actually kept.
 */
export function mapBoxToFrame(box: Box, crop: Box | null): Box {
  if (!crop) return box;
  return {
    x: crop.x + box.x * crop.w,
    y: crop.y + box.y * crop.h,
    w: box.w * crop.w,
    h: box.h * crop.h,
  };
}
