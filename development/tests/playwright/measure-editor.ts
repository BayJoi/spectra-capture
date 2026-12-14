/**
 * MEASUREMENT: how long the annotation editor takes to open and to repaint a very large capture.
 * It opens the same picture several times and reports the median, so a change to the base-image
 * path or to the repaint can be compared with an earlier run of the same command.
 *
 *   BUILD_DIR=dist bun development/tests/playwright/measure-editor.ts
 *   BUILD_DIR=dist-copy bun development/tests/playwright/measure-editor.ts
 */
import type { Page } from "playwright";
import { launchExtension, seedPendingImage } from "./helpers";

const BUILD = process.env.BUILD_DIR ?? "dist";
const IMAGE_W = Number(process.env.IMAGE_W ?? 12000);
const IMAGE_H = Number(process.env.IMAGE_H ?? 8000);
const RUNS = Number(process.env.RUNS ?? 2);
/** "full" switches the preview to Full after opening, the way a user turns the reduction off. */
const PREVIEW = process.env.PREVIEW ?? "auto";

async function oneRun(extensionId: string, context: { newPage(): Promise<Page> }, base64: string, label: string): Promise<void> {
  const seedPage = await context.newPage();
  await seedPage.goto(`chrome-extension://${extensionId}/popup.html`);
  await seedPendingImage(seedPage, "annotate", base64, { mime: "image/png" });
  await seedPage.close();

  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    (window as unknown as { __openMark: number }).__openMark = 0;
    const tick = (): void => {
      const dims = document.getElementById("dims")?.textContent ?? "";
      if (dims.includes("×") && !(window as unknown as { __openMark: number }).__openMark) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            (window as unknown as { __openMark: number }).__openMark = performance.now();
          });
        });
        return;
      }
      requestAnimationFrame(tick);
    };
    document.addEventListener("DOMContentLoaded", () => requestAnimationFrame(tick));
  });
  await page.goto(`chrome-extension://${extensionId}/annotate.html`);
  await page.waitForFunction(() => (document.getElementById("save") as HTMLButtonElement | null)?.disabled === false, undefined, { timeout: 120_000 });
  await page.waitForFunction(() => (window as unknown as { __openMark: number }).__openMark > 0, undefined, { timeout: 120_000 });
  const openMs = await page.evaluate(() => (window as unknown as { __openMark: number }).__openMark);
  // Turning the preview off rebuilds the surface and the base cache once; time that switch.
  let switchMs = 0;
  if (PREVIEW === "full") {
    const started = Date.now();
    await page.click("#preview-btn");
    await page.click('#preview-list .dd-option[data-preview="full"]');
    await page.waitForFunction((w) => (document.querySelector("canvas") as HTMLCanvasElement).width === w, IMAGE_W, { timeout: 120_000 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
    switchMs = Date.now() - started;
  }
  const canvas = await page.evaluate(() => {
    const c = document.querySelector("canvas") as HTMLCanvasElement;
    return { w: c.width, h: c.height };
  });

  // One mark, so the layer list has a row whose eye toggles a full repaint.
  const box = (await page.locator("#canvas").boundingBox())!;
  await page.click('.tool[data-tool="rect"]');
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 140, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);

  const repaint = await page.evaluate(async () => {
    const eye = document.querySelector("#layer-list .layer-row .layer-eye") as HTMLElement;
    const settle = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const sync: number[] = [];
    const frame: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      // The click runs the full repaint; the frame sample includes the next two display frames.
      const t = performance.now();
      eye.click();
      sync.push(performance.now() - t);
      await settle();
      frame.push(performance.now() - t);
      eye.click();
      await settle();
    }
    const median = (list: number[]): number => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
    return { sync: median(sync), frame: median(frame) };
  });

  const switched = PREVIEW === "full" ? `, switch to Full ${switchMs} ms` : "";
  console.log(`  ${label}: open ${openMs.toFixed(0)} ms${switched}, repaint work ${repaint.sync.toFixed(1)} ms, repaint to frame ${repaint.frame.toFixed(0)} ms, canvas ${canvas.w} × ${canvas.h}`);
  await page.close();
}

async function main(): Promise<void> {
  const run = await launchExtension(BUILD, false, 1);
  try {
    const generator = await run.context.newPage();
    await generator.goto("about:blank");
    const started = Date.now();
    const base64: string = await generator.evaluate(({ w, h }) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const x = c.getContext("2d")!;
      x.fillStyle = "#ffffff";
      x.fillRect(0, 0, w, h);
      x.fillStyle = "#000000";
      for (let i = 0; i < w; i += 16) x.fillRect(i, 0, 8, h);
      x.fillStyle = "#c2402b";
      x.fillRect(200, 200, w / 10, h / 10);
      return (c.toDataURL("image/png").split(",")[1] ?? "");
    }, { w: IMAGE_W, h: IMAGE_H });
    await generator.close();
    console.log(`${BUILD}: ${IMAGE_W} × ${IMAGE_H} (${Math.round((IMAGE_W * IMAGE_H) / 1e6)} MP), picture built in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    for (let i = 1; i <= RUNS; i += 1) await oneRun(run.extensionId, run.context, base64, `run ${i}`);
  } finally {
    await run.cleanup();
  }
}

await main();
