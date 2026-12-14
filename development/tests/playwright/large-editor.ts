/**
 * REAL-BROWSER TEST of the annotation editor on a large capture (7000 × 5000, 35 MP). It checks
 * that the editor opens at the automatic half preview, that blur, pixelate and eraser still paint
 * the right pixels, and that the saved full-resolution image carries every effect.
 */
import type { Page } from "playwright";
import { launchExtension, assert, seedPendingImage } from "./helpers";

const IMAGE_W = 7000;
const IMAGE_H = 5000;

async function pickTool(page: Page, tool: string): Promise<void> {
  if (tool === "blur" || tool === "pixelate") {
    if ((await page.$eval("#tab-effects", (n) => n.getAttribute("aria-selected"))) !== "true") await page.click("#tab-effects");
  } else if (await page.$eval("#pane-tools", (n) => (n as HTMLElement).hidden)) {
    await page.click("#tab-tools");
  }
  await page.click(`.tool[data-tool="${tool}"]`);
}

async function main(): Promise<void> {
  const run = await launchExtension("dist", false, 1);
  try {
    // A striped picture, so a blur and a pixelate visibly change fine detail, plus a plain area.
    const generator = await contextPage(run.context);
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
      x.fillRect(200, 3600, 600, 600);
      return (c.toDataURL("image/png").split(",")[1] ?? "");
    }, { w: IMAGE_W, h: IMAGE_H });
    await generator.close();
    // The handoff lives in the extension's own origin, so it is seeded from an extension page.
    const seedPage = await run.context.newPage();
    await seedPage.goto(`chrome-extension://${run.extensionId}/popup.html`);
    await seedPendingImage(seedPage, "annotate", base64, { mime: "image/png" });
    await seedPage.close();

    const page = await run.context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`chrome-extension://${run.extensionId}/annotate.html`);
    await page.waitForFunction(() => (document.getElementById("dims")?.textContent ?? "").includes(String(7000)), undefined, { timeout: 30_000 });
    await page.check("#keep-open");

    const canvasWidth = (): Promise<number> => page.evaluate(() => (document.querySelector("canvas") as HTMLCanvasElement).width);
    // The auto preview keeps a 35 MP capture editable at half size; Save still writes every pixel.
    assert(await canvasWidth() === IMAGE_W / 2, `a ${IMAGE_W} px capture opened at ${await canvasWidth()} px instead of half`);
    const dims = await page.$eval("#dims", (n) => n.textContent ?? "");
    assert(dims.includes("Preview 50%"), `the footer did not name the automatic preview: "${dims}"`);

    const mark = async (tool: string, x1: number, y1: number, x2: number, y2: number): Promise<void> => {
      await pickTool(page, tool);
      const rect = (await page.locator("#canvas").boundingBox())!;
      const at = (x: number, y: number) => ({
        x: rect.x + (x / IMAGE_W) * rect.width,
        y: rect.y + (y / IMAGE_H) * rect.height,
      });
      const from = at(x1, y1);
      const to = at(x2, y2);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(250);
    };

    // Blur and pixelate over stripes, then a pen line that must disappear again under the eraser.
    await mark("blur", 1500, 800, 2500, 1400);
    await mark("pixelate", 3500, 800, 4500, 1400);
    await mark("pen", 1500, 2500, 2500, 2500);
    await mark("eraser", 1480, 2500, 2520, 2500);

    // Read the saved PNG, not the screen: the full-size export uses the image itself as its source.
    const result = await page.evaluate(async () => {
      const downloads = chrome.downloads as unknown as {
        download: () => Promise<number>;
        search: () => Promise<unknown[]>;
      };
      const original = URL.createObjectURL.bind(URL);
      let saved: Blob | null = null;
      (URL as unknown as { createObjectURL: (object: Blob) => string }).createObjectURL = (object: Blob) => {
        if (object instanceof Blob) saved = object;
        return original(object);
      };
      downloads.download = async () => 1;
      downloads.search = async () => [{ id: 1, state: "complete" }];
      (document.getElementById("save") as HTMLButtonElement).click();
      for (let i = 0; i < 200 && !saved; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      (URL as unknown as { createObjectURL: (object: Blob) => string }).createObjectURL = original;
      if (!saved) throw new Error("Save created no image");
      const bitmap = await createImageBitmap(saved);
      const copy = document.createElement("canvas");
      copy.width = bitmap.width;
      copy.height = bitmap.height;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      /** Lightness spread over a small box: high on sharp stripes, low on a blur. */
      const spread = (x: number, y: number, w: number, h: number) => {
        const data = ctx.getImageData(x, y, w, h).data;
        let min = 255;
        let max = 0;
        for (let i = 0; i < data.length; i += 4) {
          const l = (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
          if (l < min) min = l;
          if (l > max) max = l;
        }
        return Math.round(max - min);
      };
      const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      return {
        w: bitmap.width,
        h: bitmap.height,
        blurred: spread(1900, 900, 200, 100),
        erased: [at(1960, 2500), at(2060, 2500), at(2160, 2500)],
        plain: spread(5900, 2900, 200, 200),
        pixelA: at(4000, 1100),
        pixelB: at(4010, 1100),
      };
    });

    assert(result.w === IMAGE_W && result.h === IMAGE_H, `Save wrote ${result.w} × ${result.h} instead of ${IMAGE_W} × ${IMAGE_H}`);
    assert(result.plain > 200, `the saved plain stripes lost their contrast: ${result.plain}`);
    assert(result.blurred < 60, `the saved blur did nothing: spread ${result.blurred} (plain ${result.plain})`);
    assert(result.pixelA[0] === result.pixelB[0], `the saved pixelate left detail: ${result.pixelA[0]} vs ${result.pixelB[0]}`);
    for (const pixel of result.erased) {
      const [r, g, b] = pixel as number[];
      const grey = Math.abs(r! - g!) + Math.abs(g! - b!);
      assert(grey < 40, `the eraser left the pen stroke behind: ${r},${g},${b}`);
    }
    assert(errors.length === 0, `the editor threw: ${errors.join(" | ")}`);

    console.log(`  large editor: ${result.w} × ${result.h}, blur spread ${result.blurred} (plain ${result.plain}), eraser clean, pixelate block equal`);
    console.log("Large-capture editor checks passed.");
  } finally {
    await run.cleanup();
  }
}

/** A scratch page for generating and seeding images. */
async function contextPage(context: { newPage(): Promise<Page> }): Promise<Page> {
  const page = await context.newPage();
  await page.goto("about:blank");
  return page;
}

await main();
