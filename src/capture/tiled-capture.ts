import { CaptureError } from "../shared/errors";
import { bytesToBase64, decodeBase64 } from "../shared/base64";
import { CANVAS_MAX_PIXELS, CANVAS_MAX_SIDE, DEFAULT_CAPS, type Caps } from "../shared/caps";
import type { CommandSender } from "./debugger-session";
import { requireScreenshotData } from "./screenshot-capture";
import { en } from "../i18n/en";
import { SQUOOSH_MAX_PIXELS, encodeJpegWithSquoosh } from "./squoosh";

/** One tile in CSS pixels, relative to the page. */
export interface Tile {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The tiles that cover a rectangle, top to bottom and left to right. Each tile fits both the
 * screenshot side cap and the tile pixel cap at this density, so the grid works on any GPU.
 */
export function tilePlan(cssWidth: number, cssHeight: number, dpr: number, caps: Caps = DEFAULT_CAPS): Tile[] {
  if (!(cssWidth > 0) || !(cssHeight > 0)) return [];
  const { tileW, tileH } = tileLimits(cssWidth, dpr, caps);
  return gridTiles(cssWidth, 0, cssHeight, tileW, tileH);
}

/** The CSS width and height of one tile at this density. */
export function tileLimits(cssWidth: number, dpr: number, caps: Caps): { tileW: number; tileH: number } {
  const maxSide = Math.max(2048, caps.maxSide);
  // A tile is never wider than the side cap allows; a page wider than that needs columns.
  const tileW = Math.max(1, Math.min(cssWidth, Math.floor(maxSide / dpr)));
  const devW = Math.max(1, Math.round(tileW * dpr));
  const maxDevH = Math.max(1, Math.min(maxSide, Math.floor(caps.maxTilePixels / devW)));
  return { tileW, tileH: Math.max(1, Math.floor(maxDevH / dpr)) };
}

/** A rectangle of page at `top`, covered by tiles of at most `height` CSS pixels. */
function gridTiles(cssWidth: number, top: number, cssHeight: number, tileW: number, tileH: number): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y < cssHeight; y += tileH) {
    const height = Math.min(tileH, cssHeight - y);
    for (let x = 0; x < cssWidth; x += tileW) {
      tiles.push({ x, y: top + y, width: Math.min(tileW, cssWidth - x), height });
    }
  }
  return tiles;
}

/** Captures one bounded tile of the page. */
export async function captureTile(
  cdp: CommandSender,
  x: number,
  y: number,
  cssWidth: number,
  cssHeight: number,
): Promise<string> {
  return requireScreenshotData(
    await cdp.send<{ data?: unknown }>("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: true,
      optimizeForSpeed: true,
      clip: { x, y, width: cssWidth, height: cssHeight, scale: 1 },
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
  /** Encode JPEG from raw pixels with MozJPEG (Squoosh) when the picture is not too large. */
  squoosh?: boolean;
  /** Per-tile progress, so the popup can say "tile 3 of 9". */
  onProgress?: (done: number, total: number) => void;
  caps?: Caps;
}

/**
 * Captures a rectangle — a viewport, a picked area, or a whole page — in tiles and stitches them
 * locally with an OffscreenCanvas in the service worker. No network, no DOM page, no extra
 * permission. The offset of the rectangle is kept: tiles are document clips, so the output is the
 * rectangle itself.
 */
export async function captureTiledRect(
  cdp: CommandSender,
  rect: { x: number; y: number; width: number; height: number },
  dpr: number,
  options: TiledOptions = {},
): Promise<{ data: string; tiles: number }> {
  const caps = options.caps ?? DEFAULT_CAPS;
  const outW = Math.round(rect.width * dpr);
  const outH = Math.round(rect.height * dpr);
  if (outW < 1 || outH < 1) throw new CaptureError("IMAGE_INVALID", "The area to capture is empty.");
  if (outW > CANVAS_MAX_SIDE || outH > CANVAS_MAX_SIDE || outW * outH > CANVAS_MAX_PIXELS) {
    // A canvas past these limits draws nothing and still returns a header; refuse instead.
    throw new CaptureError("TOO_LARGE", "The picture is larger than the browser can draw.");
  }

  const { tileW, tileH } = tileLimits(rect.width, dpr, caps);
  const first = options.firstScreenCssHeight === undefined
    ? 0
    : Math.min(rect.height, Math.max(1, Math.round(options.firstScreenCssHeight)));
  // The first screen is its own row, so a sticky header appears once at the top. It may be taller
  // than a normal tile, up to the screenshot side cap.
  const plan = first > 0 && rect.height > first
    ? [
      ...gridTiles(rect.width, 0, first, tileW, first),
      ...gridTiles(rect.width, first, rect.height - first, tileW, tileH),
    ]
    : gridTiles(rect.width, 0, rect.height, tileW, tileH);

  try {
    const canvas = new OffscreenCanvas(outW, outH);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new CaptureError("IMAGE_INVALID");

    for (const [index, tile] of plan.entries()) {
      // Page.captureScreenshot returns RAW base64 here, not a data: URL — decode it directly.
      let data: string;
      try {
        data = await captureTile(cdp, rect.x + tile.x, rect.y + tile.y, tile.width, tile.height);
      } catch (error) {
        // An empty tile is what a GPU below the probed texture cap gives. Mark the cap so the
        // caller can halve it and take the grid again.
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
      // A tile smaller than its clip is a clamped texture, which leaves a hole in the picture.
      // One pixel of rounding is allowed; a real clamp is much smaller than the clip.
      if (
        bitmap.width < Math.round(tile.width * dpr) - 1 ||
        bitmap.height < Math.round(tile.height * dpr) - 1
      ) {
        bitmap.close();
        throw new CaptureError("IMAGE_INVALID", en.notes.emptyTile, { tileCap: caps.maxSide });
      }
      ctx.drawImage(bitmap, Math.round(tile.x * dpr), Math.round(tile.y * dpr));
      bitmap.close();
      options.onProgress?.(index + 1, plan.length);
      if (index === 0 && plan.length > 1 && options.afterFirstScreen) await options.afterFirstScreen();
    }

    // A blank canvas still encodes to a valid PNG, so sample it before spending time on the encode.
    if (isBlank(ctx, outW, outH)) throw new CaptureError("IMAGE_INVALID", "The browser returned an empty image.");

    const jpeg = options.format === "jpeg";
    const quality = Math.min(100, Math.max(1, options.quality ?? 92));
    let bytes: Uint8Array;
    if (jpeg && options.squoosh && outW * outH <= SQUOOSH_MAX_PIXELS) {
      try {
        bytes = await encodeJpegWithSquoosh(ctx.getImageData(0, 0, outW, outH), quality);
      } catch {
        // A codec failure must never lose the capture; fall back to the browser encoder.
        const stitched = await canvas.convertToBlob({ type: "image/jpeg", quality: quality / 100 });
        bytes = new Uint8Array(await stitched.arrayBuffer());
      }
    } else {
      const stitched = await canvas.convertToBlob(
        jpeg ? { type: "image/jpeg", quality: quality / 100 } : { type: "image/png" },
      );
      bytes = new Uint8Array(await stitched.arrayBuffer());
    }
    if (bytes.length === 0) throw new CaptureError("IMAGE_INVALID", "The browser returned an empty image.");
    // All capture paths return RAW base64; the image validator and offscreen decoder expect that.
    return { data: bytesToBase64(bytes), tiles: plan.length };
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    throw new CaptureError("IMAGE_INVALID", "The picture could not be stitched locally. Nothing was saved.");
  }
}

/** True when every sampled pixel is fully transparent, which means nothing was drawn. */
function isBlank(ctx: OffscreenCanvasRenderingContext2D, width: number, height: number): boolean {
  const sample = new OffscreenCanvas(32, 32);
  const small = sample.getContext("2d");
  if (!small) return false;
  small.drawImage(ctx.canvas, 0, 0, width, height, 0, 0, 32, sample.height);
  const data = small.getImageData(0, 0, 32, 32).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return false;
  return true;
}
