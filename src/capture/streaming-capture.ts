/**
 * Captures a rectangle as small screenshot tiles and feeds them, band by band, into the streaming
 * PNG writer. Memory use is bounded by one band (a few tens of MB), not by the whole picture, so
 * pictures past Chromium's 268 MP canvas area cap can still be made on a low-memory machine.
 * The file is written to OPFS and only its path is returned; the picture never becomes one big
 * base64 string in the worker.
 */
import { en } from "../i18n/en";
import { decodeBase64 } from "../shared/base64";
import { CANVAS_MAX_SIDE, DEFAULT_CAPS, STREAM_MAX_PIXELS, type Caps } from "../shared/caps";
import { CaptureError } from "../shared/errors";
import { openOpfsSink, removeOpfsFile } from "../shared/opfs";
import type { CommandSender } from "./debugger-session";
import { captureTile, tileLimits } from "./tiled-capture";
import { PngStreamEncoder } from "./streaming-png";

export interface StreamedRectOptions {
  caps?: Caps;
  /** OPFS file name to write; normally from streamFileName(jobId). */
  path: string;
  /** Height of the first slice in CSS pixels; matches the tiled path's sticky-element behavior. */
  firstScreenCssHeight?: number;
  /** Runs once after the first screen has been captured and before the rest of the page. */
  afterFirstScreen?: () => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

export interface StreamedRectResult {
  path: string;
  width: number;
  height: number;
  tiles: number;
}

export interface StreamBand {
  cssY: number;
  cssH: number;
  outH: number;
  afterFirst: boolean;
}

export interface StreamColumn {
  x: number;
  width: number;
}

export interface StreamPlan {
  outW: number;
  outH: number;
  tileW: number;
  tileH: number;
  bands: StreamBand[];
  columns: StreamColumn[];
  tiles: number;
}

/** The band height in device pixels that keeps one band comfortably in memory. */
function bandPixelLimit(caps: Caps): number {
  if (caps.maxTilePixels <= 4_000_000) return 8_000_000;
  if (caps.maxTilePixels <= 12_000_000) return 16_000_000;
  return 32_000_000;
}

/**
 * Splits a capture rectangle into capture bands and tile columns. Pure, so the band and first-screen
 * rules can be tested without a browser. `firstScreenCssHeight` starts the second band exactly at
 * the first screen edge so sticky elements can be cleared there.
 */
export function planStream(
  rectWidth: number,
  rectHeight: number,
  dpr: number,
  caps: Caps = DEFAULT_CAPS,
  firstScreenCssHeight?: number,
): StreamPlan {
  const outW = Math.round(rectWidth * dpr);
  const outH = Math.round(rectHeight * dpr);
  const { tileW, tileH } = tileLimits(rectWidth, dpr, caps);
  const maxBandDevH = Math.max(1, Math.floor(bandPixelLimit(caps) / outW));
  const bandCssH = Math.max(1, Math.min(tileH, Math.floor(maxBandDevH / dpr)));
  const rawFirst = firstScreenCssHeight === undefined ? 0 : Math.round(firstScreenCssHeight);
  const firstEnd = rawFirst > 0 ? Math.min(rectHeight, rawFirst) : 0;
  const useFirst = firstEnd > 0 && firstEnd < rectHeight;

  const bands: StreamBand[] = [];
  let y = 0;
  while (y < rectHeight) {
    let cssH = Math.min(bandCssH, rectHeight - y);
    let afterFirst = false;
    if (useFirst && y < firstEnd && y + cssH >= firstEnd) {
      cssH = firstEnd - y;
      afterFirst = true;
    }
    const outY = Math.round(y * dpr);
    const outEnd = Math.round((y + cssH) * dpr);
    bands.push({ cssY: y, cssH, outH: Math.max(1, outEnd - outY), afterFirst });
    y += cssH;
  }

  const columns: StreamColumn[] = [];
  for (let x = 0; x < rectWidth; x += tileW) {
    columns.push({ x, width: Math.min(tileW, rectWidth - x) });
  }
  return { outW, outH, tileW, tileH, bands, columns, tiles: bands.length * columns.length };
}

/** True when any sampled pixel has alpha above zero. Reuses the caller's small sample canvas. */
function hasInk(
  ctx: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  small: OffscreenCanvasRenderingContext2D | null,
): boolean {
  if (!small) return true;
  small.clearRect(0, 0, 32, 32);
  small.drawImage(ctx.canvas, 0, 0, width, height, 0, 0, 32, 32);
  const data = small.getImageData(0, 0, 32, 32).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
  return false;
}

/** Captures `rect` in streaming bands to an OPFS PNG file. */
export async function captureStreamingPngRect(
  cdp: CommandSender,
  rect: { x: number; y: number; width: number; height: number },
  dpr: number,
  options: StreamedRectOptions,
): Promise<StreamedRectResult> {
  const caps = options.caps ?? DEFAULT_CAPS;
  const outW = Math.round(rect.width * dpr);
  const outH = Math.round(rect.height * dpr);
  if (outW < 1 || outH < 1) throw new CaptureError("IMAGE_INVALID", "The area to capture is empty.");
  if (outW > CANVAS_MAX_SIDE || outH > CANVAS_MAX_SIDE || outW * outH > STREAM_MAX_PIXELS) {
    throw new CaptureError("TOO_LARGE", "The picture is larger than streaming PNG can write.");
  }

  const plan = planStream(rect.width, rect.height, dpr, caps, options.firstScreenCssHeight);
  const { bands, columns, tiles: total } = plan;
  const sink = await openOpfsSink(options.path);
  let encoder: PngStreamEncoder | null = null;
  try {
    encoder = await PngStreamEncoder.create({ width: outW, height: outH, sink });
    let done = 0;
    let sawInk = false;
    const sample = new OffscreenCanvas(32, 32).getContext("2d");

    for (const band of bands) {
      const canvas = new OffscreenCanvas(outW, band.outH);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new CaptureError("IMAGE_INVALID");
      const expectedTileH = Math.max(1, Math.round(band.cssH * dpr));

      for (const column of columns) {
        let data: string;
        try {
          data = await captureTile(cdp, rect.x + column.x, rect.y + band.cssY, column.width, band.cssH);
        } catch (error) {
          if (error instanceof CaptureError && error.code === "IMAGE_INVALID") {
            throw new CaptureError("IMAGE_INVALID", en.notes.emptyTile, { tileCap: caps.maxSide });
          }
          throw error;
        }
        const blob = new Blob([decodeBase64(data) as BlobPart], { type: "image/png" });
        let bitmap: ImageBitmap;
        try {
          bitmap = await createImageBitmap(blob);
        } catch {
          throw new CaptureError("IMAGE_INVALID", en.notes.emptyTile, { tileCap: caps.maxSide });
        }
        if (bitmap.width < Math.round(column.width * dpr) - 1 || bitmap.height < expectedTileH - 1) {
          bitmap.close();
          throw new CaptureError("IMAGE_INVALID", en.notes.emptyTile, { tileCap: caps.maxSide });
        }
        ctx.drawImage(bitmap, Math.round(column.x * dpr), 0);
        bitmap.close();
        done += 1;
        options.onProgress?.(done, total);
      }

      if (!sawInk && hasInk(ctx, outW, band.outH, sample)) sawInk = true;
      const image = ctx.getImageData(0, 0, outW, band.outH);
      await encoder.writeRows(image.data, band.outH);
      if (band.afterFirst && options.afterFirstScreen) await options.afterFirstScreen();
    }

    if (!sawInk) throw new CaptureError("IMAGE_INVALID", "The browser returned an empty image.");
    await encoder.finish();
    encoder = null;
    return { path: options.path, width: outW, height: outH, tiles: total };
  } catch (error) {
    if (encoder) await encoder.abort();
    else await sink.abort().catch(() => undefined);
    await removeOpfsFile(options.path);
    if (error instanceof CaptureError) throw error;
    throw new CaptureError("IMAGE_INVALID", "The picture could not be saved as a streaming PNG. Nothing was saved.");
  }
}
