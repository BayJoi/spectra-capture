/**
 * Preview resolution for the annotation editor, the way a video editor plays back at half or a
 * quarter resolution: the on-screen canvas is smaller, so every repaint costs less, while Save and
 * Copy still write the full capture. Stored as a choice plus a custom percentage, so a value read
 * back from storage is always one this extension wrote.
 */

export const PREVIEW_CHOICES = ["full", "half", "third", "quarter", "custom"] as const;
export type PreviewChoice = (typeof PREVIEW_CHOICES)[number];

/** The divisor each fixed choice applies; Custom uses its percentage instead. */
const CHOICE_DIVISOR: Record<Exclude<PreviewChoice, "custom">, number> = {
  full: 1,
  half: 2,
  third: 3,
  quarter: 4,
};

export const CUSTOM_MIN_PERCENT = 20;
export const CUSTOM_MAX_PERCENT = 100;
export const CUSTOM_DEFAULT_PERCENT = 50;

export interface PreviewSetting {
  choice: PreviewChoice;
  /** Only used by the Custom choice, as a whole percentage of the capture size. */
  percent: number;
}

export const DEFAULT_PREVIEW: PreviewSetting = { choice: "full", percent: CUSTOM_DEFAULT_PERCENT };

const isChoice = (value: unknown): value is PreviewChoice =>
  typeof value === "string" && (PREVIEW_CHOICES as readonly string[]).includes(value);

/**
 * How much smaller the on-screen canvas is: 1 is the full capture, 2 is half, 4 is a quarter.
 * Custom 20–100% becomes a divisor between 1 (100%) and 5 (20%).
 */
export function previewScaleFor(setting: PreviewSetting): number {
  if (setting.choice !== "custom") return CHOICE_DIVISOR[setting.choice];
  const percent = clampPercent(setting.percent);
  return Math.round((100 / percent) * 100) / 100;
}

/** Keeps a custom percentage inside the range the slider and the field allow. */
export function clampPercent(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return CUSTOM_DEFAULT_PERCENT;
  return Math.min(CUSTOM_MAX_PERCENT, Math.max(CUSTOM_MIN_PERCENT, Math.round(number)));
}

/** Reads a stored setting, falling back to full resolution for anything unrecognised. */
export function parsePreviewSetting(raw: unknown): PreviewSetting {
  if (typeof raw !== "object" || raw === null) return DEFAULT_PREVIEW;
  const record = raw as Record<string, unknown>;
  const choice = isChoice(record["choice"]) ? record["choice"] : "full";
  return { choice, percent: clampPercent(record["percent"] ?? CUSTOM_DEFAULT_PERCENT) };
}

/** The short form written to storage and shown next to the capture size. */
export function previewSummary(setting: PreviewSetting): string {
  const scale = previewScaleFor(setting);
  if (scale === 1) return "Full resolution";
  const percent = Math.round(100 / scale);
  return `Preview ${percent}%`;
}
