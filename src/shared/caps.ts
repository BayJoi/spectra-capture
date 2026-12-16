/**
 * What this machine can actually capture, measured rather than assumed.
 *
 * A single screenshot is a compositor texture: its per-side cap is the GPU's
 * `GL_MAX_TEXTURE_SIZE` (2048 guaranteed, 8192 common, 16384 usual). That cap is hardware and
 * driver dependent, so it is probed and is only the tile size.
 *
 * A stitched image is a 2D canvas. Chromium's `CanvasRenderingContextHost::IsValidImageSize()`
 * fixes two outer limits: `kMaxSkiaDim = 65535` px per side and `kMaxCanvasArea = 32768 * 8192`
 * = 268,435,456 px (2^28) in total. These are Chromium constants, not hardware limits; verified
 * in Chromium 159 (65535×200 exports, 65536 fails). Past them the canvas draws nothing and still
 * returns a valid header, so every path checks both before and after capture.
 *
 * Inside those fixed limits, the total pixel budget is ours. It follows the machine's RAM so a
 * small laptop gets a smaller picture instead of a crash, and a large desktop reaches the canvas
 * cap. Tile size also steps down on a small machine, so each decode and draw stays light.
 */

/** Chromium's maximum canvas side (`kMaxSkiaDim`, 2^16 - 1). Chrome 73+; still current in 159. */
export const CANVAS_MAX_SIDE = 65_535;
/** Chromium's maximum canvas area (`kMaxCanvasArea = 32768 * 8192`, 2^28). */
export const CANVAS_MAX_PIXELS = 268_435_456;
/** Conservative fallback when the GPU cannot be asked. */
export const DEFAULT_MAX_SIDE = 16384;
/**
 * Area a streaming PNG can write with the current side limit (65,535 × 65,535). A canvas cannot
 * hold this, but the streaming writer never creates a full-size canvas, so only the side cap and
 * disk space limit it.
 */
export const STREAM_MAX_PIXELS = CANVAS_MAX_SIDE * CANVAS_MAX_SIDE;

export interface Caps {
  /** One screenshot's per-side cap in device pixels. */
  maxSide: number;
  /** Hard cap on the stitched picture. */
  maxPixels: number;
  /** A single screenshot above this many pixels is tiled instead. */
  maxSingleShotPixels: number;
  /** One tile above this many pixels is split again. */
  maxTilePixels: number;
  /** Above this many pixels the user must confirm. */
  confirmPixels: number;
}

/** Tile pixel cap for the detected machine: lighter tiles on low RAM or few CPU threads. */
export function tilePixelsFor(memoryGb: number, cpuThreads?: number): number {
  const threads = typeof cpuThreads === "number" && Number.isFinite(cpuThreads) && cpuThreads > 0
    ? cpuThreads
    : 8;
  // 2 GB machines get 4 MP tiles: small enough for the page, the tile decode and the band buffer
  // to live together without memory pressure.
  if (memoryGb <= 2) return 4_000_000;
  if (memoryGb <= 4 || threads <= 2) return 12_000_000;
  if (memoryGb <= 8 || threads <= 4) return 16_000_000;
  return 24_000_000;
}

/**
 * Builds caps for a RAM size, a GPU side cap and an optional CPU thread count.
 * `chrome.system.memory` reports exact RAM; `navigator.deviceMemory` is a coarse fallback.
 */
export function capsForDevice(deviceMemory?: number, maxSide: number = DEFAULT_MAX_SIDE, cpuThreads?: number): Caps {
  const memory = typeof deviceMemory === "number" && Number.isFinite(deviceMemory) && deviceMemory > 0
    ? deviceMemory
    : 8;
  const maxPixels = Math.min(CANVAS_MAX_PIXELS, Math.max(25_000_000, Math.round(memory * 12_500_000)));
  return {
    maxSide,
    maxPixels,
    maxSingleShotPixels: 64_000_000,
    maxTilePixels: tilePixelsFor(memory, cpuThreads),
    confirmPixels: Math.max(40_000_000, Math.round(maxPixels * 0.4)),
  };
}

export const DEFAULT_CAPS: Caps = capsForDevice(8);

/**
 * Caps used for the output gate. With "Max PNG" on, PNG is allowed past the RAM budget and the
 * canvas area cap, up to the streaming area; JPEG and the other formats keep the normal budget.
 * Confirmations still start at the original machine threshold.
 */
export function capsForFormat(caps: Caps, format: "png" | "jpeg", extreme = false): Caps {
  if (format !== "png" || !extreme) return caps;
  return { ...caps, maxPixels: Math.max(caps.maxPixels, STREAM_MAX_PIXELS) };
}

/**
 * True when a PNG must use the streaming writer: either it is past Chromium's canvas area cap, or
 * it is past this machine's canvas pixel budget. `caps` must be the normal (RAM) caps, not the
 * extended `capsForFormat` result.
 */
export function needsStreamingPng(outW: number, outH: number, caps: Caps): boolean {
  const pixels = outW * outH;
  return pixels > CANVAS_MAX_PIXELS || pixels > caps.maxPixels;
}

/** Reads the browser's RAM estimate. It is coarse on purpose and absent on some builds. */
export function deviceMemory(): number | undefined {
  const value = (navigator as Navigator & { deviceMemory?: unknown }).deviceMemory;
  return typeof value === "number" ? value : undefined;
}

/** Turns an unknown probe result into a usable cap, or null when it is not believable. */
export function sanitizeMaxSide(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const side = Math.floor(value);
  if (side < 2048 || side > CANVAS_MAX_SIDE) return null;
  return side;
}

/**
 * A fixed expression that asks the page's own GL context for its texture cap. It creates one tiny
 * context and loses it again. Any failure answers 0, which the caller turns into the fallback.
 */
export const MAX_TEXTURE_SIZE_EXPRESSION = `(() => {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl) return 0;
    const size = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return typeof size === "number" ? size : 0;
  } catch (error) {
    return 0;
  }
})()`;

/** The probe read from a JSON `Runtime.evaluate` result. */
export function probedMaxSide(result: unknown): number | null {
  if (typeof result !== "object" || result === null) return null;
  const value = (result as { result?: { value?: unknown } }).result?.value;
  return sanitizeMaxSide(value);
}
