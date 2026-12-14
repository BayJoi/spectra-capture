/**
 * What this machine can actually capture, measured rather than assumed.
 *
 * A single screenshot is a compositor texture: its per-side cap is the GPU's
 * `GL_MAX_TEXTURE_SIZE` (2048 guaranteed, 8192 common, 16384 usual). A stitched image is a 2D
 * canvas: Blink allows 32767 px per side and 268,435,456 px in total. Beyond that the canvas draws
 * nothing and still returns a valid header, so every path checks both before and after capture.
 *
 * The total pixel budget is ours, not Chrome's. It follows the machine's RAM so a small laptop gets
 * a smaller picture instead of a crash, and a large desktop gets a much larger one.
 */

/** Blink's maximum canvas side (MaxSkiaDim). */
export const CANVAS_MAX_SIDE = 32767;
/** Blink's maximum canvas area (MaxArea); drawing past it silently fails. */
export const CANVAS_MAX_PIXELS = 268_435_456;
/** Conservative fallback when the GPU cannot be asked. */
export const DEFAULT_MAX_SIDE = 16384;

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

/** Chrome reports RAM in coarse powers of two (2, 4, 8, 16, 32 from Chrome 147). */
export function capsForDevice(deviceMemory?: number, maxSide: number = DEFAULT_MAX_SIDE): Caps {
  const memory = typeof deviceMemory === "number" && Number.isFinite(deviceMemory) && deviceMemory > 0
    ? deviceMemory
    : 8;
  const maxPixels = Math.min(CANVAS_MAX_PIXELS, Math.max(25_000_000, Math.round(memory * 12_500_000)));
  return {
    maxSide,
    maxPixels,
    maxSingleShotPixels: 64_000_000,
    maxTilePixels: 24_000_000,
    confirmPixels: Math.max(40_000_000, Math.round(maxPixels * 0.4)),
  };
}

export const DEFAULT_CAPS: Caps = capsForDevice(8);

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
