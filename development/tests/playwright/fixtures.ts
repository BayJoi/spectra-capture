import { chromium, type Page } from "playwright";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Checks every local fixture page in development/tests/fixtures. They are loaded in a plain
 * Chromium (no extension needed) because they only describe the kinds of page a capture meets:
 * short, very tall, lazy, sticky, viewport-sized, hover-only and sticky-after-the-first-screen.
 *
 * These are structural checks, not captures: the capture path itself is covered by the
 * raw-CDP suite and the extension suites.
 */

const dir = join(import.meta.dir, "..", "fixtures");

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function load(page: Page, name: string): Promise<void> {
  const html = await readFile(join(dir, name), "utf8");
  await page.setContent(html, { waitUntil: "load" });
}

async function main(): Promise<void> {
  const browser = await chromium.launch({ channel: "chromium", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });

    // A short page: one screen, no tricks.
    await load(page, "normal-page.html");
    assert((await page.$eval("h1", (node) => node.textContent ?? "")).includes("Normal page"), "normal-page is missing its heading");
    assert((await page.evaluate(() => document.documentElement.scrollHeight)) <= 900, "normal-page should fit one screen");

    // A 12000 px tall page, thin enough to test tiling and the size gate.
    await load(page, "long-page.html");
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    assert(tall >= 11_800 && tall <= 12_200, `long-page should be about 12000 px tall, got ${tall}`);
    assert((await page.$$eval("section", (nodes) => nodes.length)) === 40, "long-page should have 40 sections");

    // Lazy images that only decode when scrolled near.
    await load(page, "lazy-images.html");
    // The images are lazy on purpose: they are still undecoded below the fold, which is what
    // "Load lazy images by scrolling" exists for. Only their markup is checked here.
    const lazy = await page.$$eval('img[loading="lazy"]', (nodes) =>
      nodes.map((node) => ({ alt: (node as HTMLImageElement).alt, src: (node as HTMLImageElement).getAttribute("src") ?? "" })));
    assert(lazy.length === 3, `lazy-images should have three lazy images, got ${lazy.length}`);
    assert(lazy.every((image) => image.src.startsWith("data:image/svg")),
      `a lazy fixture image should be embedded, not fetched: ${JSON.stringify(lazy)}`);

    // Fixed and sticky elements, so hiding them is observable.
    await load(page, "fixed-elements.html");
    const positions = await page.evaluate(() => ({
      header: getComputedStyle(document.querySelector("header.fixed")!).position,
      nav: getComputedStyle(document.querySelector("nav.sticky")!).position,
    }));
    assert(positions.header === "fixed", `fixed-elements header should be fixed, got ${positions.header}`);
    assert(positions.nav === "sticky", `fixed-elements nav should be sticky, got ${positions.nav}`);

    // Viewport units follow the emulated viewport, which full-page capture must keep.
    await load(page, "viewport-units.html");
    await page.setViewportSize({ width: 1200, height: 900 });
    const heroTall = await page.evaluate(() => document.querySelector(".hero")!.getBoundingClientRect().height);
    const cardWide = await page.evaluate(() => document.querySelector(".card")!.getBoundingClientRect().width);
    assert(Math.abs(heroTall - 900) <= 1, `the 100vh hero should be 900 px tall, got ${heroTall}`);
    // The card's border is outside its 50vw width (the fixture keeps the default box model).
    assert(Math.abs(cardWide - 600) <= 4, `the 50vw card should be about 600 px wide, got ${cardWide}`);
    await page.setViewportSize({ width: 1200, height: 600 });
    const heroShort = await page.evaluate(() => document.querySelector(".hero")!.getBoundingClientRect().height);
    assert(Math.abs(heroShort - 600) <= 1, `the 100vh hero should follow the viewport, got ${heroShort}`);
    // Below 768 px the media query makes the card 90vw instead of 50vw.
    await page.setViewportSize({ width: 700, height: 900 });
    const cardNarrow = await page.evaluate(() => document.querySelector(".card")!.getBoundingClientRect().width);
    assert(Math.abs(cardNarrow - 630) <= 4, `the card should follow the narrow media query, got ${cardNarrow}`);

    // A CSS-only menu is visible only under the pointer; the click menu needs a click.
    await load(page, "hover-menu.html");
    const menuState = (): Promise<string> =>
      page.$eval(".hover-menu", (node) => getComputedStyle(node).visibility);
    assert((await menuState()) === "hidden", "the hover menu should be hidden without the pointer");
    const hoverBox = (await page.locator(".box").first().boundingBox())!;
    await page.mouse.move(hoverBox.x + hoverBox.width / 2, hoverBox.y + hoverBox.height / 2);
    await page.waitForTimeout(80);
    assert((await menuState()) === "visible", "the hover menu should open under the pointer");
    await page.mouse.move(5, 5);
    await page.waitForTimeout(80);
    assert((await menuState()) === "hidden", "the hover menu should close again when the pointer leaves");
    const jsOpen = (): Promise<boolean> => page.$eval("#js-menu", (node) => node.classList.contains("is-open"));
    assert(!(await jsOpen()), "the JavaScript menu should start closed");
    await page.click("#open-js");
    assert(await jsOpen(), "a click should open the JavaScript menu");

    // A sticky header that only sticks after the first screen.
    await load(page, "sticky-after-first.html");
    const before = await page.$eval("nav.sticky", (node) => node.getBoundingClientRect().top);
    assert(before >= 690, `the sticky nav should start below the 700 px hero, got ${before}`);
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(80);
    const after = await page.$eval("nav.sticky", (node) => node.getBoundingClientRect().top);
    assert(Math.abs(after) <= 1, `the sticky nav should reach the top after scrolling, got ${after}`);

    console.log("PASS fixtures: 7 local pages check short, tall, lazy, sticky, viewport, hover and after-first-screen");
  } finally {
    await browser.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
