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
      "delay", "hide-fixed", "hide-fixed-after", "save-as", "copy-clipboard", "copy-only",
      "editor-format", "annotate", "notifications", "pick-timeout", "padding",
      "name-style", "name-prefix", "folder-on", "folder", "name-preview",
      "shortcut-list", "shortcuts-open",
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

    // The Settings page is split into three groups, so no option has to be found by scrolling
    // one long page. The first group is open, and each tab shows its own panel.
    for (const n of [1, 2, 3]) {
      assert((await page.$(`#set-tab-${n}`)) !== null, `missing settings group tab ${n}`);
      assert((await page.$(`#set-panel-${n}`)) !== null, `missing settings group panel ${n}`);
    }
    assert((await page.$eval("#set-panel-1", (node) => node.classList.contains("is-active"))) === true,
      "the Capture settings group should be open first");
    await page.click("#set-tab-2");
    await page.waitForTimeout(150);
    assert((await page.$eval("#set-tab-2", (node) => node.getAttribute("aria-selected"))) === "true",
      "the Files group tab should activate");
    assert((await page.$eval("#set-panel-2", (node) => node.classList.contains("is-active"))) === true,
      "the Files group panel should be shown");
    assert((await page.$eval("#set-tab-1", (node) => node.getAttribute("aria-selected"))) === "false",
      "only one settings group can be open");
    await page.click("#set-tab-1");
    await page.waitForTimeout(150);

    // A sub-option folds away while its parent switch is off, so the list stays short.
    const groupHeight = (id: string): Promise<number> =>
      page.$eval(`#${id}`, (node) => node.closest(".tool-sub")!.getBoundingClientRect().height);
    assert((await groupHeight("copy-only")) === 0, "copy only should be folded away while its parent is off");

    // The two sub-options cannot be used without their parent option.
    const disabled = (id: string): Promise<boolean> =>
      page.$eval(`#${id}`, (node) => (node as HTMLInputElement).disabled);
    assert(await disabled("copy-only"), "copy only should be off until clipboard copy is on");
    assert(await disabled("editor-format"), "the editor format choice should need clipboard copy");
    assert(await disabled("hide-fixed-after"), "after the first screen should need sticky hiding");
    await page.check("#copy-clipboard");
    await page.waitForTimeout(600);
    assert(!(await disabled("copy-only")) && !(await disabled("editor-format")),
      "clipboard copy should enable its two sub-options");
    assert((await groupHeight("copy-only")) > 20, "turning clipboard copy on should unfold copy only");
    await page.uncheck("#copy-clipboard");
    await page.waitForTimeout(600);
    assert(await disabled("copy-only"), "turning clipboard copy off should disable copy only again");
    assert((await groupHeight("copy-only")) === 0, "turning clipboard copy off should fold copy only again");

    // The name preview follows the style, and the folder only appears when it is on.
    const preview = (): Promise<string> => page.$eval("#name-preview", (n) => n.textContent ?? "");
    assert((await preview()).includes("spectra-capture_"), `unexpected name preview: ${await preview()}`);
    // The naming fields live in the Files group, so open it before typing.
    await page.click("#set-tab-2");
    await page.waitForTimeout(250);
    // Your own start can always be typed; the field is never disabled, and typing it selects
    // My own start rather than the text being ignored.
    assert(!(await page.$eval("#name-prefix", (node) => (node as HTMLInputElement).disabled)),
      "the start field must never be disabled");
    await page.fill("#name-prefix", "my shot");
    await page.waitForTimeout(150);
    assert((await page.$eval("#name-style", (node) => (node as HTMLSelectElement).value)) === "custom",
      "typing a start should select My own start");
    assert((await preview()).includes("my_shot"), `the preview should use the typed start: ${await preview()}`);
    await page.fill("#name-prefix", "");
    await page.waitForTimeout(100);
    await page.selectOption("#name-style", "size");
    await page.waitForTimeout(100);
    await page.selectOption("#name-style", "date");
    await page.waitForTimeout(100);
    assert(/Saves as \d{4}-\d{2}-\d{2}_/.test(await preview()), `date preview wrong: ${await preview()}`);
    await page.check("#folder-on");
    await page.waitForTimeout(100);
    assert((await preview()).includes("Spectra/"), `folder preview missing: ${await preview()}`);
    await page.selectOption("#name-style", "size");
    await page.uncheck("#folder-on");
    await page.waitForTimeout(80);

    // Five commands are listed with the button that opens the browser's shortcut page.
    const shortcutRows = await page.$$eval("#shortcut-list .shortcut-row", (rows) => rows.length);
    assert(shortcutRows === 5, `expected five shortcut rows, got ${shortcutRows}`);
    assert((await page.$("#shortcuts-open")) !== null, "missing the change-shortcuts button");
    // The visible-area command was added with its own key, and the saved-mode one is the fifth.
    const shortcutLabels = await page.$$eval("#shortcut-list .shortcut-row span", (labels) =>
      labels.map((n) => n.textContent ?? ""));
    assert(shortcutLabels.includes("Capture the visible area"),
      `missing the visible-area shortcut: ${shortcutLabels.join(", ")}`);
    assert(shortcutLabels.includes("Capture with the chosen mode"),
      `missing the saved-mode shortcut: ${shortcutLabels.join(", ")}`);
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

    // A pasted "1920x1080@2" fills both size fields and the density in one step.
    await page.evaluate(() => {
      const input = document.getElementById("width") as HTMLInputElement;
      const data = new DataTransfer();
      data.setData("text/plain", "1920x1080@2");
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(100);
    const pasted = await page.evaluate(() => ({
      w: (document.getElementById("width") as HTMLInputElement).value,
      h: (document.getElementById("height") as HTMLInputElement).value,
      dpr: (document.getElementById("dpr") as HTMLSelectElement).value,
    }));
    assert(pasted.w === "1920" && pasted.h === "1080" && pasted.dpr === "2",
      `paste did not fill the size: ${JSON.stringify(pasted)}`);
    // Arrow keys step by one pixel, Shift by ten, without touching the typed value.
    await page.focus("#width");
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(60);
    assert((await page.$eval("#width", (n) => (n as HTMLInputElement).value)) === "1921",
      "ArrowUp should add one pixel");
    await page.keyboard.press("Shift+ArrowUp");
    await page.waitForTimeout(60);
    assert((await page.$eval("#width", (n) => (n as HTMLInputElement).value)) === "1931",
      "Shift+ArrowUp should add ten pixels");
    await page.selectOption("#preset", "custom");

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
    const listName = await page.$eval(".dd-panel", (n) => n.getAttribute("aria-labelledby"));
    assert(listName !== null && (await page.$(`#${listName}`)) !== null, "the open list has no accessible name");
    await page.keyboard.press("Escape");

    // Keyboard only: an arrow on the focused trigger opens the list, arrows and Home/End move the
    // highlight, Enter chooses exactly the highlighted option, and Escape closes without choosing.
    const activeOption = (): Promise<string | null> => page.$eval(".dd-button", (n) => n.getAttribute("aria-activedescendant"));
    const presetValue = (): Promise<string> => page.$eval("#preset", (n) => (n as HTMLSelectElement).value);
    const openList = async (): Promise<void> => {
      await page.focus(".dd-button");
      await page.keyboard.press("ArrowDown");
      await page.waitForSelector(".dd-panel.is-open");
    };
    const valueBeforeKeys = await presetValue();
    await openList();
    const firstOption = await activeOption();
    await page.keyboard.press("ArrowDown");
    const secondOption = await activeOption();
    assert(secondOption !== firstOption, `ArrowDown did not move the dropdown highlight (${firstOption})`);
    await page.keyboard.press("ArrowUp");
    assert((await activeOption()) === firstOption, "ArrowUp did not move the highlight back");
    await page.keyboard.press("End");
    const endOption = await activeOption();
    assert(endOption !== null && endOption !== firstOption, "End did not move to the last option");
    await page.keyboard.press("Home");
    assert((await activeOption()) === firstOption, "Home did not return to the first option");
    await page.keyboard.press("Escape");
    assert(!(await page.$(".dd-panel.is-open")), "Escape did not close the dropdown");
    assert((await presetValue()) === valueBeforeKeys, "Escape changed the dropdown value");

    await openList();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    const wanted = await page.evaluate(() => {
      const id = document.querySelector(".dd-button")!.getAttribute("aria-activedescendant")!;
      return document.getElementById(id)?.textContent ?? "";
    });
    await page.keyboard.press("Enter");
    const afterEnter = await page.evaluate((label) => {
      const select = document.querySelector("#preset") as HTMLSelectElement;
      const option = Array.from(select.options).find((o) => (o.textContent ?? "") === label);
      return {
        value: select.value,
        expected: option?.value ?? null,
        shown: document.querySelector(".dd-button .dd-value")?.textContent ?? "",
        open: !!document.querySelector(".dd-panel.is-open"),
        focus: (document.activeElement as HTMLElement | null)?.className ?? "",
      };
    }, wanted);
    assert(afterEnter.expected !== null && afterEnter.value === afterEnter.expected,
      `Enter chose ${afterEnter.value} instead of ${afterEnter.expected}`);
    assert(afterEnter.shown === wanted, `the button shows "${afterEnter.shown}" instead of "${wanted}"`);
    assert(!afterEnter.open, "Enter left the list open");
    assert(afterEnter.focus.includes("dd-button"), `focus did not return to the trigger (${afterEnter.focus})`);
    assert(afterEnter.value !== valueBeforeKeys, "the keyboard chose the preset that was already selected");

    // Every other list answers the same keys: the trigger opens it, an arrow moves the highlight,
    // End lands on the last choosable option, Enter takes exactly that option, and Escape closes
    // without changing the value. DPR has disabled rows, so End must skip them.
    const lists: { id: string; tab: string; group?: string }[] = [
      { id: "ratio", tab: "#tab-1" },
      { id: "dpr", tab: "#tab-2" },
      { id: "format", tab: "#tab-2" },
      { id: "padding", tab: "#tab-2" },
      { id: "delay", tab: "#tab-3", group: "#set-tab-1" },
      { id: "name-style", tab: "#tab-3", group: "#set-tab-2" },
    ];
    for (const list of lists) {
      await page.click(list.tab);
      if (list.group) await page.click(list.group);
      await page.waitForTimeout(150);
      const trigger = `#${list.id} + .dd-button`;
      assert((await page.$(trigger)) !== null, `${list.id} has no dropdown button`);
      if (list.id === "dpr") {
        // A size whose highest density is refused, so the list has a disabled row for End to skip.
        await page.evaluate(() => {
          for (const [id, value] of [["width", "5000"], ["height", "4000"]] as const) {
            const input = document.getElementById(id) as HTMLInputElement;
            input.value = value;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          }
        });
        await page.waitForTimeout(150);
        const rows = await page.evaluate(() =>
          Array.from((document.getElementById("dpr") as HTMLSelectElement).options).map((o) => o.disabled));
        assert(rows.filter((disabled) => !disabled).length >= 2, `dpr: too few usable densities (${rows})`);
        assert(rows[3], `dpr: 3× should be disabled at 5000 × 4000 (${rows})`);
      }
      await page.focus(trigger);
      await page.keyboard.press("ArrowDown");
      const opened = await page.waitForSelector(".dd-panel.is-open", { timeout: 3000 }).catch(() => null);
      assert(opened, `${list.id}: ArrowDown on its trigger did not open the list`);
      const openedAt = await page.$eval(trigger, (n) => n.getAttribute("aria-activedescendant"));
      await page.keyboard.press("ArrowDown");
      assert((await page.$eval(trigger, (n) => n.getAttribute("aria-activedescendant"))) !== openedAt,
        `${list.id}: ArrowDown did not move the highlight`);
      await page.keyboard.press("End");
      const wanted = await page.evaluate(() => {
        const id = document.querySelector<HTMLElement>(".dd-button[aria-expanded='true']")!.getAttribute("aria-activedescendant")!;
        const row = document.getElementById(id)!;
        return { text: row.textContent ?? "", disabled: row.getAttribute("aria-disabled") === "true" };
      });
      assert(!wanted.disabled, `${list.id}: End landed on a disabled option`);
      await page.keyboard.press("Enter");
      const chosen = await page.evaluate((sel) => {
        const select = document.querySelector(sel) as HTMLSelectElement;
        return {
          value: select.value,
          text: select.selectedOptions[0]?.textContent ?? "",
          shown: document.querySelector(`${sel} + .dd-button .dd-value`)?.textContent ?? "",
          open: !!document.querySelector(".dd-panel.is-open"),
        };
      }, `#${list.id}`);
      assert(chosen.text === wanted.text, `${list.id}: Enter chose "${chosen.text}" instead of "${wanted.text}"`);
      assert(chosen.shown === wanted.text, `${list.id}: the button shows "${chosen.shown}" instead of "${wanted.text}"`);
      assert(!chosen.open, `${list.id}: Enter left the list open`);
      assert(await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, trigger),
        `${list.id}: Enter did not return focus to the trigger`);
      await page.focus(trigger);
      await page.keyboard.press("ArrowDown");
      await page.waitForSelector(".dd-panel.is-open");
      await page.keyboard.press("Escape");
      assert(!(await page.$(".dd-panel.is-open")), `${list.id}: Escape did not close the list`);
      assert((await page.$eval(`#${list.id}`, (n) => (n as HTMLSelectElement).value)) === chosen.value,
        `${list.id}: Escape changed the value`);
    }
    // Back to the first page for the press and pop checks below. The page slides for 0.65 s, so
    // let it settle: its transform moves the button under the mouse.
    await page.click("#tab-1");
    await page.waitForTimeout(800);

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
