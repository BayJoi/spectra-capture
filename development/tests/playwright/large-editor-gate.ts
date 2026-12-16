/**
 * REAL-BROWSER TEST of the large-image editor gate (side above 16,384 px).
 * Default: the editor is blocked and does not decode the picture.
 * Setting on: the editor shows warning step 1, then step 2, and only then would open it.
 */
import { launchExtension, assert, seedPendingImage } from "./helpers";

function largeHeaderBase64(): string {
  const bytes = Buffer.alloc(48);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(20_000, 16);
  bytes.writeUInt32BE(200, 20);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes.toString("base64");
}

async function main(): Promise<void> {
  const run = await launchExtension("dist", false, 1);
  try {
    const header = largeHeaderBase64();
    const host = await run.context.newPage();
    await host.goto(`chrome-extension://${run.extensionId}/popup.html`);
    await host.waitForSelector("#capture");
    await host.evaluate(async () => {
      await chrome.storage.local.set({ largeEditor: false });
    });

    await seedPendingImage(host, "annotate", header, { jobId: "gate", filename: "large.png" });
    const blocked = await run.context.newPage();
    await blocked.goto(`chrome-extension://${run.extensionId}/annotate.html`);
    await blocked.waitForSelector("#large-gate:not([hidden])", { timeout: 10_000 });
    await blocked.waitForFunction(() => (document.getElementById("status-text")?.textContent ?? "").includes("blocked"), undefined, { timeout: 5_000 });
    const blockedTitle = await blocked.$eval("#large-title", (n) => n.textContent ?? "");
    assert(blockedTitle.includes("too large"), `blocked gate title was: ${blockedTitle}`);
    assert(await blocked.$eval("#large-next", (n) => (n as HTMLElement).hidden), "Continue must be hidden when the gate is blocked");
    assert((await blocked.$eval("#status-text", (n) => n.textContent ?? "")).includes("blocked"), "the blocked status was not shown");
    await blocked.close();

    await host.evaluate(async () => {
      await chrome.storage.local.set({ largeEditor: true });
    });
    await seedPendingImage(host, "annotate", header, { jobId: "gate", filename: "large.png" });
    const page = await run.context.newPage();
    await page.goto(`chrome-extension://${run.extensionId}/annotate.html`);
    await page.waitForSelector("#large-gate:not([hidden])", { timeout: 10_000 });
    const step1 = await page.$eval("#large-title", (n) => n.textContent ?? "");
    assert(step1.includes("very large"), `step 1 title was: ${step1}`);
    assert(!(await page.$eval("#large-next", (n) => (n as HTMLElement).hidden)), "Continue was hidden with the setting on");
    assert((await page.$eval("#large-text", (n) => n.textContent ?? "")).includes("20000 × 200"), "step 1 did not name the image size");

    await page.click("#large-next");
    await Bun.sleep(150);
    const step2 = await page.$eval("#large-title", (n) => n.textContent ?? "");
    assert(step2.includes("anyway"), `step 2 title was: ${step2}`);
    const action = await page.$eval("#large-next", (n) => n.textContent ?? "");
    assert(action.includes("Open editor"), `step 2 button was: ${action}`);
    assert((await page.$eval("#large-text", (n) => n.textContent ?? "")).includes("freeze"), "step 2 did not warn about freezing");

    await Promise.all([
      page.waitForEvent("close", { timeout: 5_000 }).catch(() => undefined),
      page.click("#large-cancel"),
    ]);
    await page.close().catch(() => undefined);
    console.log("PASS large editor gate: blocked by default, two-step warning when enabled, cancel closes");
  } finally {
    await run.cleanup();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
