import { cp, rm } from "node:fs/promises";
import type { Page } from "playwright";
import { join } from "node:path";
import { launchExtension, seedPendingImage } from "./helpers";
import { ELEMENT_OVERLAY_EXPRESSION, REGION_OVERLAY_EXPRESSION } from "../../../src/capture/region-picker";

/** Regenerates every documentation screenshot from the real built extension. */
/** A 20,000 × 200 PNG header is enough for the editor's large-image gate. */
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
  const out = join(import.meta.dir, "..", "..", "..", "docs", "screenshots");
  // Tiny control crops need a high device pixel ratio or they look soft when the guide scales
  // them up. Full-page guide shots are captured at 1x to keep their file size reasonable.
  const popupRun = await launchExtension("dist", false, 3);
  const guideRun = await launchExtension("dist", false, 1);
  try {
    const popup = await popupRun.context.newPage();
    await popup.goto(`chrome-extension://${popupRun.extensionId}/popup.html`);
    await popup.waitForSelector("#capture");
    await popup.evaluate(() => document.fonts.ready);
    await Bun.sleep(900);

    const frame = popup.locator("#frame");
    const viewport = popup.viewportSize() ?? { width: 1280, height: 720 };
    /** Screenshot a control with breathing room so buttons are never clipped at the edges. */
    const detail = async (
      selector: string,
      name: string,
      padX = 14,
      padTop = 14,
      padBottom = 14,
    ): Promise<void> => {
      const box = await popup.locator(selector).boundingBox();
      if (!box) throw new Error(`cannot find ${selector} for ${name}`);
      const x = Math.max(0, box.x - padX);
      const y = Math.max(0, box.y - padTop);
      await popup.screenshot({
        path: join(out, name),
        clip: {
          x,
          y,
          width: Math.min(viewport.width - x, box.width + padX * 2),
          height: Math.min(viewport.height - y, box.height + padTop + padBottom),
        },
        scale: "device",
      });
    };

    // Whole popup pages stay at CSS resolution for predictable layout in the docs.
    await frame.screenshot({ path: join(out, "popup-size.png"), scale: "css" });
    await detail(".size-row", "size-controls.png");
    await detail(".viewfinder", "viewfinder.png", 14, 10, 4);
    await detail("#ratio + .dd-button", "ratio-dropdown.png");
    // The footer keeps the button, progress cells and READY together instead of cutting the cells.
    await detail(".footer", "capture-button.png", 10, 8, 8);

    await popup.click("#tab-2");
    await Bun.sleep(650);
    await frame.screenshot({ path: join(out, "popup-output.png"), scale: "css" });
    await detail(".row-3", "output-controls.png");
    await popup.locator(".group:has(#squoosh)").scrollIntoViewIfNeeded();
    await Bun.sleep(200);
    await detail(".group:has(#squoosh)", "options-checkboxes.png", 14, 10, 8);
    await detail(".check-row:has(#squoosh)", "squoosh-options.png", 14, 4, 6);
    await detail(".receipt", "receipt.png");

    // Full page has no height to type, so it is the only mode with a measured height to name. The
    // Output page shows the density menu for it; the Size page names the height under the viewfinder.
    await popup.evaluate(() => {
      const radio = document.querySelector('#mode input[value="fullpage"]') as HTMLInputElement;
      radio.checked = true;
      radio.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await Bun.sleep(500);
    await frame.screenshot({ path: join(out, "fullpage-menu.png"), scale: "css" });
    // The height hint sits under the viewfinder, below the fold at 600 px, so scroll to it and crop
    // the group that holds both: the text is the point of this shot.
    await popup.click("#tab-1");
    await Bun.sleep(500);
    await popup.locator("#fullpage-hint").scrollIntoViewIfNeeded();
    await Bun.sleep(200);
    await detail(".group:has(#fullpage-hint)", "fullpage-hint.png");

    await popup.click("#tab-3");
    await Bun.sleep(650);
    await frame.screenshot({ path: join(out, "popup-settings.png"), scale: "css" });
    await detail(".sub-tabs", "settings-groups.png", 14, 10, 10);
    // The group panel scrolls inside the fixed 600 px popup. Give this one crop a taller body so
    // every row is rendered, then restore it.
    await popup.setViewportSize({ width: 1280, height: 1120 });
    const tallBody = await popup.addStyleTag({ content: "body { height: 1000px !important; }" });
    await Bun.sleep(150);
    await detail(".tool-list", "settings-list.png", 14, 10, 10);
    // The checkbox is 14 px; the row carries its name and hint, which is what the guide shows.
    await detail(".tool-row:has(#annotate)", "annotate-toggle.png", 14, 4, 8);
    await detail(".tool-row:has(#allow-large-editor)", "large-editor-toggle.png", 14, 4, 8);
    await tallBody.evaluate((node) => (node as Element).remove());
    await popup.setViewportSize({ width: 1280, height: 720 });
    await Bun.sleep(150);
    // The group panels scroll inside the fixed 600 px popup, so the Files and Keys crops cut their
    // last field and the Change shortcuts button off. Render each panel in full for its shot, then
    // put the viewport and the body back for the next capture.
    await popup.setViewportSize({ width: 1280, height: 1120 });
    const tallGroup = await popup.addStyleTag({ content: "body { height: 1000px !important; }" });
    await Bun.sleep(150);
    await popup.click("#set-tab-2");
    await Bun.sleep(600);
    // Crop the group rather than the panel: the panel stretches to the tall body and would leave
    // half the picture empty, while the group is exactly as tall as its fields.
    await detail("#set-panel-2 .group", "settings-files.png", 14, 10, 10);
    await popup.click("#set-tab-3");
    await Bun.sleep(600);
    await detail("#set-panel-3 .group", "settings-keys.png", 14, 10, 10);
    await tallGroup.evaluate((node) => (node as Element).remove());
    await popup.setViewportSize({ width: 1280, height: 720 });
    await Bun.sleep(150);

    await popup.click("#tab-4");
    await Bun.sleep(650);
    await frame.screenshot({ path: join(out, "popup-console.png"), scale: "css" });
    await detail(".console-tools", "console-tools.png", 16, 6, 4);

    // Annotation editor: seed a pending image through the same IndexedDB handoff the worker uses.
    const sample = await popup.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 720; c.height = 480;
      const x = c.getContext("2d")!;
      x.fillStyle = "#f7f2e6"; x.fillRect(0, 0, 720, 480);
      x.fillStyle = "#f5d200"; x.fillRect(90, 120, 300, 70);
      x.fillStyle = "#2e2118"; x.font = "700 34px sans-serif"; x.fillText("HELLO WORLD", 96, 172);
      x.fillStyle = "#23406b"; x.fillRect(400, 250, 220, 140);
      x.fillStyle = "#c2402b"; x.fillRect(120, 300, 220, 90);
      return c.toDataURL("image/png").split(",")[1] ?? "";
    });
    await seedPendingImage(popup, "annotate", sample, { jobId: "docs", filename: "spectra-capture.png" });
    const editor = await popupRun.context.newPage();
    await editor.goto(`chrome-extension://${popupRun.extensionId}/annotate.html`);
    await editor.waitForSelector("canvas");
    await editor.evaluate(() => document.fonts.ready);
    await Bun.sleep(800);
    await editor.screenshot({ path: join(out, "annotate-editor.png"), scale: "css" });

    // A few marks plus a live selection frame show the tools and the picker-style overlay.
    const eb = (await editor.locator("#canvas").boundingBox())!;
    const pick = async (tool: string): Promise<void> => {
      await editor.click(tool === "blur" || tool === "pixelate" ? "#tab-effects" : "#tab-tools");
      await editor.click(`.tool[data-tool="${tool}"]`);
    };
    const stroke = async (tool: string, ax: number, ay: number, bx: number, by: number): Promise<void> => {
      await pick(tool);
      await editor.mouse.move(eb.x + ax, eb.y + ay);
      await editor.mouse.down();
      await editor.mouse.move(eb.x + bx, eb.y + by, { steps: 8 });
      await editor.mouse.up();
      await Bun.sleep(60);
    };
    await stroke("arrow", 60, 60, 300, 100);
    // The rectangle's Overlay look dims the page around the mark, so it frames the whole editor
    // sample: the capture stays readable while the picker-style frame and brackets are visible.
    await stroke("rect", 60, 70, 660, 410);
    await stroke("highlight", 90, 260, 280, 300);
    await stroke("blur", 400, 260, 600, 380);
    // Select the big rectangle, not the blur box: its inspector shows the Presets, Mark style and
    // Dim rows, which is what the guide describes.
    await pick("select");
    await editor.mouse.click(eb.x + 620, eb.y + 380);
    await Bun.sleep(80);
    await editor.screenshot({ path: join(out, "annotate-tools.png"), scale: "css" });
    await editor.locator(".footbar").screenshot({ path: join(out, "annotate-footer.png"), scale: "css" });
    await editor.close();

    // Large-image gate: blocked by default, then the two-step warning when the setting is on.
    const largeHeader = largeHeaderBase64();
    const largePage = async (setting: boolean): Promise<Page> => {
      await popup.evaluate(async (on) => {
        await chrome.storage.local.set({ largeEditor: on });
      }, setting);
      await seedPendingImage(popup, "annotate", largeHeader, { jobId: "docs-large", filename: "large.png" });
      const page = await popupRun.context.newPage();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`chrome-extension://${popupRun.extensionId}/annotate.html`);
      await page.waitForSelector("#large-gate:not([hidden])", { timeout: 10_000 });
      await Bun.sleep(250);
      return page;
    };
    const blocked = await largePage(false);
    await blocked.screenshot({ path: join(out, "annotate-large-blocked.png"), scale: "css" });
    await blocked.close();
    const warn = await largePage(true);
    await warn.screenshot({ path: join(out, "annotate-large-warning-1.png"), scale: "css" });
    await warn.click("#large-next");
    await Bun.sleep(200);
    await warn.screenshot({ path: join(out, "annotate-large-warning-2.png"), scale: "css" });
    await Promise.all([warn.waitForEvent("close").catch(() => undefined), warn.click("#large-cancel")]);
    await warn.close().catch(() => undefined);
    await popup.evaluate(async () => {
      await chrome.storage.local.set({ largeEditor: false });
    });

    // Sync dist now, before the guide page loads: the guide embeds screenshots by URL, so it would
    // otherwise show the previous build's popup images inside its own screenshots.
    const distShots = join(import.meta.dir, "..", "..", "..", "dist", "screenshots");
    await rm(distShots, { recursive: true, force: true });
    await cp(out, distShots, { recursive: true });

    const guide = await guideRun.context.newPage();
    await guide.setViewportSize({ width: 1440, height: 900 });
    await guide.goto(`chrome-extension://${guideRun.extensionId}/help.html`);
    await guide.evaluate(() => document.fonts.ready);
    await Bun.sleep(1100);
    await guide.screenshot({ path: join(out, "guide-hero.png") });
    await guide.evaluate(() => window.scrollTo(0, 760));
    await Bun.sleep(900);
    await guide.screenshot({ path: join(out, "guide-sections.png") });
    // The rule for a remembered height and a reload is in the density note of section 03, which no
    // other guide view reaches, so scroll to that note and shoot it.
    await guide.locator("#size p.note", { hasText: "Full page uses the height" }).scrollIntoViewIfNeeded();
    await Bun.sleep(700);
    await guide.screenshot({ path: join(out, "guide-height-rule.png") });
    await guide.evaluate(() => {
      const top = (document.getElementById("limits")?.getBoundingClientRect().top ?? 0) + window.scrollY;
      window.scrollTo(0, Math.max(0, top - 90));
    });
    await Bun.sleep(700);
    await guide.screenshot({ path: join(out, "guide-limits.png") });
    await guide.evaluate(() => {
      const top = (document.getElementById("annotate")?.getBoundingClientRect().top ?? 0) + window.scrollY;
      window.scrollTo(0, Math.max(0, top - 90));
    });
    await Bun.sleep(700);
    await guide.screenshot({ path: join(out, "guide-editor.png") });

    // Interactive picker shots: run the exact overlay expressions on a real page, capture the UI,
    // then cancel so they never leave anything behind.
    await guide.evaluate(() => window.scrollTo(0, 0));
    await Bun.sleep(500);
    await guide.evaluate((expr) => {
      (window as unknown as Record<string, unknown>).__spectraPick = eval(expr);
    }, REGION_OVERLAY_EXPRESSION);
    await guide.mouse.move(520, 220);
    await guide.mouse.down();
    await guide.mouse.move(1060, 520, { steps: 6 });
    await Bun.sleep(250);
    await guide.screenshot({ path: join(out, "area-selection.png") });
    await guide.mouse.up();
    await Bun.sleep(250);

    await guide.evaluate((expr) => {
      (window as unknown as Record<string, unknown>).__spectraPick = eval(expr);
    }, ELEMENT_OVERLAY_EXPRESSION);
    await guide.mouse.move(720, 300);
    await Bun.sleep(300);
    await guide.screenshot({ path: join(out, "element-selection.png") });
    await guide.keyboard.press("Escape");
    await Bun.sleep(250);

    // Keep the loaded extension in sync: the build copies these into dist, but screenshots are
    // regenerated after the build, so copy again or the guide shows stale images until the next build.
    // Final sync so the picker shots captured below are in dist too. Clearing first also stops
    // removed screenshots (e.g. old theme shots) from lingering.
    await rm(distShots, { recursive: true, force: true });
    await cp(out, distShots, { recursive: true });
    console.log("Regenerated all documentation screenshots at print-friendly resolution.");
  } finally {
    await popupRun.cleanup();
    await guideRun.cleanup();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
