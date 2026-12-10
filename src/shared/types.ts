import type { ErrorCode } from "./errors";

export type CaptureMode = "viewport" | "fullpage" | "region" | "element";
export type ImageFormat = "png" | "jpeg";

/** A rectangle in document CSS pixels, used by region/element capture. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Optional delay before a capture starts, so hover menus and dropdowns can be opened. */
export const DELAY_OPTIONS = [0, 3, 5, 10] as const;
export type Delay = (typeof DELAY_OPTIONS)[number];
export function isDelay(value: number): value is Delay {
  return (DELAY_OPTIONS as readonly number[]).includes(value);
}

/** Allowed pixel densities. A fixed list keeps the output sizes predictable. */
export const DPR_OPTIONS = [1, 1.5, 2, 3] as const;
export type Dpr = (typeof DPR_OPTIONS)[number];

export function isDpr(value: number): value is Dpr {
  return (DPR_OPTIONS as readonly number[]).includes(value);
}

/** How the saved file is named. "size" is the generic default and never uses page data. */
export const FILENAME_STYLES = ["size", "site", "date", "custom"] as const;
export type FilenameStyle = (typeof FILENAME_STYLES)[number];
export function isFilenameStyle(value: unknown): value is FilenameStyle {
  return (FILENAME_STYLES as readonly unknown[]).includes(value);
}

/** Extra margin around a picked element, in CSS pixels. */
export const MAX_PADDING = 64;
/** Longest custom start of a file name. */
export const FILENAME_PREFIX_LIMIT = 32;
/** Longest download subfolder name. */
export const FOLDER_LIMIT = 40;

export interface CaptureOptions {
  /** Whether the picker may animate its overlay (user toggle AND global motion AND no reduced motion). */
  overlayMotion: boolean;
  /** Whether an area/element pick is cut off after 60 s. Off means it waits for the user. */
  pickTimeout: boolean;
  width: number;
  height: number;
  dpr: Dpr;
  mode: CaptureMode;
  format: ImageFormat;
  quality: number;
  warmUp: boolean;
  confirmLarge: boolean;
  /** Delay in seconds before the capture begins. */
  delay: Delay;
  /** Hide position:fixed/sticky elements during capture. */
  hideFixed: boolean;
  /** Show the browser's Save As dialog. */
  saveAs: boolean;
  /** Copy the result to the clipboard after saving. */
  copyToClipboard: boolean;
  /** Open the annotation editor instead of saving immediately. */
  annotate: boolean;
  /**
   * Copy instead of saving when `copyToClipboard` is on. The editor copies its result instead
   * of downloading it. Ignored on its own, so a capture is never silently thrown away.
   */
  copyOnly: boolean;
  /** Let the annotation editor choose PNG or JPEG and its quality. Needs `copyToClipboard`. */
  editorFormatChoice: boolean;
  /** Hide sticky elements only after the first screen of a Full page capture. Needs `hideFixed`. */
  hideFixedAfterFirstScreen: boolean;
  /** Extra margin around a picked Element in CSS pixels, 0–64. */
  padding: number;
  /** How the file is named. */
  filenameStyle: FilenameStyle;
  /** Start of a "custom" file name; empty means the app name. */
  filePrefix: string;
  /** Download subfolder, or "" for the Downloads folder itself. */
  folder: string;
  /** The chosen rectangle for region/element mode, filled in by the worker. */
  region?: Region;
}

/** A named size: viewport width and height in CSS pixels, plus a pixel density. */
export interface SizePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  dpr: Dpr;
}

/** The only data saved in chrome.storage.local. No URLs, titles, or images. */
export interface Prefs {
  width: number;
  height: number;
  dpr: Dpr;
  mode: CaptureMode;
  format: ImageFormat;
  quality: number;
  warmUp: boolean;
  ratio: string;
  motion: boolean;
  savedSizes: SizePreset[];
  delay: Delay;
  hideFixed: boolean;
  saveAs: boolean;
  copyToClipboard: boolean;
  annotate: boolean;
  /** Show a system notification when a screenshot is saved. */
  notifications: boolean;
  /** End an area/element pick automatically after 60 seconds. Off by default. */
  pickTimeout: boolean;
  /** Copy instead of saving. Only used while `copyToClipboard` is on. */
  copyOnly: boolean;
  /** Let the editor choose the saved format and quality. Only used with `copyToClipboard`. */
  editorFormatChoice: boolean;
  /** Keep sticky elements in the first screen of a Full page capture. Only with `hideFixed`. */
  hideFixedAfterFirstScreen: boolean;
  /** Extra margin around a picked Element, 0–64 CSS pixels. */
  padding: number;
  /** How the saved file is named. */
  filenameStyle: FilenameStyle;
  /** Start of a "custom" file name. */
  filePrefix: string;
  /** Download subfolder. Only used while `folderOn` is on. */
  folder: string;
  /** Save into `folder` instead of the Downloads folder itself. */
  folderOn: boolean;
}

export type LogLevel = "info" | "progress" | "success" | "warn" | "error";

export interface LogEntry {
  id: string;
  time: number;
  level: LogLevel;
  source: "sw" | "popup";
  message: string;
  /** How many identical lines were folded into this one, or 1 when it was logged once. */
  count?: number;
}

export type JobStatus = "running" | "done" | "failed" | "needs-confirm";

/** Saved in chrome.storage.session so the popup can show progress after it was closed. */
export interface JobState {
  jobId: string;
  status: JobStatus;
  step: string;
  /** Index of the current stage, 0 to 5. Drives the progress cells in the popup. */
  progress?: number;
  code?: ErrorCode;
  pixels?: number;
  /** True when the picture was copied rather than saved, so the popup can say "Copied". */
  copied?: boolean;
  tabId?: number;
  updatedAt: number;
}
