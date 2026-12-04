import { en } from "../i18n/en";
import { sleep } from "../shared/async";
import { CaptureError } from "../shared/errors";
import type { CommandSender } from "./debugger-session";

interface LayoutMetrics {
  cssContentSize?: { x: number; y: number; width: number; height: number };
}

/** The full scrollable size in CSS pixels. The deprecated `contentSize` field is not used. */
export async function getContentSize(cdp: CommandSender): Promise<{ width: number; height: number }> {
  const size = (await cdp.send<LayoutMetrics>("Page.getLayoutMetrics")).cssContentSize;
  if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height) || size.height <= 0) {
    throw new CaptureError("PROTOCOL", en.notes.noCssHeight);
  }
  return { width: size.width, height: size.height };
}

/** Runs a fixed expression in the page. Only the returned value comes back, never page content. */
export async function evaluate<T>(cdp: CommandSender, expression: string, timeoutMs?: number): Promise<T> {
  const response = await cdp.send<{ result?: { value?: T }; exceptionDetails?: unknown }>("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, timeoutMs);
  if (response.exceptionDetails) throw new CaptureError("PROTOCOL");
  return response.result?.value as T;
}

/** Polls document.readyState until it reads "complete", or fails after the timeout. */
export async function waitForReady(cdp: CommandSender, aborted: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (aborted()) throw new CaptureError("NAVIGATED");
    if ((await evaluate<string>(cdp, "document.readyState")) === "complete") return;
    if (Date.now() >= deadline) throw new CaptureError("TIMEOUT", `${en.labels.pageLoad} took too long.`);
    await sleep(250);
  }
}

/**
 * Scrolls down in overlapping steps so lazy images and IntersectionObserver content load, then
 * restores the visitor's original scroll position. Bounded (80 steps at most) and reads only the
 * scroll height — no page content leaves the page.
 */
export const WARM_UP_EXPRESSION = `(async () => {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const sc = document.scrollingElement || document.documentElement;
  const originalY = sc.scrollTop;
  const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
  let limit = sc.scrollHeight;
  let steps = 0;
  for (let y = 0; y < limit && steps < 80; y += step, steps += 1) {
    sc.scrollTop = y;
    await pause(300);
    limit = Math.max(limit, sc.scrollHeight);
  }
  // Give in-flight lazy images a bounded chance to finish before the page is measured.
  const pending = Array.from(document.images).filter((img) => !img.complete);
  await Promise.race([
    Promise.all(pending.map((img) => img.decode().catch(() => undefined))),
    pause(2500),
  ]);
  const height = sc.scrollHeight;
  sc.scrollTop = originalY;
  await pause(200);
  return { steps: steps, height: height, restored: originalY, stable: Math.abs(sc.scrollTop - originalY) <= 2 };
})()`;

export interface WarmUpResult {
  steps: number;
  height: number;
  restored: number;
  stable: boolean;
}

export async function warmUpLazyContent(cdp: CommandSender, timeoutMs?: number): Promise<WarmUpResult> {
  // The expression can take ~27 s on a long page; the default 20 s command timeout would abort it
  // before it restores the visitor's scroll position. The caller passes the capture budget.
  return (await evaluate<WarmUpResult | undefined>(cdp, WARM_UP_EXPRESSION, timeoutMs)) ??
    { steps: 0, height: 0, restored: 0, stable: false };
}
