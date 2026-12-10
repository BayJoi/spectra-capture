/**
 * REAL-BROWSER TEST of the copy page: the auto-close countdown on a real tab, and every Save and
 * error state. The clipboard write is stubbed, because a headless tab never has the focus and the
 * real write would fail, which correctly keeps the page open and skips the countdown.
 */
import type { BrowserContext, Page } from "playwright";
import { launchExtension, assert, seedPendingImage } from "./helpers";

/** The countdown this page is built around. */
const COUNTDOWN_SECONDS = 8;
/** A little slack for the tab-open, decode and copy work before the countdown starts. */
const SLACK_MS = 2_500;

type Run = { context: BrowserContext; extensionId: string };
/** How the clipboard behaves, and how a Save ends. */
type Clipboard = "ok" | "blocked";
type SaveEnd = "complete" | "interrupted" | "start-failed";

/** Writes the pending image through the same single-use IndexedDB handoff the worker uses. */
async function seed(page: Page, extensionId: string, base64: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await seedPendingImage(page, "copy", base64);
}

/** Opens the copy page and waits until the first copy attempt has settled either way. */
async function openCopy(run: Run, clipboard: Clipboard = "ok"): Promise<{ page: Page; startedAt: number }> {
  const page = await run.context.newPage();
  await page.addInitScript((mode: Clipboard) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: mode === "ok" ? async () => undefined : async () => { throw new Error("blocked"); },
      },
    });
  }, clipboard);
  await page.goto(`chrome-extension://${run.extensionId}/copy.html`);
  await page.waitForFunction(
    () => /Copied|Couldn't copy/.test(document.getElementById("status-title")?.textContent ?? ""),
    undefined,
    { timeout: 15_000 },
  );
  const startedAt = Date.now();
  return { page, startedAt };
}

/** A fresh seeded copy page: the pending record is single-use, so every case needs its own. */
async function freshCopy(run: Run, base64: string, clipboard: Clipboard = "ok"): Promise<Page> {
  await seed(await run.context.newPage(), run.extensionId, base64);
  return (await openCopy(run, clipboard)).page;
}

/** Replaces the download API so a Save can be driven to a known end state. */
async function stubDownloads(page: Page, end: SaveEnd): Promise<void> {
  await page.evaluate((mode: SaveEnd) => {
    const downloads = chrome.downloads as unknown as {
      download: () => Promise<number>;
      search: () => Promise<unknown[]>;
    };
    downloads.download = mode === "start-failed"
      ? async () => { throw new Error("blocked"); }
      : async () => 1;
    downloads.search = async () => (mode === "start-failed" ? [] : [{ id: 1, state: mode }]);
  }, end);
}

/** Clicks Save and waits for the status title it should end on. */
async function saveAndWait(page: Page, title: string): Promise<void> {
  await page.click("#download");
  await page.waitForFunction(
    (expected: string) => document.getElementById("status-title")?.textContent === expected,
    title,
    { timeout: 8_000 },
  );
}

const text = (page: Page, id: string): Promise<string> =>
  page.$eval(`#${id}`, (n) => n.textContent ?? "");

/** The number in "This tab closes in 7 s. …", or null when the hint shows no countdown. */
function secondsIn(value: string): number | null {
  const match = /closes in (\d+) s/.exec(value);
  return match ? Number(match[1]) : null;
}

async function main(): Promise<void> {
  const run = await launchExtension("dist", false, 1);
  try {
    const generator = await run.context.newPage();
    await generator.goto("about:blank");
    const base64: string = await generator.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = 160;
      const c = canvas.getContext("2d")!;
      c.fillStyle = "#f7f2e6";
      c.fillRect(0, 0, 240, 160);
      c.fillStyle = "#c2402b";
      c.fillRect(40, 40, 160, 80);
      return (canvas.toDataURL("image/png").split(",")[1] ?? "");
    });
    await generator.close();
    await seed(await run.context.newPage(), run.extensionId, base64);

    // 1. The countdown is real and counts down in plain sight.
    const first = await openCopy(run, "ok");
    const seen: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const left = secondsIn(await text(first.page, "close-hint"));
      assert(left !== null, `The copy page showed no countdown: "${await text(first.page, "close-hint")}"`);
      assert(left <= COUNTDOWN_SECONDS && left >= 1, `The countdown showed ${left} s`);
      seen.push(left);
      await first.page.waitForTimeout(1_100);
    }
    assert(seen[0]! > seen[seen.length - 1]!, `The countdown did not go down: ${seen.join(", ")}`);

    // 2. A click in the page keeps the tab, and it is still open long after the deadline.
    await first.page.click("#title");
    assert((await text(first.page, "close-hint")) === "This tab stays open.", "A click did not keep the tab");
    await first.page.waitForTimeout((COUNTDOWN_SECONDS + 2) * 1_000);
    assert(!first.page.isClosed(), "A tab the user clicked closed anyway");
    assert((await text(first.page, "close-hint")) === "This tab stays open.", "The hint changed after a click");
    await first.page.close();

    // 3. An untouched tab closes itself at its deadline, in a real tab, not on a fake document.
    await seed(await run.context.newPage(), run.extensionId, base64);
    const second = await openCopy(run, "ok");
    await second.page.waitForEvent("close", { timeout: COUNTDOWN_SECONDS * 1_000 + SLACK_MS + 5_000 });
    const elapsed = Date.now() - second.startedAt;
    assert(
      elapsed >= (COUNTDOWN_SECONDS - 1) * 1_000 && elapsed <= COUNTDOWN_SECONDS * 1_000 + SLACK_MS,
      `The tab closed after ${elapsed} ms, not at the ${COUNTDOWN_SECONDS} s deadline`,
    );
    assert(second.page.isClosed(), "The close event fired but the tab is still open");

    // 4. Save works: the button writes the blob and reports the finished download.
    const saved = await freshCopy(run, base64);
    await stubDownloads(saved, "complete");
    await saveAndWait(saved, "Saved to Downloads");
    assert((await text(saved, "status-detail")) === "The image was saved instead of copied.", "Save detail changed");
    assert(!(await saved.$eval("#download", (n) => (n as HTMLButtonElement).disabled)), "Save stayed disabled");
    await saved.close();

    // 5. An interrupted download is reported as a failure, with the old wording.
    const interrupted = await freshCopy(run, base64);
    await stubDownloads(interrupted, "interrupted");
    await saveAndWait(interrupted, "Could not save");
    assert(
      (await text(interrupted, "status-detail")) === "The download was interrupted. Try again, or use Copy instead.",
      `Interrupted detail changed: "${await text(interrupted, "status-detail")}"`,
    );
    assert(!(await interrupted.$eval("#download", (n) => (n as HTMLButtonElement).disabled)), "Save stayed disabled after a failure");
    await interrupted.close();

    // 6. A download that cannot start says so, and does not claim an interruption.
    const refused = await freshCopy(run, base64);
    await stubDownloads(refused, "start-failed");
    await saveAndWait(refused, "Could not save");
    assert(
      (await text(refused, "status-detail")) === "Check your download settings and try again.",
      `Start-failure detail changed: "${await text(refused, "status-detail")}"`,
    );
    await refused.close();

    // 7. A blocked clipboard keeps the page open with no countdown, and Save still works after it.
    const blocked = await freshCopy(run, base64, "blocked");
    assert((await text(blocked, "status-title")) === "Couldn't copy — use Save instead", "A blocked copy was not reported");
    assert((await text(blocked, "close-hint")) === "This tab stays open.", "A failed copy started a countdown");
    await stubDownloads(blocked, "complete");
    await saveAndWait(blocked, "Saved to Downloads");
    await blocked.close();

    console.log(
      `PASS copy: countdown ${seen.join("→")} s, click keeps the tab, untouched tab closed at ${(elapsed / 1000).toFixed(1)} s, Save complete/interrupted/refused and a blocked copy all reported`,
    );
  } finally {
    await run.cleanup();
  }
}

await main();
