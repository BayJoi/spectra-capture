import { launchExtension, assert } from "./helpers";

/** Verifies the guide page: images, framed cards, reveal behaviour and step badges. */
async function main(): Promise<void> {
  const { context, extensionId, cleanup } = await launchExtension();
  try {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`chrome-extension://${extensionId}/help.html`);
    await page.evaluate(() => document.fonts.ready);
    await Bun.sleep(700);

    const stepCount = await page.$$eval(".steps li", (nodes) => nodes.length);
    assert(stepCount === 5, `expected 5 quick-start steps, got ${stepCount}`);

    const framed = await page.$$eval(".guide[data-spotlight]", (nodes) => nodes.length);
    assert(framed >= 8, `expected framed guide cards, got ${framed}`);

    await page.evaluate(() => window.scrollTo(0, 620));
    await Bun.sleep(500);
    // Sections reveal as they cross the reading band (the observer's rootMargin), so anything
    // inside that band must already be revealed after a scroll and a settle.
    const hidden = await page.$$eval("[data-reveal]", (nodes) =>
      nodes.filter((node) => {
        const r = node.getBoundingClientRect();
        const bandTop = innerHeight * 0.35;
        const bandBottom = innerHeight * 0.45;
        return r.top < bandBottom && r.bottom > bandTop && !node.classList.contains("is-in");
      }).length,
    );
    assert(hidden === 0, `${hidden} in-view elements are still hidden after scrolling`);

    // Visit every screenshot so lazy-loaded images finish before the final check.
    const shotCount = await page.locator('img[src^="screenshots/"]').count();
    for (let i = 0; i < shotCount; i += 1) {
      await page.locator('img[src^="screenshots/"]').nth(i).scrollIntoViewIfNeeded();
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await Bun.sleep(900);
    const images = await page.$$eval("img", (nodes) =>
      nodes.map((node) => ({ src: node.getAttribute("src"), ok: node.complete && node.naturalWidth > 0 })),
    );
    const shots = images.filter((image) => image.src?.startsWith("screenshots/"));
    assert(shots.length >= 10, `expected the guide's section screenshots, got ${shots.length}`);
    assert(shots.every((image) => image.ok), `a guide screenshot failed to load: ${JSON.stringify(shots)}`);

    console.log(`PASS guide: ${stepCount} steps, ${framed} framed cards, ${shots.length} screenshots, reveal OK`);
  } finally {
    await cleanup();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
