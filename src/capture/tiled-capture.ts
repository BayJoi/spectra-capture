import { CaptureError } from "../shared/errors";
import { bytesToBase64, decodeBase64 } from "../shared/base64";
import type { CommandSender } from "./debugger-session";
import { requireScreenshotData } from "./screenshot-capture";

/**
 * Max device-pixel height of one screenshot tile. Chrome's per-side cap is ~16384 device pixels;
 * a screenshot clip uses CSS pixels but is rasterised at the emulated deviceScaleFactor, so a fixed
 * CSS height would exceed the cap at 2×/3×. Derive the CSS height from dpr at capture time instead.
 */
const MAX_TILE_OUTPUT_HEIGHT = 15000;

/** CSS-pixel tile height for a density, kept below the device-pixel per-side cap. */
export function tileCssHeight(dpr: number): number {
  return Math.max(1, Math.floor(MAX_TILE_OUTPUT_HEIGHT / dpr));
}

/** Captures one bounded slice of the page. */
export async function captureTile(
  cdp: CommandSender,
  y: number,
  cssWidth: number,
  cssHeight: number,
): Promise<string> {
  return requireScreenshotData(
    await cdp.send<{ data?: unknown }>("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y, width: cssWidth, height: cssHeight, scale: 1 },
    }),
  );
}

export interface TiledOptions {
  /**
   * Height of the first slice in CSS pixels, normally one screen. With Skip-repeat elements the
   * first screen is captured exactly as it is, then the repeats are hidden for the rest.
   */
  firstScreenCssHeight?: number;
  /** Runs after the first slice and before the next one. */
  afterFirstScreen?: () => Promise<void>;
  /** The capture format; stitching happens before the final encode. */
  format?: "png" | "jpeg";
  quality?: number;
}

/**
 * Captures a very tall page in bounded vertical slices and stitches them locally with an
 * OffscreenCanvas in the service worker. No network, no DOM page, no extra permission.
 */
export async function captureTiledFullPage(
  cdp: CommandSender,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  options: TiledOptions = {},
): Promise<{ data: string; tiles: number }> {
  const outW = Math.round(cssWidth * dpr);
  const outH = Math.round(cssHeight * dpr);
  try {
    const canvas = new OffscreenCanvas(outW, outH);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new CaptureError("IMAGE_INVALID");

    const tileHeight = tileCssHeight(dpr);
    // A first screen is never taller than the normal tile, and never taller than the page.
    const firstHeight = Math.min(
      tileHeight,
      Math.max(1, Math.round(options.firstScreenCssHeight ?? tileHeight)),
    );
    const slices = tileSlices(cssHeight, firstHeight, tileHeight);
    let y = 0;
    for (const [index, h] of slices.entries()) {
      // Page.captureScreenshot returns RAW base64 here, not a data: URL — decode it directly.
      const data = await captureTile(cdp, y, cssWidth, h);
      const blob = new Blob([decodeBase64(data) as BlobPart], { type: "image/png" });
      const bitmap = await createImageBitmap(blob);
      ctx.drawImage(bitmap, 0, Math.round(y * dpr));
      bitmap.close();
      y += h;
      // Only when another slice follows: hiding after the last one would change nothing.
      if (index === 0 && y < cssHeight && options.afterFirstScreen) {
        await options.afterFirstScreen();
      }
    }

    const jpeg = options.format === "jpeg";
    const stitched = await canvas.convertToBlob(
      jpeg
        ? { type: "image/jpeg", quality: Math.min(100, Math.max(1, options.quality ?? 92)) / 100 }
        : { type: "image/png" },
    );
    const bytes = new Uint8Array(await stitched.arrayBuffer());
    // All capture paths return RAW base64; the image validator and offscreen decoder expect that.
    return { data: bytesToBase64(bytes), tiles: slices.length };
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    throw new CaptureError("IMAGE_INVALID", "The tall page could not be stitched locally. Nothing was saved.");
  }
}

/**
 * The CSS heights of each slice, top to bottom. The first slice is the first screen (capped by a
 * normal tile and by the page itself), so "after the first screen" can be tested without a browser.
 */
export function tileSlices(cssHeight: number, firstHeight: number, tileHeight: number): number[] {
  if (!(cssHeight > 0) || !(tileHeight > 0)) return [];
  const slices: number[] = [];
  let y = 0;
  while (y < cssHeight) {
    const h = Math.min(y === 0 ? Math.min(firstHeight, tileHeight) : tileHeight, cssHeight - y);
    slices.push(h);
    y += h;
  }
  return slices;
}
