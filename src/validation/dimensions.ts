import { en } from "../i18n/en";
import {
  DPR_LADDER,
  FILENAME_PREFIX_LIMIT,
  FOLDER_LIMIT,
  MAX_DPR,
  MAX_PADDING,
  isDelay,
  isDpr,
  isFilenameStyle,
  type CaptureMode,
  type CaptureOptions,
  type Dpr,
  type Region,
} from "../shared/types";
import { CANVAS_MAX_PIXELS, CANVAS_MAX_SIDE, DEFAULT_CAPS, capsForFormat, type Caps } from "../shared/caps";

/**
 * Output limits. They are enforced before and after capture rather than relying on browser caps.
 * Out-of-range input is refused with a reason. It is never clamped without telling the user.
 */
export const LIMITS = {
  minCss: 200,
  /** Canvas side limit in CSS pixels at 1×. Density and the pixel budget are checked separately. */
  maxCssWidth: CANVAS_MAX_SIDE,
  maxCssHeight: CANVAS_MAX_SIDE,
  /** Per-side limit of one screenshot in device pixels, used when no caps are supplied. */
  maxOutputSide: DEFAULT_CAPS.maxSide,
  /** Hard per-side limit of the stitched canvas. */
  maxCanvasSide: CANVAS_MAX_SIDE,
  /** Hard pixel limit of the stitched canvas. */
  maxCanvasPixels: CANVAS_MAX_PIXELS,
  /**
   * Fallback document height for full-page size estimates, used only when the page's real height
   * cannot be read (a restricted page, or no permission). The popup normally measures the real
   * height, so density options match the page instead of a fixed guess. It is not a height limit.
   */
  fullPageEstimateHeight: 6000,
  minQuality: 30,
  maxQuality: 100,
  defaultQuality: 92,
} as const;

export type FieldKey = "width" | "height" | "dpr" | "mode" | "format" | "quality";

export type Checked<T> = { ok: true; value: T } | { ok: false; fields: FieldKey[]; message: string };

const fieldMessage = (label: string, reason: string): string => `${label} ${reason}.`;

export type IntResult = { ok: true; value: number } | { ok: false; reason: string };

/** Accepts plain whole numbers only: digits for text, integers for numbers. No signs, decimals, or exponents. */
export function parseIntStrict(raw: unknown, min: number, max: number): IntResult {
  const r = en.reasons;
  let value: number;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return { ok: false, reason: r.notFinite };
    if (!Number.isInteger(raw)) return { ok: false, reason: r.wholeNumber };
    value = raw;
  } else if (typeof raw === "string") {
    const text = raw.trim();
    if (text === "") return { ok: false, reason: r.blank };
    if (!/^\d+$/.test(text)) return { ok: false, reason: r.digitsOnly };
    value = Number(text);
  } else {
    return { ok: false, reason: r.wrongType };
  }
  if (!Number.isSafeInteger(value)) return { ok: false, reason: r.tooBig };
  if (value < min) return { ok: false, reason: r.atLeast(min) };
  if (value > max) return { ok: false, reason: r.atMost(max) };
  return { ok: true, value };
}

/** A region is geometry only — four finite numbers with a positive area. */
function isRegion(value: unknown): value is Region {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  const nums = [r.x, r.y, r.width, r.height];
  return (
    nums.every((n) => typeof n === "number" && Number.isFinite(n)) &&
    (r.width as number) > 0 &&
    (r.height as number) > 0
  );
}

export function validateCaptureOptions(input: unknown): Checked<CaptureOptions> {
  const ui = en.ui;
  if (typeof input !== "object" || input === null) {
    return { ok: false, fields: [], message: `${en.ui.captureTitle} options ${en.reasons.missing}.` };
  }
  const r = input as Record<string, unknown>;

  const width = parseIntStrict(r.width, LIMITS.minCss, LIMITS.maxCssWidth);
  if (!width.ok) return { ok: false, fields: ["width"], message: fieldMessage(ui.width, width.reason) };
  const height = parseIntStrict(r.height, LIMITS.minCss, LIMITS.maxCssHeight);
  if (!height.ok) return { ok: false, fields: ["height"], message: fieldMessage(ui.height, height.reason) };

  const dpr = typeof r.dpr === "string" ? Number(r.dpr) : r.dpr;
  if (typeof dpr !== "number" || !isDpr(dpr)) {
    return { ok: false, fields: ["dpr"], message: fieldMessage(ui.density, en.reasons.density) };
  }
  if (!(["viewport", "fullpage", "region", "element"] as string[]).includes(String(r.mode))) {
    return { ok: false, fields: ["mode"], message: fieldMessage(ui.modeLabel, en.reasons.mode) };
  }
  const mode = r.mode as CaptureMode;
  const delay = typeof r.delay === "string" ? Number(r.delay) : r.delay;
  if (typeof delay !== "number" || !isDelay(delay)) {
    return { ok: false, fields: [], message: fieldMessage(ui.delayLabel, en.reasons.oneOf("0, 3, 5, 10")) };
  }
  if (r.format !== "png" && r.format !== "jpeg") {
    return { ok: false, fields: ["format"], message: fieldMessage(ui.format, en.reasons.format) };
  }
  const quality = parseIntStrict(r.quality ?? LIMITS.defaultQuality, LIMITS.minQuality, LIMITS.maxQuality);
  if (!quality.ok) return { ok: false, fields: ["quality"], message: fieldMessage(ui.qualityShort, quality.reason) };
  const padding = parseIntStrict(r.padding ?? 0, 0, MAX_PADDING);
  if (!padding.ok) return { ok: false, fields: [], message: fieldMessage(ui.paddingLabel, padding.reason) };

  // Only validated booleans are interpolated into the fixed CDP expression.
  const overlayMotion = r.overlayMotion !== false;
  const pickTimeout = r.pickTimeout === true;
  const copyToClipboard = r.copyToClipboard === true;

  return {
    ok: true,
    value: {
      overlayMotion,
      pickTimeout,
      width: width.value,
      height: height.value,
      dpr,
      mode,
      format: r.format,
      quality: quality.value,
      warmUp: r.warmUp === true,
      confirmLarge: r.confirmLarge === true,
      delay,
      hideFixed: r.hideFixed === true,
      hideFixedAfterFirstScreen: r.hideFixed === true && r.hideFixedAfterFirstScreen === true,
      saveAs: r.saveAs === true,
      squoosh: r.squoosh === true,
      extreme: r.extreme === true,
      copyToClipboard,
      // Copy-only and the editor's format choice only mean something with clipboard copy on; on
      // their own they would silently skip a save, so they are dropped rather than half-applied.
      copyOnly: copyToClipboard && r.copyOnly === true,
      editorFormatChoice: copyToClipboard && r.editorFormatChoice === true,
      annotate: r.annotate === true,
      largeEditor: r.largeEditor === true,
      padding: padding.value,
      filenameStyle: isFilenameStyle(r.filenameStyle) ? r.filenameStyle : "size",
      filePrefix: typeof r.filePrefix === "string" ? r.filePrefix.slice(0, FILENAME_PREFIX_LIMIT) : "",
      folder: typeof r.folder === "string" ? r.folder.slice(0, FOLDER_LIMIT) : "",
      region: isRegion(r.region) ? r.region : undefined,
    },
  };
}

export const toMegapixels = (pixels: number): number => Math.round(pixels / 100_000) / 10;

export interface OutputAssessment {
  outW: number;
  outH: number;
  pixels: number;
  verdict: "ok" | "confirm" | "reject";
  /** True when the whole picture fits in one screenshot, so no tiling is needed. */
  singleShot: boolean;
  message: string;
}

/**
 * Works out the output size in device pixels and whether it is allowed. This is the one place limits
 * are checked. The limits are the stitched canvas, so a GPU with a small texture cap only decides
 * how the picture is taken, never how large it may be.
 */
export function assessOutput(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  caps: Caps = DEFAULT_CAPS,
): OutputAssessment {
  const outW = Math.round(cssWidth * dpr);
  const outH = Math.round(cssHeight * dpr);
  const pixels = outW * outH;
  const base = { outW, outH, pixels, message: "" };
  if (outW > CANVAS_MAX_SIDE || outH > CANVAS_MAX_SIDE) {
    return {
      ...base,
      verdict: "reject",
      singleShot: false,
      message: en.reasons.perSide(outW, outH, CANVAS_MAX_SIDE, String(maxDprFor(cssWidth, cssHeight, caps))),
    };
  }
  if (pixels > caps.maxPixels) {
    const mp = String(toMegapixels(pixels));
    return {
      ...base,
      verdict: "reject",
      singleShot: false,
      message: en.reasons.totalPixels(
        mp,
        String(toMegapixels(caps.maxPixels)),
        String(maxDprFor(cssWidth, cssHeight, caps)),
        caps.maxPixels >= CANVAS_MAX_PIXELS ? "area" : "memory",
      ),
    };
  }
  const singleShot = outW <= caps.maxSide && outH <= caps.maxSide && pixels <= caps.maxSingleShotPixels;
  return { ...base, verdict: pixels > caps.confirmPixels ? "confirm" : "ok", singleShot };
}

/** The two ceilings on density at a size: the canvas side, and the machine's pixel budget. */
function fitFactors(cssWidth: number, cssHeight: number, caps: Caps): { bySide: number; byPixels: number } {
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  return {
    bySide: Math.min(CANVAS_MAX_SIDE / w, CANVAS_MAX_SIDE / h),
    byPixels: Math.sqrt(caps.maxPixels / (w * h)),
  };
}

/** The largest half-step density that still fits, before any mode estimate. Its own tests state
 * the ceiling, which a menu reading cannot: the ladder keeps 16× even when the maximum is lower. */
export function maxDprFor(cssWidth: number, cssHeight: number, caps: Caps = DEFAULT_CAPS): number {
  const { bySide, byPixels } = fitFactors(cssWidth, cssHeight, caps);
  return Math.max(1, Math.floor(Math.min(MAX_DPR, bySide, byPixels) * 2) / 2);
}

/** Which limit stops a larger density at this size: a canvas side, the canvas area, or the RAM budget. */
export function limitReason(cssWidth: number, cssHeight: number, caps: Caps = DEFAULT_CAPS): "side" | "area" | "memory" {
  const { bySide, byPixels } = fitFactors(cssWidth, cssHeight, caps);
  if (bySide <= byPixels) return "side";
  return caps.maxPixels >= CANVAS_MAX_PIXELS ? "area" : "memory";
}

/** The height a mode's density options are checked against. `pageHeight` is the real full-page
 * height when the popup has measured it; without it the fixed estimate is used. */
export function densityHeight(height: number, mode: CaptureMode, pageHeight?: number | null): number {
  if (mode !== "fullpage") return height;
  return typeof pageHeight === "number" && Number.isFinite(pageHeight) && pageHeight > 0
    ? pageHeight
    : LIMITS.fullPageEstimateHeight;
}

/** The ladder plus the computed maximum for one real height; higher steps stay, greyed out. */
function choicesFor(width: number, cssHeight: number, caps: Caps): Dpr[] {
  const max = maxDprFor(width, cssHeight, caps);
  return [...new Set<number>([...DPR_LADDER, max])].sort((a, b) => a - b);
}

/**
 * Every density the menu shows for this size: the fixed ladder plus the computed maximum, and the
 * subset that fits. Higher ladder steps stay visible but disabled where they do not fit.
 */
export function densityMenu(width: number, height: number, mode: CaptureMode, caps: Caps = DEFAULT_CAPS, pageHeight?: number | null): { choices: Dpr[]; allowed: Dpr[] } {
  // An Area or Element pick has no size until the user picks. A pick is never larger than the
  // viewport it is made in, so the viewport's computed maximum is offered as the upper bound.
  const h = densityHeight(height, mode, pageHeight);
  const choices = choicesFor(width, h, caps);
  return { choices, allowed: choices.filter((dpr) => assessOutput(width, h, dpr, caps).verdict !== "reject") };
}

/** Every density the menu shows for this size. */
export function densityChoices(width: number, height: number, mode: CaptureMode, caps: Caps = DEFAULT_CAPS, pageHeight?: number | null): Dpr[] {
  return densityMenu(width, height, mode, caps, pageHeight).choices;
}

/**
 * Pixel densities that can be used at this size. For full-page mode the real document height is
 * not known in the popup, so we estimate with `fullPageEstimateHeight` and check both the per-side
 * limit and the total pixel budget. This prevents selecting an option (e.g. 6K at 2× full page)
 * that would certainly be refused at capture time.
 */
export function allowedDprs(width: number, height: number, mode: CaptureMode, caps: Caps = DEFAULT_CAPS, pageHeight?: number | null): Dpr[] {
  return densityMenu(width, height, mode, caps, pageHeight).allowed;
}

/** The highest allowed density for a size, used for the hint and for a refused capture. */
export function highestDpr(width: number, height: number, mode: CaptureMode, caps: Caps = DEFAULT_CAPS, pageHeight?: number | null): Dpr {
  const allowed = allowedDprs(width, height, mode, caps, pageHeight);
  return allowed[allowed.length - 1] ?? 1;
}

/** Full check used by the popup before it starts a capture. */
export function validateRequest(input: unknown, caps: Caps = DEFAULT_CAPS, pageHeight?: number | null): Checked<CaptureOptions> {
  const checked = validateCaptureOptions(input);
  if (!checked.ok) return checked;
  const o = checked.value;
  if (o.mode === "region" || o.mode === "element") {
    // Size is chosen interactively; gate happens in the worker once the rectangle is known.
    return checked;
  }
  const estimateHeight = densityHeight(o.height, o.mode, pageHeight);
  const assessment = assessOutput(o.width, estimateHeight, o.dpr, capsForFormat(caps, o.format, o.extreme));
  if (assessment.verdict === "reject") {
    return { ok: false, fields: ["width", "height", "dpr"], message: assessment.message };
  }
  return checked;
}
