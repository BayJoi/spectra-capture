import { chromium } from "playwright";
import { elementOverlayExpression, regionOverlayExpression } from "../../../src/capture/region-picker";
import {
  applyPreservedHover,
  clearPreservedHover,
  markCurrentHover,
} from "../../../src/capture/hover-state";
import type { CommandSender } from "../../../src/capture/debugger-session";
import { captureRegion } from "../../../src/capture/screenshot-capture";
import { assert } from "./helpers";

/**
 * Regression guard for "the hover I captured is missing from the image".
 *
 * Selecting an Area moves the pointer away from the hovered menu, so CSS `:hover` is gone by the
 * time the screenshot is taken. The picker marks the chain while it is hovered; the capture layer
 * restores it with CSS.forcePseudoState. This exercises the real overlay and CSS domain on a menu
 * that is opened purely by :hover, including the viewport emulation used by a capture.
 */
async function main(): Promise<void> {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await page.setContent(`<!doctype html><style>
      body { margin: 0; padding: 40px; font: 16px sans-serif; background: #fff; }
      #nav { width: 320px; height: 60px; background: #2e2118; position: relative; }
      #nav:hover { background: #c2402b; }
      #menu { display: none; position: absolute; left: 0; top: 60px; width: 320px; height: 120px; background: #f5d200; }
      #nav:hover #menu { display: block; }
      #btn { margin-top: 220px; width: 200px; height: 80px; background: #2e2118; }
      #btn:hover { background: #f5d200; }
    </style>
    <div id="nav">Menu<div id="menu">Hover item</div></div>
    <div id="btn">Button</div>`);
    await page.waitForSelector("#nav");
    const cdp = (await page.context().newCDPSession(page)) as unknown as CommandSender;

    const menuOpen = (): Promise<boolean> =>
      page.evaluate(() => getComputedStyle(document.querySelector("#menu")!).display === "block");
    const marked = (): Promise<number> =>
      page.evaluate(() => document.querySelectorAll("[data-spectra-hover-freeze]").length);

    await page.evaluate((source) => {
      (window as unknown as Record<string, unknown>).__pick = eval(source);
    }, regionOverlayExpression({ motion: false }));
    await page.waitForSelector("[data-spectra-picker]");

    // Hover the menu for long enough to be remembered, then move away to start the selection box.
    // The menu closes during the move; the picker must still capture the chain that was hovered.
    await page.mouse.move(200, 70);
    await page.waitForTimeout(250);
    assert(await menuOpen(), "the CSS hover menu should be open before selecting");
    await page.mouse.move(700, 500);
    await page.mouse.down();
    await page.mouse.move(760, 560, { steps: 4 });
    await page.mouse.up();
    const region = await page.evaluate(async () =>
      (await (window as unknown as Record<string, unknown>).__pick) as { width: number; height: number } | null,
    );
    assert(region && region.width > 0 && region.height > 0, "the area pick should return a region");
    assert(!(await menuOpen()), "the hover menu should close after the pointer leaves it");
    assert((await marked()) > 0, "the picker should mark the hovered chain");

    const forced = await applyPreservedHover(cdp);
    assert(forced > 0, `expected forced hover nodes, got ${forced}`);
    assert(await menuOpen(), "the captured menu should be reopened by the frozen hover state");

    // The real clipped capture path, not just the computed style, must contain the hover colour.
    const shot = await captureRegion(cdp, { x: 40, y: 40, width: 320, height: 60 }, "png", 100);
    const pixel = await page.evaluate(async (base64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${base64}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data);
    }, shot);
    const [r = 0, g = 0, b = 0] = pixel;
    assert(
      r > 180 && g < 90 && b < 70,
      `the screenshot centre should be the hovered vermilion, got ${pixel.join(",")}`,
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 3,
      mobile: false,
    });
    assert(await menuOpen(), "frozen hover must survive viewport emulation");

    // The capture pipeline clears hover before restoring viewport metrics for this reason.
    await clearPreservedHover(cdp);
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await page
      .waitForFunction(() => getComputedStyle(document.querySelector("#menu")!).display === "none", { timeout: 1500 })
      .catch(() => undefined);
    assert(!(await menuOpen()), "clearing the freeze should return the page to its real state");
    assert((await marked()) === 0, "marker attributes must be removed after the capture");

    // Visible/Full page have no picker; the chain under the pointer is marked when capture starts.
    await page.mouse.move(140, 360);
    await page.waitForTimeout(80);
    assert(
      await page.evaluate(() => getComputedStyle(document.querySelector("#btn")!).backgroundColor === "rgb(245, 210, 0)"),
      "the button should be hovered before the viewport capture",
    );
    assert((await markCurrentHover(cdp)) > 0, "the viewport path should mark the current hover chain");
    await page.mouse.move(860, 580);
    assert(
      await page.evaluate(() => getComputedStyle(document.querySelector("#btn")!).backgroundColor === "rgb(46, 33, 24)"),
      "moving away should clear the real hover",
    );
    await applyPreservedHover(cdp);
    assert(
      await page.evaluate(() => getComputedStyle(document.querySelector("#btn")!).backgroundColor === "rgb(245, 210, 0)"),
      "the viewport path should restore the hovered button",
    );
    await clearPreservedHover(cdp);
    await page
      .waitForFunction(
        () => getComputedStyle(document.querySelector("#btn")!).backgroundColor === "rgb(46, 33, 24)",
        { timeout: 1500 },
      )
      .catch(() => undefined);
    assert((await marked()) === 0, "viewport markers must be removed after the capture");

    // Element mode records the hovered chain when the element is clicked, then restores it even
    // though the pointer has already moved away.
    await page.evaluate((source) => {
      (window as unknown as Record<string, unknown>).__elementPick = eval(source);
    }, elementOverlayExpression({ motion: false }));
    await page.waitForSelector("[data-spectra-picker]");
    await page.mouse.move(140, 360);
    await page.mouse.down();
    await page.mouse.up();
    const element = await page.evaluate(async () =>
      (await (window as unknown as Record<string, unknown>).__elementPick) as { width: number; height: number } | null,
    );
    assert(element && element.width > 0 && element.height > 0, "the element pick should return a target");
    await page.mouse.move(860, 580);
    assert((await marked()) > 0, "the element picker should mark the hovered chain");
    await applyPreservedHover(cdp);
    assert(
      await page.evaluate(() => getComputedStyle(document.querySelector("#btn")!).backgroundColor === "rgb(245, 210, 0)"),
      "Element mode should restore the hovered button",
    );
    await clearPreservedHover(cdp);

    console.log("hover-freeze: passed");
  } finally {
    await browser.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
