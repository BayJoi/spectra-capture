import { en } from "../i18n/en";
import { sleep } from "../shared/async";
import { unsupportedErrorCode } from "../shared/urls";
import { CaptureError } from "../shared/errors";
import { writePendingImage } from "../shared/pending-image";
import { base64ToBlob, bytesToBase64, decodeBase64 } from "../shared/base64";
import { capsForDevice, capsForFormat, needsStreamingPng, type Caps } from "../shared/caps";
import { isLargeEditorImage } from "../shared/editor";
import { readOpfsBytes, removeOpfsFile } from "../shared/opfs";
import type { Logger } from "../shared/log";
import type { JobState } from "../shared/types";
import { assessOutput, toMegapixels, validateCaptureOptions, type OutputAssessment } from "../validation/dimensions";
import { buildFilename } from "../validation/filename";
import { ChromiumBackend, type Captured, type Context } from "./backend";
import type { TabWatch } from "./chrome-transport";
import type { TargetTab } from "../shared/messages";
import { CleanupStack } from "./cleanup";
import type { CdpTransport } from "./debugger-session";
import { checkDimensions, readImageInfo, readImageInfoFromBase64 } from "./image-validation";
import { SQUOOSH_MAX_PIXELS, optimisePngWithSquoosh } from "./squoosh";

export interface ActiveTab {
  id?: number;
  url?: string;
  title?: string;
  zoom?: number;
}

export interface Timeouts {
  /** Per protocol command. */
  command: number;
  /** Waiting for the page to finish loading. */
  ready: number;
  /** The screenshot itself. */
  capture: number;
  /** Short pause after layout changes. */
  settle: number;
}

export const DEFAULT_TIMEOUTS: Timeouts = { command: 20_000, ready: 15_000, capture: 90_000, settle: 400 };

/** Everything the controller touches outside itself. Tests and the real-browser test replace each piece. */
export interface CaptureEnv {
  transport: CdpTransport;
  getActiveTab(): Promise<ActiveTab | undefined>;
  /** Temporarily changes a tab's browser zoom. Used to normalise zoom for a capture, then restore it. */
  setZoom(tabId: number, factor: number): Promise<void>;
  watchNavigation(tabId: number): TabWatch;
  saveImage(jobId: string, base64: string, mime: string, filename: string, saveAs?: boolean): Promise<void>;
  /** Saves a streaming PNG from OPFS without loading it into one base64 string. */
  saveStreamedImage?(jobId: string, filePath: string, mime: string, filename: string, saveAs?: boolean): Promise<void>;
  report(jobId: string, patch: Partial<JobState>): void;
  log: Logger;
  now(): Date;
  timeouts?: Partial<Timeouts>;
  /** What this machine can capture; the RAM budget comes from here. May resolve after startup. */
  caps?: Caps | Promise<Caps>;
  /** Keeps the Full-page height this capture measured, with its page URL, width and height. */
  rememberPageHeight?(tabId: number, width: number, height: number, url: string | undefined): void;
}

export interface CaptureResult {
  filename: string;
  width: number;
  height: number;
}

/** The one output-size gate. Used before any browser work (viewport) and after measuring (full page). */
export function gate(assessment: OutputAssessment, confirmLarge: boolean): void {
  if (assessment.verdict === "reject") throw new CaptureError("TOO_LARGE", assessment.message);
  if (assessment.verdict === "confirm" && !confirmLarge) {
    throw new CaptureError("CONFIRM_REQUIRED", en.errors.CONFIRM_REQUIRED, { pixels: assessment.pixels });
  }
}

/**
 * Runs one capture job from start to finish. The debugger is detached before the file is saved,
 * so the browser's debugging banner shows only for as long as it is needed.
 */
export async function runCapture(
  jobId: string,
  input: unknown,
  env: CaptureEnv,
  providedTab?: TargetTab,
): Promise<CaptureResult> {
  const startedAt = performance.now();
  const checked = validateCaptureOptions(input);
  if (!checked.ok) throw new CaptureError("INVALID_INPUT", checked.message);
  const opts = checked.value;
  const timeouts: Timeouts = { ...DEFAULT_TIMEOUTS, ...env.timeouts };
  const caps = (await env.caps) ?? capsForDevice();

  env.report(jobId, { status: "running", step: en.steps.checking, progress: 0 });
  if (opts.mode === "viewport") {
    const assessment = assessOutput(opts.width, opts.height, opts.dpr, capsForFormat(caps, opts.format, opts.extreme));
    if (assessment.verdict === "confirm") {
      env.log.warn(en.logs.largeStart(String(toMegapixels(assessment.pixels))));
    }
    gate(assessment, opts.confirmLarge);
    if (opts.format === "png" && needsStreamingPng(assessment.outW, assessment.outH, capsForFormat(caps, opts.format, opts.extreme))
      && (opts.annotate || opts.copyToClipboard)) {
      throw new CaptureError("TOO_LARGE", en.errors.STREAM_TOOLS);
    }
  }

  // Prefer the tab the popup resolved in its own context. Chrome 153+ scrubs `tab.url` for
  // restricted pages under `activeTab` alone, and the worker's lastFocusedWindow can drift;
  // the popup's `currentWindow` is the authoritative source. Fall back to the worker query
  // for older callers and tests that do not supply a tab.
  const tab = providedTab ?? (await env.getActiveTab());
  // Validate the tab id at the trust boundary: it becomes the chrome.debugger target below.
  const tabId = tab?.id;
  if (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0) throw new CaptureError("NO_ACTIVE_TAB");
  if (typeof tab?.zoom === "number" && Math.abs(tab.zoom - 1) > 0.001) {
    env.log.warn(en.logs.zoomWarning(String(Math.round(tab.zoom * 100))));
  }
  const unsupported = unsupportedErrorCode(tab?.url);
  if (unsupported) throw new CaptureError(unsupported);

  const watch = env.watchNavigation(tabId);
  const cleanup = new CleanupStack();
  cleanup.add("stop-watching-tab", async () => watch.dispose());

  // A zoomed tab is normalised to 100% for the capture, then restored to the user's own zoom in
  // cleanup — which runs on success, failure, timeout, cancel and navigation alike.
  const originalZoom = tab?.zoom;
  if (typeof originalZoom === "number" && Math.abs(originalZoom - 1) > 0.001) {
    try {
      await env.setZoom(tabId, 1);
      env.log.info(en.logs.zoomNormalised(String(Math.round(originalZoom * 100))));
      cleanup.add("restore-zoom", async () => {
        await env.setZoom(tabId, originalZoom);
        env.log.info(en.logs.zoomRestored(String(Math.round(originalZoom * 100))));
      });
      await sleep(timeouts.settle);
    } catch {
      // If zoom cannot be normalised, capture at the current zoom rather than failing outright;
      // the popup warning already told the user that zoom is not part of the emulation.
      env.log.warn(en.logs.zoomNotChanged);
    }
  }
  const ctx: Context = {
    jobId,
    opts,
    env,
    timeouts,
    tabId,
    url: tab?.url,
    watch,
    cleanup,
    caps,
  };
  const backend = new ChromiumBackend(env.transport);

  let captured: Captured;
  try {
    captured = await backend.captureInPage(ctx);
    if (watch.aborted()) throw new CaptureError("NAVIGATED");
    if (ctx.detachedReason) throw new CaptureError("DETACHED");
  } finally {
    await cleanup.runAll((name) => env.log.warn(en.logs.cleanupFailed(name)));
  }

  const streamed = captured.stream;
  let info: ReturnType<typeof readImageInfo> = null;
  if (streamed) {
    try {
      info = readImageInfo(await readOpfsBytes(streamed.path, 24));
    } catch {
      info = null;
    }
  } else {
    info = readImageInfoFromBase64(captured.data ?? "");
  }
  const check = checkDimensions(info, captured.expectW, captured.expectH);
  if (!check.ok) {
    if (streamed) await removeOpfsFile(streamed.path);
    throw new CaptureError("IMAGE_INVALID", check.reason);
  }
  if (check.warning) env.log.warn(check.warning);

  const filename = buildFilename(
    {
      width: opts.width, height: opts.height, dpr: opts.dpr, mode: opts.mode, format: opts.format,
      style: opts.filenameStyle, prefix: opts.filePrefix, folder: opts.folder,
      host: tab?.url, title: tab?.title,
    },
    env.now(),
  );
  const mime = opts.format === "png" ? "image/png" : "image/jpeg";
  env.report(jobId, { step: en.steps.saving, progress: 5 });

  if (streamed) {
    // A streaming PNG is a file on disk only; the editor and clipboard need the whole picture in
    // memory, so they are refused instead of risking a crash.
    if (opts.annotate || opts.copyToClipboard) {
      await removeOpfsFile(streamed.path);
      throw new CaptureError("TOO_LARGE", en.errors.STREAM_TOOLS);
    }
    if (opts.squoosh) env.log.info(en.logs.squooshSkipped);
    if (!env.saveStreamedImage) {
      await removeOpfsFile(streamed.path);
      throw new CaptureError("DOWNLOAD_FAILED");
    }
    await env.saveStreamedImage(jobId, streamed.path, streamed.mime, filename, opts.saveAs);
    env.log.success(en.logs.saved(filename, check.info.width, check.info.height));
    env.log.info(en.logs.finished(Math.round(performance.now() - startedAt)));
    return { filename, width: check.info.width, height: check.info.height };
  }

  let base64 = captured.data ?? "";
  if (opts.squoosh && opts.format === "png") {
    base64 = await optimisePngBase64(base64, check.info.width * check.info.height, check.info, env);
  }
  // Copy only is ignored unless clipboard copy is also on, so a capture is never silently
  // thrown away: it always either saves, copies, opens the editor or opens the copy page.
  const copyOnly = opts.copyToClipboard && opts.copyOnly;
  // Above 16,384 px per side the editor is very heavy. Without the opt-in setting it is skipped
  // and the capture is saved normally, instead of opening a tab that could freeze or crash.
  const largeEditorSkip = opts.annotate && !opts.largeEditor
    && isLargeEditorImage(check.info.width, check.info.height);
  if (largeEditorSkip) env.log.warn(en.logs.annotateSkippedLarge(check.info.width, check.info.height));
  const wantsAnnotate = opts.annotate && !largeEditorSkip;
  const saved = !wantsAnnotate && !copyOnly;
  if (saved) {
    await env.saveImage(jobId, base64, mime, filename, opts.saveAs);
    env.log.success(en.logs.saved(filename, check.info.width, check.info.height));
  }
  // Annotate and Copy each open their own focused tab with an independent session slot, so enabling
  // both works instead of one silently dropping the other. Annotate saves its own result in-page.
  if (wantsAnnotate) {
    await openImagePage(jobId, base64, mime, filename, "annotate");
    env.log.info(en.logs.annotateOpened);
  }
  // With Copy only and Annotate on, the editor copies instead, so no copy page is opened.
  if (opts.copyToClipboard && !(wantsAnnotate && copyOnly)) {
    await openImagePage(jobId, base64, mime, filename, "copy");
    env.log.info(copyOnly ? en.logs.copiedOnly : en.logs.copied);
  }
  if (copyOnly && !wantsAnnotate) {
    env.report(jobId, { copied: true, step: en.steps.copiedOnly, progress: 5 });
  }
  env.log.info(en.logs.finished(Math.round(performance.now() - startedAt)));
  return { filename, width: check.info.width, height: check.info.height };
}

/** Squoosh OxiPNG for PNG captures that fit in memory; a failure keeps the original bytes. */
async function optimisePngBase64(
  base64: string,
  pixels: number,
  expected: { width: number; height: number },
  env: CaptureEnv,
): Promise<string> {
  if (pixels > SQUOOSH_MAX_PIXELS) {
    env.log.info(en.logs.squooshSkipped);
    return base64;
  }
  try {
    const original = decodeBase64(base64);
    const optimised = await optimisePngWithSquoosh(original);
    if (optimised.length === 0 || optimised.length >= original.length) return base64;
    const info = readImageInfo(optimised);
    if (!info || info.format !== "png" || info.width !== expected.width || info.height !== expected.height) {
      return base64;
    }
    env.log.info(en.logs.squooshPng(original.length, optimised.length));
    return bytesToBase64(optimised);
  } catch {
    env.log.warn(en.logs.squooshFailed);
    return base64;
  }
}

/** Stores the captured image for a focused extension page to copy or annotate. */
async function openImagePage(
  jobId: string,
  base64: string,
  mime: string,
  filename: string,
  page: "copy" | "annotate",
): Promise<void> {
  if (mime !== "image/png" && mime !== "image/jpeg") throw new Error("Unsupported image type");
  // The debugger returns base64, so it is decoded once here; the editor then reads the bytes
  // directly instead of decoding a third-larger string again.
  await writePendingImage({ jobId, blob: base64ToBlob(base64, mime), mime, filename }, page);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`${page}.html`) });
}

