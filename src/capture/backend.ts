import { en } from "../i18n/en";
import { sleep, withTimeout } from "../shared/async";
import { CaptureError } from "../shared/errors";
import type { CaptureOptions } from "../shared/types";
import { DEFAULT_CAPS, MAX_TEXTURE_SIZE_EXPRESSION, capsForFormat, needsStreamingPng, probedMaxSide, type Caps } from "../shared/caps";
import type { TabWatch } from "./chrome-transport";
import type { CleanupStack } from "./cleanup";
import { DebuggerSession } from "./debugger-session";
import { gate, type CaptureEnv, type Timeouts } from "./capture-controller";
import { assessOutput, toMegapixels, type OutputAssessment } from "../validation/dimensions";
import { getContentSize, waitForReady, warmUpLazyContent } from "./page-metrics";
import { captureFullPage, captureRegion, captureViewport } from "./screenshot-capture";
import { applyViewport, clearViewport } from "./viewport-emulation";
import { pickRegion } from "./region-picker";
import { applyHideFixed, clearPickerArtifacts, runCountdown } from "./effects";
import { applyPreservedHover, clearPreservedHover, clearStaleHoverMarks, markCurrentHover } from "./hover-state";
import { captureTiledRect } from "./tiled-capture";
import { captureStreamingPngRect } from "./streaming-capture";
import { streamFileName } from "../shared/opfs";
import { readImageInfoFromBase64 } from "./image-validation";
import { captureWithCapRetry, tiledWithCapRetry } from "./cap-retry";

/** Says, in the Console, that a large picture can take time and memory. Shown before the gate, so
 * the reason is visible even when the capture waits for confirmation. */
function noteLarge(ctx: Context, assessment: OutputAssessment): void {
  if (assessment.verdict === "confirm") {
    ctx.env.log.warn(en.logs.largeStart(String(toMegapixels(assessment.pixels))));
  }
}

/** The image bytes plus the size we expected before the image arrived. */
export interface Captured {
  /** Base64 image data for the normal in-memory path. Absent when `stream` is set. */
  data?: string;
  expectW: number;
  expectH: number;
  /** A PNG written to OPFS by the streaming writer; only its path is kept in memory. */
  stream?: { path: string; mime: "image/png" };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Everything a backend needs to prepare a page and capture it. */
export interface Context {
  jobId: string;
  opts: CaptureOptions;
  env: CaptureEnv;
  timeouts: Timeouts;
  tabId: number;
  /** The page URL the capture resolved, when the caller knows it. */
  url?: string;
  watch: TabWatch;
  cleanup: CleanupStack;
  /** What this machine can capture. The side cap is replaced by the probed GPU value after attach. */
  caps?: Caps;
  /** Set by the Chromium backend when the browser detaches the debugger mid-capture. */
  detachedReason?: string;
}

/**
 * A platform capture implementation. The controller owns validation, gating, image checks,
 * file naming and saving; a backend only gets a page ready and returns image data.
 */
export interface CaptureBackend {
  readonly kind: "cdp";
  captureInPage(ctx: Context): Promise<Captured>;
}

const stage = (ctx: Context, step: string, progress: number): void =>
  ctx.env.report(ctx.jobId, { step, progress });

/**
 * How long a picture may take, from its pixel count. A 13.5× viewport is a few hundred tiles; the
 * fixed 90 s would cut it off, and an endless wait would hold the debugger forever.
 */
function captureTimeout(pixels: number, timeouts: Timeouts): number {
  return Math.min(240_000, Math.max(timeouts.capture, Math.round(20_000 + (pixels / 1_000_000) * 1500)));
}

/** Streaming PNG is allowed to be very slow, so its timeout grows with the picture size. */
function captureTimeoutStream(pixels: number, timeouts: Timeouts): number {
  return Math.min(86_400_000, Math.max(600_000, Math.round(60_000 + (pixels / 1_000_000) * 30_000), timeouts.capture));
}

/** Where the page is scrolled to, in CSS pixels. */
async function scrollOffset(cdp: DebuggerSession): Promise<{ x: number; y: number }> {
  const result = await cdp.send<{ result?: { value?: { x?: unknown; y?: unknown } } }>("Runtime.evaluate", {
    expression: "({ x: Math.round(window.scrollX), y: Math.round(window.scrollY) })",
    returnByValue: true,
  });
  const value = result.result?.value;
  const x = typeof value?.x === "number" ? value.x : 0;
  const y = typeof value?.y === "number" ? value.y : 0;
  return { x, y };
}

/**
 * Chromium: attach the debugger, emulate the viewport, wait, then use Page.captureScreenshot.
 * Every change registers its own undo step on ctx.cleanup as soon as it becomes necessary.
 */
export class ChromiumBackend implements CaptureBackend {
  readonly kind = "cdp" as const;

  constructor(private readonly transport: CaptureEnv["transport"]) {}

  /**
   * Freezes the hover chain under the pointer for Visible/Full page, where there is no picker to
   * record it earlier. The pointer is normally still on the page during a countdown, so a menu the
   * user opened for the shot stays open through emulation and capture.
   */
  private async freezeCurrentHover(ctx: Context, cdp: DebuggerSession): Promise<void> {
    const marked = await markCurrentHover(cdp);
    if (marked === 0) return;
    ctx.cleanup.add("clear-hover", () => clearPreservedHover(cdp));
    const forced = await applyPreservedHover(cdp);
    if (forced > 0) {
      ctx.env.log.info(en.logs.hoverPreserved(forced));
      // Let hover transitions and any hover-opened menu settle before the pixels are read.
      await sleep(120);
    }
  }

  /** The GPU's texture cap for this tab, falling back to the stored value when it cannot be read. */
  private async probeCaps(ctx: Context, cdp: DebuggerSession): Promise<Caps> {
    const caps = ctx.caps ?? DEFAULT_CAPS;
    try {
      const result = await cdp.send<unknown>("Runtime.evaluate", {
        expression: MAX_TEXTURE_SIZE_EXPRESSION,
        returnByValue: true,
      });
      const side = probedMaxSide(result);
      return side ? { ...caps, maxSide: side } : caps;
    } catch {
      return caps;
    }
  }

  /** One rectangle as a grid of tiles, stitched locally. A tile that is empty or clamped means the
   * real texture cap is below the probed one: the grid is taken again with a smaller cap. */
  private async captureTiled(
    ctx: Context,
    cdp: DebuggerSession,
    rect: Rect,
    assessment: OutputAssessment,
    options: { format: "png" | "jpeg"; quality: number; squoosh?: boolean; firstScreenCssHeight?: number; afterFirstScreen?: () => Promise<void> },
  ): Promise<string> {
    stage(ctx, en.steps.capturing, 4);
    const result = await tiledWithCapRetry({
      caps: ctx.caps ?? DEFAULT_CAPS,
      onRetry: (cap) => ctx.env.log.warn(en.logs.capRetry(cap)),
      tiles: (caps) => withTimeout(
        captureTiledRect(cdp, rect, ctx.opts.dpr, {
          ...options,
          caps,
          onProgress: (done, total) => {
            ctx.env.report(ctx.jobId, { step: en.ui.tileProgress(done, total), progress: 4 });
          },
        }),
        captureTimeout(assessment.pixels, ctx.timeouts),
        en.labels.capture,
      ),
    });
    ctx.caps = result.caps;
    if (result.tiles > 1) ctx.env.log.info(en.logs.tiled(result.tiles));
    return result.data;
  }

  /**
   * A single screenshot, checked against the size we asked for. A GPU can report a larger texture
   * cap than its compositor really allows; the shot then comes back empty or clamped. Halve the cap
   * once and take the same rectangle in tiles, which is always safe.
   */
  private async singleShotWithRetry(
    ctx: Context,
    cdp: DebuggerSession,
    rect: Rect,
    assessment: OutputAssessment,
    singleShot: () => Promise<string>,
    options: { format: "png" | "jpeg"; quality: number; squoosh?: boolean },
    beforeRetry?: () => Promise<void>,
  ): Promise<string> {
    const result = await captureWithCapRetry({
      caps: ctx.caps ?? DEFAULT_CAPS,
      expectedW: assessment.outW,
      expectedH: assessment.outH,
      singleShot,
      readSize: readImageInfoFromBase64,
      onRetry: (cap) => ctx.env.log.warn(en.logs.capRetry(cap)),
      tiles: async (halved) => {
        ctx.caps = halved;
        if (beforeRetry) await beforeRetry();
        return this.captureTiled(ctx, cdp, rect, assessment, options);
      },
    });
    ctx.caps = result.caps;
    return result.data;
  }

  /** Assessment with the format's limits: PNG in Max mode may pass the canvas area and RAM budget. */
  private assess(ctx: Context, width: number, height: number, dpr: number): OutputAssessment {
    return assessOutput(width, height, dpr, capsForFormat(ctx.caps ?? DEFAULT_CAPS, ctx.opts.format, ctx.opts.extreme));
  }

  /** True when this PNG needs the streaming writer (past the canvas area or this machine's budget). */
  private wantsStreaming(ctx: Context, assessment: OutputAssessment): boolean {
    return ctx.opts.format === "png" && needsStreamingPng(assessment.outW, assessment.outH, ctx.caps ?? DEFAULT_CAPS);
  }

  /** Writes the rectangle tile by tile into a streaming PNG in OPFS, retrying with a smaller cap if needed. */
  private async captureStreamedPng(
    ctx: Context,
    cdp: DebuggerSession,
    rect: Rect,
    assessment: OutputAssessment,
    options: { firstScreenCssHeight?: number; afterFirstScreen?: () => Promise<void> },
  ): Promise<Captured> {
    stage(ctx, en.steps.capturing, 4);
    let caps = ctx.caps ?? DEFAULT_CAPS;
    const path = streamFileName(ctx.jobId);
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await withTimeout(
          captureStreamingPngRect(cdp, rect, ctx.opts.dpr, {
            caps,
            path,
            firstScreenCssHeight: options.firstScreenCssHeight,
            afterFirstScreen: options.afterFirstScreen,
            onProgress: (done, total) => {
              ctx.env.report(ctx.jobId, { step: en.ui.tileProgress(done, total), progress: 4 });
            },
          }),
          captureTimeoutStream(assessment.pixels, ctx.timeouts),
          en.labels.capture,
        );
        ctx.caps = caps;
        ctx.env.log.info(en.logs.streamed(result.tiles));
        return { stream: { path: result.path, mime: "image/png" }, expectW: assessment.outW, expectH: assessment.outH };
      } catch (error) {
        const failedTile = error instanceof CaptureError ? error.details.tileCap : undefined;
        if (failedTile === undefined || attempt >= 3 || caps.maxSide <= 2048) throw error;
        ctx.env.log.warn(en.logs.capRetry(failedTile));
        caps = { ...caps, maxSide: Math.max(2048, Math.floor(caps.maxSide / 2)) };
      }
    }
  }

  /** One rectangle: streaming PNG when needed, a single shot when it fits, else a grid of tiles. */
  private async captureRect(
    ctx: Context,
    cdp: DebuggerSession,
    rect: Rect,
    assessment: OutputAssessment,
    options: { format: "png" | "jpeg"; quality: number; squoosh?: boolean; firstScreenCssHeight?: number; afterFirstScreen?: () => Promise<void> },
  ): Promise<Captured> {
    if (this.wantsStreaming(ctx, assessment)) {
      // Refuse before any tile or stream file is made: the editor and clipboard need the whole
      // picture in memory, which streaming avoids on purpose.
      if (ctx.opts.annotate || ctx.opts.copyToClipboard) throw new CaptureError("TOO_LARGE", en.errors.STREAM_TOOLS);
      return this.captureStreamedPng(ctx, cdp, rect, assessment, options);
    }
    if (assessment.singleShot && !options.firstScreenCssHeight && !(options.squoosh && options.format === "jpeg")) {
      const data = await this.singleShotWithRetry(
        ctx,
        cdp,
        rect,
        assessment,
        () => withTimeout(
          captureRegion(cdp, rect, options.format, options.quality),
          ctx.timeouts.capture,
          en.labels.capture,
        ),
        options,
      );
      return { data, expectW: assessment.outW, expectH: assessment.outH };
    }
    const data = await this.captureTiled(ctx, cdp, rect, assessment, options);
    return { data, expectW: assessment.outW, expectH: assessment.outH };
  }

  /**
   * Tiled tiles are document clips, so the page must be at the top: fixed and sticky elements are
   * positioned against the document there, and a scrolled page would move them per tile.
   */
  private async resetScrollForTiles(ctx: Context, cdp: DebuggerSession): Promise<void> {
    const offset = await scrollOffset(cdp);
    if (offset.x === 0 && offset.y === 0) return;
    await cdp.send("Runtime.evaluate", { expression: "window.scrollTo(0, 0)", returnByValue: true });
    ctx.cleanup.add("restore-scroll", async () => {
      await cdp
        .send("Runtime.evaluate", { expression: `window.scrollTo(${offset.x}, ${offset.y})`, returnByValue: true })
        .catch(() => undefined);
    });
    await sleep(ctx.timeouts.settle);
  }

  async captureInPage(ctx: Context): Promise<Captured> {
    const { jobId, opts, env, timeouts, watch } = ctx;
    const cdp = new DebuggerSession(this.transport, ctx.tabId, timeouts.command);

    stage(ctx, en.steps.attaching, 1);
    await cdp.attach();
    // Clear any overlay left behind by an interrupted pick before doing anything else, so a stale
    // highlight can never be baked into this capture or keep suppressing page input.
    await clearPickerArtifacts(cdp);
    // Drop markers left by an interrupted pick so they cannot leak into this capture.
    await clearStaleHoverMarks(cdp);
    env.log.info(en.logs.attached);
    ctx.caps = await this.probeCaps(ctx, cdp);
    ctx.cleanup.add("clear-tab-record", async () => env.report(jobId, { tabId: undefined }));
    ctx.cleanup.add("detach-debugger", () => cdp.detach());
    const unsubscribe = this.transport.onDetach((tabId, reason) => {
      if (tabId === ctx.tabId) ctx.detachedReason = reason;
    });
    ctx.cleanup.add("stop-detach-listener", async () => unsubscribe());
    env.report(jobId, { tabId: ctx.tabId });

    stage(ctx, en.steps.viewport, 2);
    await applyViewport(cdp, opts.width, opts.height, opts.dpr);
    ctx.cleanup.add("clear-viewport", () => clearViewport(cdp).catch(() => undefined));

    stage(ctx, en.steps.waiting, 3);
    await waitForReady(cdp, () => watch.aborted(), timeouts.ready);
    await sleep(timeouts.settle);

    // Lazy loading only matters when the image includes below-the-fold content. A viewport capture
    // never does, so the option is deliberately ignored in Visible/Area/Element modes.
    if (opts.warmUp && opts.mode === "fullpage") {
      stage(ctx, en.steps.lazy, 3);
      const warm = await withTimeout(warmUpLazyContent(cdp, timeouts.capture), timeouts.capture, en.labels.lazyScroll);
      env.log.info(en.logs.scrolled(warm.steps, warm.stable));
      await sleep(timeouts.settle);
    }

    // Optional page effects. Each registers its own undo step so the page is left untouched.
    // "After the first screen" only changes Full page: its first screen is kept as it is and the
    // repeats are hidden after it. Visible, Area and Element have a single screen, so keeping them
    // would mean hiding nothing at all; they keep the plain Hide sticky elements behaviour.
    const hideAfterFirst = opts.hideFixed && opts.hideFixedAfterFirstScreen && opts.mode === "fullpage";
    if (opts.hideFixed && !hideAfterFirst) {
      stage(ctx, en.steps.effects, 3);
      const undo = await applyHideFixed(cdp);
      ctx.cleanup.add("restore-fixed", undo);
      env.log.info(en.logs.fixedHidden);
    }
    if (opts.delay > 0) {
      stage(ctx, en.steps.countdown, 3);
      env.log.info(en.logs.countdown(opts.delay));
      await withTimeout(runCountdown(cdp, opts.delay), (opts.delay + 5) * 1000, en.labels.pageLoad);
    }

    if (opts.mode === "region" || opts.mode === "element") {
      const kind = opts.mode;
      stage(ctx, kind === "region" ? en.steps.selecting : en.steps.selectingElement, 3);
      ctx.cleanup.add("clear-picker", () => clearPickerArtifacts(cdp));
      // The picker marks the hover chain; remove it after the image (or after a cancel/timeout).
      ctx.cleanup.add("clear-hover", () => clearPreservedHover(cdp));
      // With the Settings toggle off the pick waits for the user. The large ceiling is only a
      // safety net for CDP (24 h, well under setTimeout's 32-bit limit), not a user-facing timeout.
      const pickMs = opts.pickTimeout ? 60_000 : 86_400_000;
      const region = await withTimeout(
        pickRegion(cdp, kind, { motion: opts.overlayMotion, padding: opts.padding }, pickMs),
        pickMs + 5_000,
        en.labels.browserStep,
      );
      await clearPickerArtifacts(cdp);
      if (watch.aborted()) throw new CaptureError("NAVIGATED");
      if (ctx.detachedReason) throw new CaptureError("DETACHED");
      // Area and Element pick after the popup closed, so there is no second press to give. The
      // pick itself is the confirmation; the gate still refuses a picture past the hard limits.
      const assessment = this.assess(ctx, region.width, region.height, opts.dpr);
      noteLarge(ctx, assessment);
      gate(assessment, true);
      env.log.info(kind === "region" ? en.logs.regionPicked(region.width, region.height) : en.logs.elementPicked);

      // Chrome keeps the inspector highlight alive for the lifetime of the debugger attachment —
      // hideHighlight alone is not enough. Detaching destroys every CDP-drawn overlay, then a fresh
      // session gives a clean compositor surface and a fully rendered page for the capture.
      stage(ctx, en.steps.capturing, 4);
      await sleep(120);
      await cdp.detach();
      await sleep(180);
      await cdp.attach();
      cdp.clearDetachReason(); // our own detach above fires onDetach, not a real browser detachment
      env.log.info(en.logs.freshCapture);
      await applyViewport(cdp, opts.width, opts.height, opts.dpr);
      ctx.cleanup.add("clear-viewport-fresh", () => clearViewport(cdp).catch(() => undefined));
      // Runs before clear-viewport-fresh (cleanup is LIFO): removing a forced hover after the
      // emulation override is restored can leave Chromium's cached hover styles behind.
      ctx.cleanup.add("clear-hover-fresh", () => clearPreservedHover(cdp));
      await waitForReady(cdp, () => watch.aborted(), timeouts.ready);
      const hovered = await applyPreservedHover(cdp);
      if (hovered > 0) env.log.info(en.logs.hoverPreserved(hovered));
      await sleep(timeouts.settle);
      return this.captureRect(ctx, cdp, region, assessment, opts);
    }

    if (opts.mode === "fullpage") await this.freezeCurrentHover(ctx, cdp);

    if (opts.mode === "viewport") {
      stage(ctx, en.steps.capturing, 4);
      await this.freezeCurrentHover(ctx, cdp);
      const assessment = this.assess(ctx, opts.width, opts.height, opts.dpr);
      const rect = { x: 0, y: 0, width: opts.width, height: opts.height };
      if (assessment.singleShot && !this.wantsStreaming(ctx, assessment) && !(opts.squoosh && opts.format === "jpeg")) {
        const data = await this.singleShotWithRetry(
          ctx,
          cdp,
          rect,
          assessment,
          () => withTimeout(captureViewport(cdp, opts.format, opts.quality), timeouts.capture, en.labels.capture),
          opts,
          () => this.resetScrollForTiles(ctx, cdp),
        );
        return { data, expectW: assessment.outW, expectH: assessment.outH };
      }
      await this.resetScrollForTiles(ctx, cdp);
      return this.captureRect(ctx, cdp, rect, assessment, opts);
    }

    stage(ctx, en.steps.measuring, 4);
    const cssHeight = Math.ceil((await getContentSize(cdp)).height);
    // The popup has no way to read the page, so the real height is kept for its density menu.
    // Its width and page URL are kept too: the height only applies to that page at that width.
    ctx.env.rememberPageHeight?.(ctx.tabId, opts.width, cssHeight, ctx.url);
    const assessment = this.assess(ctx, opts.width, cssHeight, opts.dpr);
    noteLarge(ctx, assessment);
    gate(assessment, opts.confirmLarge);
    const options = hideAfterFirst
      ? {
        format: opts.format,
        quality: opts.quality,
        squoosh: opts.squoosh,
        // One screen first, so a sticky header appears once at the top of the page.
        firstScreenCssHeight: opts.height,
        afterFirstScreen: async () => {
          const undo = await applyHideFixed(cdp);
          ctx.cleanup.add("restore-fixed", undo);
          env.log.info(en.logs.fixedHiddenAfterFirst);
        },
      }
      : { format: opts.format, quality: opts.quality, squoosh: opts.squoosh };
    stage(ctx, en.steps.capturing, 4);
    const fullRect = { x: 0, y: 0, width: opts.width, height: cssHeight };
    if (assessment.singleShot && !hideAfterFirst && !this.wantsStreaming(ctx, assessment) && !(opts.squoosh && opts.format === "jpeg")) {
      const data = await this.singleShotWithRetry(
        ctx,
        cdp,
        fullRect,
        assessment,
        () => withTimeout(
          captureFullPage(cdp, opts.width, cssHeight, opts.format, opts.quality),
          timeouts.capture,
          en.labels.capture,
        ),
        options,
      );
      return { data, expectW: assessment.outW, expectH: assessment.outH };
    }
    return this.captureRect(ctx, cdp, fullRect, assessment, options);
  }
}
