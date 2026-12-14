import { CaptureError } from "../shared/errors";
import type { Caps } from "../shared/caps";

/**
 * A single screenshot with a safety net.
 *
 * A GPU can report a larger texture cap than it can really give, and a screenshot can come back
 * empty or at the wrong size. The picture is then retried once as tiles with half the reported cap,
 * which always fits. This is the one place that decision is made, so it can be tested without a
 * browser or a particular graphics card.
 */
export interface CapRetryDeps {
  caps: Caps;
  expectedW: number;
  expectedH: number;
  singleShot: () => Promise<string>;
  /** Takes the picture in tiles with the given caps. */
  tiles: (caps: Caps) => Promise<string>;
  readSize: (data: string) => { width: number; height: number } | null;
  onRetry: (reportedCap: number) => void;
}

export async function captureWithCapRetry(deps: CapRetryDeps): Promise<{ data: string; caps: Caps }> {
  const { caps } = deps;
  try {
    const data = await deps.singleShot();
    const info = deps.readSize(data);
    // An exact size is the only proof that the whole picture was taken. A clamped or empty image
    // has a different header (or none), so it is retried instead of saved.
    if (info && info.width === deps.expectedW && info.height === deps.expectedH) return { data, caps };
    deps.onRetry(caps.maxSide);
  } catch (error) {
    // Only a bad image is a cap problem. A timeout, a detached debugger or a protocol error is a
    // real failure and must not be hidden behind a second attempt.
    if (!(error instanceof CaptureError) || error.code !== "IMAGE_INVALID") throw error;
    deps.onRetry(caps.maxSide);
  }
  const halved: Caps = { ...caps, maxSide: Math.max(2048, Math.floor(caps.maxSide / 2)) };
  return { data: await deps.tiles(halved), caps: halved };
}

export interface TiledRetryDeps {
  caps: Caps;
  tiles: (caps: Caps) => Promise<{ data: string; tiles: number }>;
  onRetry: (reportedCap: number) => void;
  /** Tries with a smaller cap, including the first. */
  maxAttempts?: number;
  minSide?: number;
}

/**
 * The same safety net for the tiled path. A tile that comes back empty or clamped means the real
 * texture cap is below the probed one, so the whole grid is taken again with a smaller cap. A
 * failure that is not tied to the cap (no `tileCap`) is a real failure and is not retried.
 */
export async function tiledWithCapRetry(
  deps: TiledRetryDeps,
): Promise<{ data: string; tiles: number; caps: Caps }> {
  const maxAttempts = deps.maxAttempts ?? 3;
  const minSide = deps.minSide ?? 2048;
  let caps = deps.caps;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return { ...(await deps.tiles(caps)), caps };
    } catch (error) {
      const failedTile = error instanceof CaptureError ? error.details.tileCap : undefined;
      if (failedTile === undefined || attempt >= maxAttempts || caps.maxSide <= minSide) throw error;
      deps.onRetry(failedTile);
      caps = { ...caps, maxSide: Math.max(minSide, Math.floor(caps.maxSide / 2)) };
    }
  }
}
