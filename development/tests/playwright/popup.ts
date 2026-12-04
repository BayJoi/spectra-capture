import { launchExtension, assert } from "./helpers";

/**
 * The popup page as this test rewrites it: the tab API is replaced by a stub and two sampling
 * arrays are added. A replacing cast, not `Window & {...}`, so the real chrome.tabs types do not
 * fight the stub shapes. None of this ships.
 */
type TestPage = {
  chrome: { tabs: Record<string, unknown> };
  __zoomCalls: number[];
  __popTrace: number[];
};

/** Checks the real popup UI: font, custom buttons, tab navigation, dropdown ARIA and live regions. */
async function main(): Promise<void> {
  const { context, extensionId, cleanup } = await launchExtension();
  try {
    // Keep a normal web tab active so the popup can detect its zoom.
    const target = await context.newPage();
    await target.goto("data:text/html,<h1>zoom fixture</h1>");
    await target.bringToFront();

    const page = await context.newPage();
    // Stub tab zoom to 150% before the popup's init runs, to exercise the zoom warning path.
    await page.addInitScript(() => {
      const win = window as unknown as TestPage;
      win.__zoomCalls = [];
      // In the test harness the popup itself is reported as an active tab; point the popup at a
      // normal web tab so resolveTargetTab() exercises the real detection path.
      win.chrome.tabs.query = async () => [{ id: 999, url: "https://example.com/" }];
      win.chrome.tabs.getZoom = async () => 1.5;
      win.chrome.tabs.setZoom = async (_tabId: number, factor: number) => { win.__zoomCalls.push(factor); };
    });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await page.waitForSelector("#capture");
    await page.waitForTimeout(250);

    // A fresh install starts at the user's monitor resolution, not the generic 1440 × 900.
    const display = await page.evaluate(() => ({ w: window.screen.width, h: window.screen.height }));
    const size = await page.evaluate(() => ({
      w: (document.getElementById("width") as HTMLInputElement).value,
      h: (document.getElementById("height") as HTMLInputElement).value,
    }));
    assert(size.w === String(display.w) && size.h === String(display.h),
      `first-run size should match the monitor: ${size.w}x${size.h} vs ${display.w}x${display.h}`);

    // A zoomed tab shows a non-blocking warning; the reset button only changes zoom on click.
    assert((await page.$eval("#zoom-warning", (n) => !(n as HTMLElement).hidden)) === true,
      "a 150% tab zoom should show the warning");
    assert(((await page.$eval("#zoom-warning-text", (n) => n.textContent)) ?? "").includes("150%"),
      "the warning should name the zoom percentage");
    await page.click("#zoom-reset");
    await page.waitForTimeout(100);
    assert((await page.evaluate(() => (window as unknown as TestPage).__zoomCalls[0])) === 1,
      "reset should set zoom to 100%");
    assert((await page.$eval("#zoom-warning", (n) => (n as HTMLElement).hidden)) === true,
      "the warning should clear after reset");

    for (const selector of ["html", "body", "#width", "#capture-label", ".tab", ".check"]) {
      const font = await page.evaluate((sel) => getComputedStyle(document.querySelector(sel)!).fontFamily, selector);
      assert(/^Inter/.test(font), `expected Inter on ${selector}, got: ${font}`);
    }

    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return document.fonts.check('500 12px "Inter"');
    });
    assert(loaded, "the bundled Inter font did not load in the popup");

    const ids = [
      "preset", "width", "height", "swap", "ratio", "dpr", "format", "quality",
      "warm-up", "motion", "save-size", "delete-size", "reset", "log-copy",
      "log-clear", "capture", "help-link", "tab-1", "tab-2", "tab-3", "tab-4",
      "delay", "hide-fixed", "save-as", "copy-clipboard", "annotate", "notifications",
      "pick-timeout",
    ];
    for (const id of ids) {
      assert((await page.$(`#${id}`)) !== null, `missing control: #${id}`);
    }

    // The dynamic Monitor preset detects the display resolution on open and applies it like any preset.
    const screenSize = await page.evaluate(() => ({ w: window.screen.width, h: window.screen.height }));
    assert((await page.$("#preset option[value='monitor']")) !== null, "missing Monitor preset option");
    await page.selectOption("#preset", "monitor");
    const applied = await page.evaluate(() => ({
      width: (document.getElementById("width") as HTMLInputElement).value,
      height: (document.getElementById("height") as HTMLInputElement).value,
    }));
    assert(applied.width === String(screenSize.w) && applied.height === String(screenSize.h),
      `Monitor preset did not apply the detected resolution: ${applied.width}x${applied.height} vs ${screenSize.w}x${screenSize.h}`);
    await page.selectOption("#preset", "custom");

    const custom = await page.$$eval("button", (buttons) =>
      buttons.filter((button) => button.classList.contains("ui-btn")).length,
    );
    const total = await page.$$eval("button", (buttons) => buttons.length);
    assert(custom === total, `every button should be custom (${custom}/${total})`);

    assert((await page.$("#status-live[aria-live='polite']")) !== null, "missing status live region");
    assert((await page.$("#console-badge[aria-live='polite']")) !== null, "missing console badge live region");
    assert((await page.$("#field-error[role='alert']")) !== null, "missing field error region");

    await page.click("#tab-2");
    assert((await page.$eval("#tab-2", (node) => node.getAttribute("aria-selected"))) === "true", "tab 2 did not activate");

    // No magnetic transforms: fractional-pixel pointer tracking blurred labels on hover.
    assert((await page.$$("[data-magnetic]")).length === 0, "magnetic hover transform must stay off");

    // The active page-tab CARD needs a clearly visible highlight (it was nearly invisible when it
    // reused the generic, much paler selection tint).
    const tabBg = (selector: string): Promise<string> =>
      page.$eval(selector, (node) => getComputedStyle(node).backgroundColor);
    const tabTokens = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return { active: s.getPropertyValue("--tab-active").trim(), hover: s.getPropertyValue("--select-hover").trim() };
    });
    assert(tabTokens.active.length > 0 && tabTokens.active !== tabTokens.hover,
      `the active tab needs its own highlight token, got ${JSON.stringify(tabTokens)}`);
    const active = await tabBg("#tab-2");
    const idle = await tabBg("#tab-3");
    assert(active !== "rgba(0, 0, 0, 0)" && active !== idle,
      `active tab highlight is not visible: active=${active}, idle=${idle}`);

    await page.click("#tab-3");
    assert((await page.$eval("#tab-3", (node) => node.getAttribute("aria-selected"))) === "true", "tab 3 did not activate");
    assert((await page.$eval("#notifications", (node) => (node as HTMLInputElement).checked)) === true,
      "save notifications should be enabled by default");
    assert((await page.$eval("#pick-timeout", (node) => (node as HTMLInputElement).checked)) === false,
      "picker timeout should be off by default");
    await page.click("#tab-4");
    assert((await page.$eval("#tab-4", (node) => node.getAttribute("aria-selected"))) === "true", "tab 4 did not activate");
    const modeValues = await page.$$eval('input[name="mode"]', (nodes) => nodes.map((n) => (n as HTMLInputElement).value));
    for (const mode of ["viewport", "fullpage", "region", "element"]) {
      assert(modeValues.includes(mode), `missing capture mode: ${mode}`);
    }

    // The output receipt keeps its resolution text for Area and Element, not just "PNG · 3×".
    await page.click("#tab-2");
    const viewportReceipt = await page.$eval("#receipt-v", (n) => n.textContent ?? "");
    assert(/\d+ × \d+ px · [A-Z]+ · [\d.]+×/.test(viewportReceipt), `visible receipt wrong: ${viewportReceipt}`);
    for (const mode of ["region", "element"]) {
      await page.evaluate((value) => {
        const radio = document.querySelector<HTMLInputElement>(`input[name="mode"][value="${value}"]`)!;
        radio.checked = true;
        radio.dispatchEvent(new Event("change", { bubbles: true }));
      }, mode);
      const receipt = await page.$eval("#receipt-v", (n) => n.textContent ?? "");
      assert(receipt.includes("px ·") && receipt.includes("×"), `${mode} receipt is missing its size: ${receipt}`);
    }
    await page.evaluate(() => {
      const radio = document.querySelector<HTMLInputElement>('input[name="mode"][value="viewport"]')!;
      radio.checked = true;
      radio.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.click("#tab-1");

    // The ink plate must be VISIBLY replayed. Checking only that an Animation object exists let a
    // real bug through: `!important` CSS and an ease-in curve made the peak ~0.007 (invisible).
    const pressPeak = async (selector: string): Promise<number> => {
      const b = (await page.locator(selector).first().boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      let max = 0;
      for (let i = 0; i < 8; i += 1) {
        await page.waitForTimeout(20);
        const o = await page.$eval(`${selector} .ui-btn__press`, (n) => parseFloat(getComputedStyle(n).opacity));
        max = Math.max(max, o);
      }
      await page.mouse.up();
      await page.waitForTimeout(60);
      return max;
    };
    await page.click(".dd-button");
    await page.waitForSelector(".dd-panel.is-open");
    const controls = await page.$eval(".dd-button", (node) => node.getAttribute("aria-controls"));
    const activeDescendant = await page.$eval(".dd-button", (node) => node.getAttribute("aria-activedescendant"));
    assert(controls, "dropdown button has no aria-controls");
    assert(activeDescendant, "dropdown button has no aria-activedescendant");
    assert((await page.$(`#${activeDescendant}`)) !== null, "aria-activedescendant points to a missing option");
    await page.keyboard.press("Escape");

    // The geometric pop must be identical on open and close. The button's own transform now comes
    // from :hover -> :active only; aria-expanded controls just the border and chevron, so closing
    // sinks and lifts exactly like opening. Sample the host's real computed transform.
    const popTravel = async (): Promise<number> => {
      await page.evaluate(() => {
        const btn = document.querySelector(".dd-button")!;
        const win = window as unknown as TestPage;
        win.__popTrace = [];
        const t0 = performance.now();
        const tick = (): void => {
          win.__popTrace.push(new DOMMatrixReadOnly(getComputedStyle(btn).transform).m42);
          if (performance.now() - t0 < 500) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const fb = (await page.locator(".dd-button").first().boundingBox())!;
      await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(70);
      await page.mouse.up();
      await page.waitForTimeout(540);
      return page.evaluate(() => {
        const t = (window as unknown as TestPage).__popTrace;
        return Math.max(...t) - Math.min(...t);
      });
    };
    const openPop = await popTravel();
    await page.waitForTimeout(380);
    const closePop = await popTravel();
    assert(openPop > 2 && closePop > 2, `pop travel too small: open=${openPop}, close=${closePop}`);
    assert(closePop / openPop > 0.7 && closePop / openPop < 1.4,
      `open and close pop must match: ${openPop} vs ${closePop}`);

    const ddPeak = await pressPeak(".dd-button");
    assert(ddPeak > 0.15, `dropdown press must be visible, peak opacity was ${ddPeak}`);
    const tabPeak = await pressPeak("#tab-2");
    assert(tabPeak > 0.15, `tab press must be visible (no !important override), peak was ${tabPeak}`);

    const guide = await context.newPage();
    await guide.goto(`chrome-extension://${extensionId}/help.html`);
    await guide.waitForSelector("h1");
    for (const selector of ["html", "body", "h1", ".guide p", "code"]) {
      const font = await guide.evaluate((sel) => getComputedStyle(document.querySelector(sel)!).fontFamily, selector);
      assert(/^Inter/.test(font), `expected Inter on guide ${selector}, got: ${font}`);
    }
    const framed = await guide.$$eval(".guide[data-spotlight]", (nodes) => nodes.length);
    assert(framed > 0, "guide sections are not framed with the spotlight card treatment");
    await guide.close();

    // An unsupported active tab is refused immediately; the capture button must not stick.
    /** Points the popup's tab lookup at one URL, so an unsupported page can be exercised. */
    const stubActiveTab = (url: string): Promise<void> =>
      page.evaluate((href) => {
        (window as unknown as TestPage).chrome.tabs.query = async () => [{ id: 1000, url: href }];
      }, url);
    await stubActiveTab("file:///tmp/local.html");
    await page.click("#capture");
    await page.waitForTimeout(200);
    assert((await page.$eval("#capture", (n) => !(n as HTMLButtonElement).disabled)) === true,
      "an unsupported tab must not leave CAPTURE disabled");
    assert(((await page.$eval("#log", (n) => n.textContent ?? "")).includes("Local files")),
      "the console should explain that local files cannot be captured");

    await stubActiveTab("chrome-extension://self/help.html");
    await page.click("#capture");
    await page.waitForTimeout(200);
    assert((await page.$eval("#log", (n) => n.textContent ?? "")).includes("extension page"),
      "the console should distinguish extension pages");

    await stubActiveTab("https://chromewebstore.google.com/detail/example/abc");
    await page.click("#capture");
    await page.waitForTimeout(200);
    assert((await page.$eval("#log", (n) => n.textContent ?? "")).includes("store pages"),
      "the console should explain that extension stores are blocked");
    assert(await page.$eval("#capture", (n) => !(n as HTMLButtonElement).disabled),
      "a store page must not leave CAPTURE disabled");

    const logEntries = await page.$$eval("#log li", (nodes) => nodes.length);
    assert(logEntries > 0, "console log entries missing");
    const consoleText = await page.$eval("#log", (node) => node.textContent ?? "");
    assert(!consoleText.includes("Font check"), "the font-check noise entry is still in the console");

    console.log(`PASS popup: font, ${total} custom buttons, live regions, tabs and dropdown ARIA (${extensionId})`);
  } finally {
    await cleanup();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
