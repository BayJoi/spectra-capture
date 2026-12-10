import { en } from "../i18n/en";
import { sleep, withTimeout } from "../shared/async";
import { CaptureError } from "../shared/errors";
import type { CaptureOptions } from "../shared/types";
import type { TabWatch } from "./chrome-transport";
import type { CleanupStack } from "./cleanup";
import { DebuggerSession } from "./debugger-session";
import type { CaptureEnv, Timeouts } from "./capture-controller";
import { assessOutput, LIMITS } from "../validation/dimensions";
import { getContentSize, waitForReady, warmUpLazyContent } from "./page-metrics";
import { captureFullPage, captureRegion, captureViewport } from "./screenshot-capture";
import { applyViewport, clearViewport } from "./viewport-emulation";
import { pickRegion } from "./region-picker";
import { applyHideFixed, clearPickerArtifacts, runCountdown } from "./effects";
import { applyPreservedHover, clearPreservedHover, clearStaleHoverMarks, markCurrentHover } from "./hover-state";
import { captureTiledFullPage } from "./tiled-capture";

/** The image bytes plus the size we expected before the image arrived. */
export interface Captured {
  data: string;
  expectW: number;
  expectH: number;
}

/** Everything a backend needs to prepare a page and capture it. */
export interface Context {
  jobId: string;
  opts: CaptureOptions;
  env: CaptureEnv;
  timeouts: Timeouts;
  tabId: number;
  watch: TabWatch;
  cleanup: CleanupStack;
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
      const assessment = assessOutput(region.width, region.height, opts.dpr);
      if (assessment.verdict === "reject") throw new CaptureError("TOO_LARGE", assessment.message);
      if (assessment.verdict === "confirm" && !opts.confirmLarge) {
        throw new CaptureError("CONFIRM_REQUIRED", en.errors.CONFIRM_REQUIRED, { pixels: assessment.pixels });
      }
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
      const data = await withTimeout(
        captureRegion(cdp, region, opts.format, opts.quality),
        timeouts.capture,
        en.labels.capture,
      );
      return { data, expectW: assessment.outW, expectH: assessment.outH };
    }

    if (opts.mode === "fullpage") await this.freezeCurrentHover(ctx, cdp);

    if (opts.mode === "viewport") {
      stage(ctx, en.steps.capturing, 4);
      await this.freezeCurrentHover(ctx, cdp);
      const data = await withTimeout(captureViewport(cdp, opts.format, opts.quality), timeouts.capture, en.labels.capture);
      return { data, expectW: Math.round(opts.width * opts.dpr), expectH: Math.round(opts.height * opts.dpr) };
    }

    stage(ctx, en.steps.measuring, 4);
    const cssHeight = Math.ceil((await getContentSize(cdp)).height);
    const pixels = Math.round(opts.width * opts.dpr) * Math.round(cssHeight * opts.dpr);
    const outH = Math.round(cssHeight * opts.dpr);
    // A tall page can be captured in tiles and stitched locally when it exceeds the single-shot cap.
    // "After the first screen" needs the same path even for a page below that cap: a single
    // full-page shot cannot keep the first screen and hide only the repeats.
    const firstScreenSplit = hideAfterFirst && cssHeight > opts.height + 1;
    if (
      (outH > LIMITS.maxOutputSide || firstScreenSplit) &&
      pixels <= LIMITS.maxOutputPixels &&
      typeof OffscreenCanvas !== "undefined"
    ) {
      // The tiled path returns before the normal assessment below; apply the same large-capture
      // confirmation gate so a 40–100 MP tall page is not silently captured without consent.
      if (pixels > LIMITS.confirmPixels && !opts.confirmLarge) {
        throw new CaptureError("CONFIRM_REQUIRED", en.errors.CONFIRM_REQUIRED, { pixels });
      }
      stage(ctx, en.steps.capturing, 4);
      const result = await withTimeout(
        captureTiledFullPage(cdp, opts.width, cssHeight, opts.dpr, hideAfterFirst
          ? {
            // One screen first, so a sticky header appears once at the top of the page.
            firstScreenCssHeight: opts.height,
            format: opts.format,
            quality: opts.quality,
            afterFirstScreen: async () => {
              const undo = await applyHideFixed(cdp);
              ctx.cleanup.add("restore-fixed", undo);
              env.log.info(en.logs.fixedHiddenAfterFirst);
            },
          }
          : undefined),
        timeouts.capture * 4,
        en.labels.capture,
      );
      env.log.info(en.logs.tiled(result.tiles));
      return { data: result.data, expectW: Math.round(opts.width * opts.dpr), expectH: outH };
    }
    const assessment = assessOutput(opts.width, cssHeight, opts.dpr);
    // The controller has already gated viewport mode; full page needs this second gate.
    if (assessment.verdict === "reject") throw new CaptureError("TOO_LARGE", assessment.message);
    if (assessment.verdict === "confirm" && !opts.confirmLarge) {
      throw new CaptureError("CONFIRM_REQUIRED", en.errors.CONFIRM_REQUIRED, { pixels: assessment.pixels });
    }
    stage(ctx, en.steps.capturing, 4);
    const data = await withTimeout(
      captureFullPage(cdp, opts.width, cssHeight, opts.format, opts.quality),
      timeouts.capture,
      en.labels.capture,
    );
    return { data, expectW: assessment.outW, expectH: assessment.outH };
  }
}
