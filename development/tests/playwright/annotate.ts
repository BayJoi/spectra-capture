/**
 * REAL-BROWSER TEST of the annotation editor. Seeds a pending image through the same single-use
 * IndexedDB handoff the worker uses, then exercises tools, the selection-aware inspector,
 * multi-selection, live preview with cancel, editable styles, layers, arrowheads, text, zoom,
 * undo/redo, large captures and the save/download path.
 */
import type { Page } from "playwright";
import { launchExtension, assert, seedPendingImage } from "./helpers";

async function seed(page: Page, extensionId: string, slot: "annotate" | "copy", base64: string, mime = "image/png"): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await seedPendingImage(page, slot, base64, { mime });
}

/** Opens the tool's tab first: blur and pixelate live under Effects. */
async function pickTool(page: Page, tool: string): Promise<void> {
  if (tool === "blur" || tool === "pixelate") {
    if (!(await page.$eval("#tab-effects", (n) => n.getAttribute("aria-selected")) === "true")) await page.click("#tab-effects");
  } else if (await page.$eval("#pane-tools", (n) => (n as HTMLElement).hidden)) {
    await page.click("#tab-tools");
  }
  await page.click(`.tool[data-tool="${tool}"]`);
}

/** Picks a preview resolution from the footer's own dropdown, the way a user does. */
async function pickPreview(page: Page, choice: string): Promise<void> {
  await page.click("#preview-btn");
  await page.waitForSelector("#preview-list .dd-option[data-preview=\"" + choice + "\"]");
  await page.click(`#preview-list .dd-option[data-preview="${choice}"]`);
  await page.waitForTimeout(300);
}

async function pendingCount(page: Page, slot: "annotate" | "copy"): Promise<number> {
  return page.evaluate((key) => new Promise<number>((resolve, reject) => {
    const request = indexedDB.open("spectra-pending", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("images", "readonly");
      const count = tx.objectStore("images").count(key);
      count.onsuccess = () => { db.close(); resolve(count.result); };
      count.onerror = () => reject(count.error);
    };
  }), slot);
}

async function main(): Promise<void> {
  const run = await launchExtension(process.env.BUILD_DIR ?? "dist", false, 1);
  try {
    const generator = await run.context.newPage();
    await generator.goto("about:blank");
    const base64: string = await generator.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 400; c.height = 300;
      const x = c.getContext("2d")!;
      x.fillStyle = "#ffffff"; x.fillRect(0, 0, 400, 300);
      x.fillStyle = "#2e2118"; x.fillRect(120, 100, 160, 100);
      return (c.toDataURL("image/png").split(",")[1] ?? "");
    });
    await seed(generator, run.extensionId, "annotate", base64);
    await generator.close();

    const page = await run.context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`chrome-extension://${run.extensionId}/annotate.html`);
    await page.waitForSelector("canvas");
    await page.waitForFunction(() => (document.getElementById("dims")?.textContent ?? "").includes("400"));
    assert(await page.$eval("#save", (n) => !(n as HTMLButtonElement).disabled), "Save stayed disabled after load");
    assert(await page.$eval("#zoom-level", (n) => n.textContent !== "100%") || (await page.locator("#canvas").boundingBox())!.width <= 400, "Fit view did not size the canvas");

    const data = (): Promise<string> => page.evaluate(() => (document.querySelector("canvas") as HTMLCanvasElement).toDataURL());
    /** Canvas pixels, for checks that a live preview erased every frame it painted. */
    const pixels = (): Promise<number[]> => page.evaluate(() => {
      const c = document.querySelector("canvas") as HTMLCanvasElement;
      return Array.from(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data);
    });
    /** Pixels that differ by more than faint anti-aliasing; a repaint of the same scene gives ~0. */
    const differs = (a: number[], b: number[]): number => {
      let n = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 12) n += 1;
      }
      return n;
    };
    const box = (await page.locator("#canvas").boundingBox())!;
    const draw = async (): Promise<void> => {
      await page.mouse.move(box.x + 40, box.y + 40);
      await page.mouse.down();
      await page.mouse.move(box.x + 140, box.y + 120, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(60);
    };

    // Every drawing tool changes the canvas.
    for (const tool of ["pen", "line", "arrow", "rect", "ellipse", "highlight", "blur", "pixelate", "eraser"]) {
      await pickTool(page, tool);
      assert(await page.$eval(`.tool[data-tool="${tool}"]`, (n) => n.getAttribute("aria-pressed")) === "true", `${tool} not active`);
      const before = await data();
      await draw();
      assert(before !== await data(), `${tool} did not draw`);
    }

    // Freehand shows no selection box while drawing.
    for (const tool of ["highlight", "pen", "eraser"]) {
      await pickTool(page, tool);
      await page.mouse.move(box.x + 20, box.y + 20); await page.mouse.down();
      await page.mouse.move(box.x + 90, box.y + 50, { steps: 5 });
      assert(!(await page.$eval("#sel-overlay", (n) => !(n as HTMLElement).hidden)), `${tool} showed a box`);
      await page.mouse.up(); await page.waitForTimeout(40);
    }

    // Tool-context-sensitive inspector: different tools expose different controls.
    const visibleFor = async (tool: string): Promise<string[]> => {
      await pickTool(page, tool);
      return page.evaluate(() => [...document.querySelectorAll(".insp-section")]
        .filter((s) => !(s as HTMLElement).hidden).map((s) => s.id));
    };
    const pen = await visibleFor("pen");
    const text = await visibleFor("text");
    const rect = await visibleFor("rect");
    assert(pen.includes("ctrl-dash") && !pen.includes("ctrl-fill"), "pen panel wrong");
    assert(text.includes("ctrl-font") && !text.includes("ctrl-dash"), "text panel wrong");
    assert(rect.includes("ctrl-look") && !rect.includes("ctrl-heads"), "rect panel wrong");
    assert(!rect.includes("ctrl-fill") && !rect.includes("ctrl-dash"), "overlay rect still showed fill/dash");
    assert(await page.$eval('#look-seg [data-look="overlay"]', (n) => n.getAttribute("aria-pressed")) === "true",
      "rect did not default to the overlay look");
    assert((await page.$$eval("#color-swatches .color-pop__swatch", (n) => n.length)) === 24, "expected 24 picker swatches");
    assert((await page.$$eval("#blend-list [data-blend]", (n) => n.length)) === 16, "expected 16 blend modes");
    assert(await page.$$eval("input[type=number]", (n) => n.length) === 0, "native number spinners remain");
    for (const [tool, label] of [["pen", "PEN SIZE"], ["blur", "BLUR RADIUS"], ["pixelate", "BLOCK SIZE"], ["text", "FONT SIZE"]] as Array<[string, string]>) {
      await pickTool(page, tool);
      assert(await page.$eval("#size-title", (n) => n.textContent) === label, `${tool} size label wrong`);
    }
    // Size is a slider now, not a chip row plus a stepper.
    await pickTool(page, "pixelate");
    assert(await page.$eval("#ctrl-width input[type=range]", (n) => (n as HTMLInputElement).max === "160"), "block size slider range wrong");
    await page.click("#tab-tools");
    assert(await page.$eval("#width-range", (n) => n.getAttribute("class")?.includes("sc-range")), "size slider is not painted");
    assert((await page.$$eval("#width-seg, #width-stepper", (n) => n.length)) === 0, "old size chips/stepper remain");

    // Tools and effects are separate tabs; the Effects tab only carries redaction tools.
    assert(await page.$eval("#pane-effects", (n) => (n as HTMLElement).hidden), "effects pane starts open");
    await page.click("#tab-effects");
    assert(await page.$eval("#pane-tools", (n) => (n as HTMLElement).hidden), "tools pane stayed open on Effects");
    assert(await page.$eval('.tool[data-tool="blur"]', (n) => n.getAttribute("aria-pressed")) === "true", "Effects tab did not pick Blur");
    // The tab highlight is a plate moved under the selected tab, not only an accent underline.
    const plate = await page.$eval("#tool-tabs", (n) => ({
      x: (n as HTMLElement).style.getPropertyValue("--thumb-x"),
      w: (n as HTMLElement).style.getPropertyValue("--thumb-w"),
    }));
    const effectTab = await page.$eval("#tab-effects", (n) => ({
      left: `${(n as HTMLElement).offsetLeft}px`,
      width: `${(n as HTMLElement).offsetWidth}px`,
    }));
    assert(plate.x === effectTab.left && plate.w === effectTab.width, `the tab plate is not under Effects: ${JSON.stringify({ plate, effectTab })}`);
    await page.click("#tab-tools");
    assert(await page.$eval('.tool[data-tool="select"]', (n) => n.getAttribute("aria-pressed")) === "true", "Tools tab did not return to Select");

    // Presets: every drawing tool offers Spectra looks; eraser has none.
    for (const tool of ["pen", "line", "arrow", "rect", "ellipse", "highlight", "blur", "pixelate", "text"]) {
      await pickTool(page, tool);
      const count = await page.$$eval("#preset-row .preset-use", (n) => n.length);
      assert(count >= 3, `${tool} has too few presets (${count})`);
    }
    await pickTool(page, "pen");
    assert((await page.$$eval("#preset-row .preset-use", (n) => n.map((b) => b.textContent))).includes("Sumi wash"), "pen is missing Sumi wash");
    await pickTool(page, "blur");
    assert((await page.$$eval("#preset-row .preset-use", (n) => n.map((b) => b.textContent))).includes("Redact"), "blur is missing Redact");
    await pickTool(page, "eraser");
    assert(await page.$eval("#ctrl-presets", (n) => (n as HTMLElement).hidden), "the eraser should not offer presets");

    // Built-in Spectra looks apply in one undo step, and a custom preset persists.
    await pickTool(page, "rect");
    const presetNames = await page.$$eval("#preset-row .preset-use", (n) => n.map((b) => b.textContent ?? ""));
    for (const name of ["Spotlight", "Outline", "Card", "Stamp", "Blueprint"]) {
      assert(presetNames.includes(name), `missing rect preset ${name}: ${presetNames.join(", ")}`);
    }
    await page.click('#preset-row .preset-use[data-preset="card"]');
    assert(await page.$eval('#look-seg [data-look="normal"]', (n) => n.getAttribute("aria-pressed")) === "true", "Card did not switch the look");
    assert(await page.$eval("#fill-hex", (n) => (n as HTMLInputElement).value) === "#fffdf6", "Card did not set the fill");
    await page.click('#preset-row .preset-use[data-preset="spotlight"]');
    assert(await page.$eval('#look-seg [data-look="overlay"]', (n) => n.getAttribute("aria-pressed")) === "true", "Spotlight did not switch back");
    const beforePresetUndo = await page.$eval("#stroke-hex", (n) => (n as HTMLInputElement).value);
    await page.click('#preset-row .preset-use[data-preset="blueprint"]');
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(80);
    assert(await page.$eval("#stroke-hex", (n) => (n as HTMLInputElement).value) === beforePresetUndo, "a preset was not a single undo step");

    await page.click('#preset-row .preset-use[data-preset="stamp"]');
    await page.fill("#preset-name", "House stamp");
    await page.click("#preset-save");
    assert(await page.$eval("#preset-row .preset-chip:last-child .preset-use", (n) => n.textContent) === "House stamp", "custom preset chip missing");
    await page.click('#preset-row .preset-use[data-preset="spotlight"]');
    await page.click("#preset-row .preset-chip:last-child .preset-use");
    assert(await page.$eval("#stroke-hex", (n) => (n as HTMLInputElement).value) === "#c2402b", "custom preset did not apply");
    assert(Number(await page.$eval("#width-range", (n) => (n as HTMLInputElement).value)) === 7, "custom preset did not restore the size");

    // A second editor tab proves the custom preset was stored and can be deleted.
    const presetPage = await run.context.newPage();
    await presetPage.goto(`chrome-extension://${run.extensionId}/annotate.html`);
    await presetPage.waitForSelector('.tool[data-tool="rect"]');
    await pickTool(presetPage, "rect");
    await presetPage.waitForSelector("#preset-row .preset-use");
    const storedNames = await presetPage.$$eval("#preset-row .preset-use", (n) => n.map((b) => b.textContent ?? ""));
    assert(storedNames.includes("House stamp"), `custom preset did not persist: ${storedNames.join(", ")}`);
    await presetPage.click("#preset-row [data-preset-del]");
    await presetPage.waitForTimeout(80);
    const afterDelete = await presetPage.$$eval("#preset-row .preset-use", (n) => n.map((b) => b.textContent ?? ""));
    assert(!afterDelete.includes("House stamp"), "deleting the preset did not remove it");
    await presetPage.close();

    // The Overlay look paints the picker's frame; DIM paints the veil, in either direction.
    await page.click("#clear");
    await pickTool(page, "rect");
    await page.click('#look-seg [data-look="overlay"]');
    // The presets above left the tool undimmed, so arm the veil explicitly before drawing.
    await page.click('#dim-seg [data-dim="outside"]');
    await page.mouse.move(box.x + 220, box.y + 60); await page.mouse.down();
    await page.mouse.move(box.x + 320, box.y + 160, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(80);
    const cornerPixel = (): Promise<number[]> => page.evaluate(() => {
      const c = document.querySelector("canvas") as HTMLCanvasElement;
      return [...c.getContext("2d")!.getImageData(1, 1, 1, 1).data];
    });
    const veiled = await cornerPixel();
    assert((veiled[0] ?? 255) < 230 && (veiled[0] ?? 0) > 120, `overlay veil missing: ${veiled.join(",")}`);
    assert(await page.$eval("#ctrl-fill", (n) => (n as HTMLElement).hidden), "overlay rect still offered a fill");
    // DIM has its own amount and direction, independent of the frame and of the mark's opacity.
    assert(!(await page.$eval("#ctrl-dim", (n) => (n as HTMLElement).hidden)), "rect has no DIM control");
    assert(await page.$eval('#dim-seg [data-dim="outside"]', (n) => n.getAttribute("aria-pressed")) === "true",
      "Outside dim was not selected");
    await page.$eval("#dim", (n) => {
      const input = n as HTMLInputElement;
      input.value = "10";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForTimeout(80);
    const lighterVeil = await cornerPixel();
    assert((lighterVeil[0] ?? 0) > (veiled[0] ?? 0) + 20, `veil did not follow the dim amount: ${veiled.join(",")} -> ${lighterVeil.join(",")}`);
    // Opacity fades the frame only; the veil keeps the amount DIM was given.
    await page.$eval("#opacity", (n) => {
      const input = n as HTMLInputElement;
      input.value = "25";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForTimeout(80);
    const veilAfterOpacity = await cornerPixel();
    assert(Math.abs((veilAfterOpacity[0] ?? 0) - (lighterVeil[0] ?? 0)) <= 3, `opacity moved the veil: ${lighterVeil.join(",")} -> ${veilAfterOpacity.join(",")}`);
    // Off clears the veil and leaves the Overlay frame alone.
    await page.click('#dim-seg [data-dim="off"]');
    await page.waitForTimeout(80);
    const plain = await cornerPixel();
    assert((plain[0] ?? 0) >= 250, `dim Off kept the veil: ${plain.join(",")}`);
    assert(await page.$eval('#look-seg [data-look="overlay"]', (n) => n.getAttribute("aria-pressed")) === "true", "dim Off changed the look");
    // Inside dims the box's own area only, so the capture's corner stays untouched.
    await page.click('#dim-seg [data-dim="inside"]');
    await page.waitForTimeout(80);
    assert((await cornerPixel())[0]! >= 250, "inside dim darkened the surround");
    assert(await page.$eval('#dim-seg [data-dim="inside"]', (n) => n.getAttribute("aria-pressed")) === "true", "inside dim was not selected");
    await page.click('#dim-seg [data-dim="outside"]');
    await page.waitForTimeout(80);
    assert((await cornerPixel())[0]! < 230, "outside dim did not come back");
    await page.click('#look-seg [data-look="normal"]');
    await page.waitForTimeout(80);
    assert(!(await page.$eval("#ctrl-fill", (n) => (n as HTMLElement).hidden)), "normal rect has no fill control");
    assert(!(await page.$eval("#ctrl-dash", (n) => (n as HTMLElement).hidden)), "normal rect has no dash control");
    await page.click('#look-seg [data-look="overlay"]');
    await page.waitForTimeout(60);

    // Geometric tools show a picker-style creation frame + W×H badge, no handles; freehand shows none.
    await pickTool(page, "blur");
    await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 120, { steps: 6 });
    assert(!(await page.$eval("#sel-overlay", (n) => (n as HTMLElement).hidden)), "creation frame missing");
    assert(await page.$eval("#sel-frame", (n) => (n as HTMLElement).classList.contains("is-creating")), "creation style missing");
    assert(!(await page.$eval("#sel-size", (n) => (n as HTMLElement).hidden)), "creation W×H badge hidden");
    await page.mouse.up();
    assert(await page.$eval('.tool[data-tool="select"]', (n) => n.getAttribute("aria-pressed")) === "true", "one-shot did not return to Select");
    assert(await page.$eval("#sel-count", (n) => n.textContent) === "1", "one-shot did not select the new mark");

    // Shift constrains a rectangle to a square (and a line to 45°), shown by the W×H badge.
    await page.click("#clear");
    await pickTool(page, "rect");
    await page.keyboard.down("Shift");
    await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 180, box.y + 110, { steps: 5 }); await page.mouse.up();
    await page.keyboard.up("Shift");
    const squareSize = (await page.$eval("#sel-size", (n) => n.textContent ?? "")).split("×").map((v) => Number(v.trim()));
    assert(squareSize[0] === squareSize[1] && (squareSize[0] ?? 0) > 100,
      `Shift did not square the rectangle: ${squareSize.join(" × ")}`);

    // One-shot can be turned off for repeated shapes; the tool then stays active.
    await page.uncheck("#one-shot");
    await pickTool(page, "rect");
    await page.mouse.move(box.x + 240, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 90, { steps: 4 }); await page.mouse.up();
    assert(await page.$eval('.tool[data-tool="rect"]', (n) => n.getAttribute("aria-pressed")) === "true", "one-shot off still switched tools");
    await page.check("#one-shot");
    await pickTool(page, "pen");
    await page.mouse.move(box.x + 40, box.y + 200); await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 240, { steps: 5 });
    assert(await page.$eval("#sel-overlay", (n) => (n as HTMLElement).hidden), "freehand showed a box while drawing");
    await page.mouse.up();

    // Multi-select in the layer list.
    await page.click("#clear");
    for (const [x, y] of [[40, 40], [120, 40], [200, 40]] as Array<[number, number]>) {
      await pickTool(page, "rect");
      await page.mouse.move(box.x + x, box.y + y); await page.mouse.down();
      await page.mouse.move(box.x + x + 40, box.y + y + 40, { steps: 4 }); await page.mouse.up();
    }
    await page.click("#layer-all");
    assert(await page.$eval("#sel-count", (n) => n.textContent) === "3", "select all failed");
    await page.click("#layer-none");
    assert(await page.$eval("#sel-count", (n) => n.textContent) === "0", "deselect failed");
    await page.click("#layer-all");
    await page.click("#layer-invert");
    assert(await page.$eval("#sel-count", (n) => n.textContent) === "0", "invert failed");

    // Select one mark, edit style, resize via handle (which used to be dead).
    await page.click("#layer-all");
    await page.click("#layer-none");
    await pickTool(page, "select");
    await page.mouse.click(box.x + 50, box.y + 50);
    assert(await page.$eval("#insp-title", (n) => n.textContent) === "SELECTED", "selection inspector not shown");
    const handle = (await page.locator("#sel-frame .sel-handle.se").boundingBox())!;
    const beforeResize = await data();
    await page.mouse.move(handle.x + 4, handle.y + 4); await page.mouse.down();
    await page.mouse.move(handle.x + 50, handle.y + 40, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(80);
    assert(beforeResize !== await data(), "resize handle did not resize the mark");

    // Overlay only exposes the controls it paints; Normal brings fill, dash and blend back.
    await page.click('#look-seg [data-look="normal"]');
    await page.fill("#stroke-hex", "#c2402b"); await page.press("#stroke-hex", "Enter");
    await page.click("#blend-btn");
    await page.waitForSelector("#blend-list.is-open");
    const multiplyRow = page.locator('#blend-list [data-blend="multiply"]');
    await multiplyRow.hover();
    assert(await multiplyRow.evaluate((n) => n.classList.contains("is-active")), "blend hover did not use the shared active rail");
    await page.click('#blend-list [data-blend="multiply"]');
    assert(await page.$eval("#blend-value", (n) => n.textContent) === "Multiply", "blend did not apply");
    await page.$eval("#width-range", (n) => {
      const input = n as HTMLInputElement;
      input.value = "16";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert(Number(await page.$eval("#width-range", (n) => (n as HTMLInputElement).value)) === 16, "size slider did not apply");
    assert((await page.$eval("#width-out", (n) => n.textContent)) === "16 px", "size slider readout wrong");

    // Fill set -> clear -> set (transparent mode used to lose the colour).
    await page.fill("#fill-hex", "#c2402b"); await page.press("#fill-hex", "Enter");
    assert(await page.$eval("#fill-hex", (n) => (n as HTMLInputElement).value) === "#c2402b", "fill colour failed");
    await page.click("#fill-clear");
    assert(await page.$eval("#fill-hex", (n) => (n as HTMLInputElement).value) === "transparent", "fill clear failed");

    // Live preview: opacity scrubbing changes the canvas; Escape cancels.
    const beforePreview = await data();
    await page.locator("#opacity").scrollIntoViewIfNeeded();
    const opBox = (await page.locator("#opacity").boundingBox())!;
    await page.mouse.move(opBox.x + opBox.width - 5, opBox.y + opBox.height / 2); await page.mouse.down();
    await page.mouse.move(opBox.x + 10, opBox.y + opBox.height / 2, { steps: 5 });
    await page.waitForTimeout(60);
    assert(beforePreview !== await data(), "live preview did not change the canvas");
    await page.keyboard.press("Escape"); await page.mouse.up(); await page.waitForTimeout(60);
    // A partial repaint and a full repaint can round the veil's antialiasing a hair differently, so
    // "restored" means the same picture within a rounding tolerance, not the same PNG bytes.
    const canvasDelta = (beforeB64: string, afterB64: string): Promise<{ count: number; max: number }> =>
      page.evaluate(async ({ a: beforeSrc, b: afterSrc }) => {
        const load = async (src: string): Promise<Uint8ClampedArray> => {
          const img = new Image();
          img.src = src;
          await img.decode();
          const c = document.createElement("canvas");
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const x = c.getContext("2d")!;
          x.drawImage(img, 0, 0);
          return x.getImageData(0, 0, c.width, c.height).data;
        };
        const a = await load(beforeSrc);
        const b = await load(afterSrc);
        let count = 0;
        let max = 0;
        for (let i = 0; i < a.length; i += 4) {
          const delta = Math.max(
            Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!),
            Math.abs(a[i + 2]! - b[i + 2]!), Math.abs(a[i + 3]! - b[i + 3]!),
          );
          if (delta > 0) count += 1;
          if (delta > max) max = delta;
        }
        return { count, max };
      }, { a: beforeB64, b: afterB64 });

    {
      const delta = await canvasDelta(beforePreview, await data());
      assert(delta.count <= 24 && delta.max <= 3, `Escape did not cancel the preview: ${JSON.stringify(delta)}`);
    }

    // Arrowheads configurable.
    await pickTool(page, "arrow");
    await page.mouse.move(box.x + 200, box.y + 200); await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 260, { steps: 6 }); await page.mouse.up();
    await pickTool(page, "select");
    await page.mouse.click(box.x + 250, box.y + 230);
    await page.click('#head-end button[data-head="circle"]');
    assert(await page.$eval('#head-end button[data-head="circle"]', (n) => n.getAttribute("aria-pressed")) === "true", "arrowhead failed");

    // Undo / redo on a fresh canvas.
    await page.click("#clear");
    await pickTool(page, "rect");
    await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 120, { steps: 6 }); await page.mouse.up();
    const withRect = await data();
    await page.click("#undo"); await page.waitForTimeout(60);
    assert(withRect !== await data(), "undo failed");
    await page.click("#redo");

    // Inline text, no native prompt.
    await page.click("#clear");
    await pickTool(page, "text");
    await page.mouse.click(box.x + 60, box.y + 220);
    await page.waitForSelector(".text-entry");
    await page.fill(".text-entry", "NOTE"); await page.press(".text-entry", "Control+Enter");
    await page.waitForTimeout(60);
    assert((await page.$eval("#status-text", (n) => n.textContent))?.startsWith("Text added"), "text failed");
    // The layer row carries the same "Text N" name as every other mark; it used to read "text".
    const textLayer = await page.$eval("#layer-list .layer-row .layer-name", (n) => n.textContent ?? "");
    assert(textLayer.startsWith("Text 1"), `text layer row is not named Text 1: ${textLayer}`);
    assert(await page.$eval(".tool[data-tool=\"select\"]", (n) => n.getAttribute("aria-pressed")) === "true", "text did not hand control back to Select");
    assert(await page.$eval("#sel-count", (n) => n.textContent) === "1", "new text was not selected");

    // Text is editable after creation: double-click reopens the editor with the existing value.
    await pickTool(page, "select");
    await page.mouse.dblclick(box.x + 90, box.y + 215);
    await page.waitForSelector(".text-entry");
    assert((await page.$eval(".text-entry", (n) => (n as HTMLTextAreaElement).value)) === "NOTE", "text edit did not load value");
    await page.fill(".text-entry", "CHANGED");
    await page.press(".text-entry", "Control+Enter");
    await page.waitForTimeout(80);
    assert((await page.$eval("#status-text", (n) => n.textContent))?.startsWith("Text edited"), "text edit did not commit");

    // Esc finishes text instead of discarding it; the usual undo removes the new mark.
    await page.click("#clear");
    await pickTool(page, "text");
    await page.mouse.click(box.x + 60, box.y + 220);
    await page.waitForSelector(".text-entry");
    await page.fill(".text-entry", "KEEP");
    await page.press(".text-entry", "Escape");
    await page.waitForTimeout(80);
    assert(await page.$(".text-entry") === null, "Esc left the text editor open");
    assert(await page.$eval("#sel-count", (n) => n.textContent) === "1", "Esc discarded the text");
    assert((await page.$eval("#status-text", (n) => n.textContent))?.startsWith("Text added"), "Esc did not report the text");
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(80);
    assert(await page.$eval("#sel-count", (n) => n.textContent) === "0", "undo did not remove the Esc-committed text");
    await page.click("#redo");
    await page.waitForTimeout(80);
    assert(await page.$eval("#clear", (n) => !(n as HTMLButtonElement).disabled), "redo did not restore the text mark");

    assert(await page.$('.tool[data-tool="pen"] .ui-btn__press') !== null, "tools missing press plate");

    // Arrowheads now actually paint, and Line supports them too.
    await page.click("#clear");
    await pickTool(page, "line");
    await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 40, { steps: 5 }); await page.mouse.up();
    await pickTool(page, "select");
    await page.mouse.click(box.x + 120, box.y + 41);
    const linePlain = await data();
    await page.click('#head-end button[data-head="circle"]');
    await page.waitForTimeout(80);
    assert(linePlain !== await data(), "line arrowhead did not paint");
    assert(await page.$eval('#head-end button[data-head="circle"]', (n) => n.getAttribute("aria-pressed")) === "true", "line arrowhead not selected");

    // Text resize uses the rendered font size and keeps the selection box aligned.
    await page.click("#clear");
    await pickTool(page, "text");
    await page.mouse.click(box.x + 70, box.y + 180);
    await page.waitForSelector(".text-entry");
    assert((await page.$eval(".text-entry", (n) => (n as HTMLTextAreaElement).style.fontSize)) !== "", "text entry has no scaled font");
    await page.fill(".text-entry", "RESIZE");
    await page.press(".text-entry", "Control+Enter");
    await page.waitForTimeout(80);
    await pickTool(page, "select");
    await page.mouse.click(box.x + 90, box.y + 190);
    const beforeText = await data();
    await page.$eval("#font-size", (n) => { const input = n as HTMLInputElement; input.value = "48"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(150);
    assert(beforeText !== await data(), "text font size did not redraw");
    assert((await page.$eval("#sel-size", (n) => n.textContent)) !== "0 × 0", "text selection box is empty");
    const textHandle = (await page.locator("#sel-frame .sel-handle.se").boundingBox())!;
    assert(textHandle !== null, "text has no resize handle");
    const beforeTextResize = await data();
    await page.mouse.move(textHandle.x + 4, textHandle.y + 4); await page.mouse.down();
    await page.mouse.move(textHandle.x + 40, textHandle.y + 26, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(100);
    assert(beforeTextResize !== await data(), "text handle resize did not change the text");
    const resizedSize = Number(await page.$eval("#font-size", (n) => (n as HTMLInputElement).value));
    assert(resizedSize > 48, "text resize did not update the size control");
    // The frame follows the painted glyph ink, so the handles sit on the letters, not above them.
    const frameBox = await page.evaluate(() => {
      const frame = document.getElementById("sel-frame")!.getBoundingClientRect();
      return { x: frame.x, y: frame.y, w: frame.width, h: frame.height };
    });
    assert(frameBox.w > 0 && frameBox.h > 0, "text frame has no area after resize");

    // Text shadow: toggle, offsets, blur and colour are real canvas changes.
    await page.click("#clear");
    await pickTool(page, "text");
    await page.mouse.click(box.x + 80, box.y + 250);
    await page.waitForSelector(".text-entry");
    await page.fill(".text-entry", "SHADOW");
    await page.press(".text-entry", "Control+Enter");
    await page.waitForTimeout(80);
    assert(await page.$eval('.tool[data-tool="select"]', (n) => n.getAttribute("aria-pressed")) === "true", "text did not finish as a one-shot");
    assert(!(await page.$eval("#ctrl-shadow", (n) => (n as HTMLElement).hidden)), "text shadow section hidden");
    assert(await page.$eval("#shadow-on", (n) => (n as HTMLInputElement).checked), "text should start in the Spectra vermilion shadow");
    const beforeShadow = await data();
    await page.uncheck("#shadow-on");
    await page.waitForTimeout(80);
    assert(beforeShadow !== await data(), "turning the drop shadow off did not repaint");
    assert(await page.$eval("#shadow-controls", (n) => (n as HTMLElement).hidden), "shadow controls stayed open with the shadow off");
    await page.check("#shadow-on");
    await page.waitForTimeout(80);
    assert(!(await page.$eval("#shadow-controls", (n) => (n as HTMLElement).hidden)), "shadow controls stayed hidden");
    const shadowSize = await page.$eval("#sel-size", (n) => n.textContent);
    await page.$eval("#shadow-x", (n) => { const input = n as HTMLInputElement; input.value = "24"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.$eval("#shadow-blur", (n) => { const input = n as HTMLInputElement; input.value = "9"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(100);
    assert(shadowSize !== await page.$eval("#sel-size", (n) => n.textContent), "shadow bounds did not follow the shadow");
    await page.fill("#shadow-hex", "#000000"); await page.press("#shadow-hex", "Enter");
    assert(await page.$eval("#shadow-hex", (n) => (n as HTMLInputElement).value) === "#000000", "shadow colour did not apply");

    // Shadow opacity is its own control, and a preset applies offset/blur/opacity as one undo step.
    const beforeShadowOpacity = await data();
    await page.$eval("#shadow-opacity", (n) => { const input = n as HTMLInputElement; input.value = "30"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(100);
    assert(beforeShadowOpacity !== await data(), "shadow opacity did not change the pixels");
    assert(await page.$eval("#shadow-opacity-out", (n) => n.textContent) === "30%", "shadow opacity readout wrong");
    const afterShadowOpacity = await data();
    await page.click('#shadow-preset button[data-shadow="glow"]');
    await page.waitForTimeout(100);
    assert(afterShadowOpacity !== await data(), "shadow preset did not change the pixels");
    assert(await page.$eval('#shadow-preset button[data-shadow="glow"]', (n) => n.getAttribute("aria-pressed")) === "true", "shadow preset did not apply");
    assert(await page.$eval("#shadow-x", (n) => (n as HTMLInputElement).value) === "0", "shadow preset did not zero the offset");
    await page.click("#undo");
    await page.waitForTimeout(80);
    assert(afterShadowOpacity === await data(), "shadow preset was not a single undo step");

    // An 8-digit shadow colour keeps its own alpha, and the opacity slider still scales it.
    await page.fill("#shadow-hex", "#000000cc"); await page.press("#shadow-hex", "Enter");
    await page.waitForTimeout(80);
    const withColourAlpha = await data();
    await page.$eval("#shadow-opacity", (n) => { const input = n as HTMLInputElement; input.value = "20"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(100);
    assert(withColourAlpha !== await data(), "shadow opacity was ignored for an 8-digit shadow colour");

    // The colour well opens the picker; a swatch previews live and Done commits it.
    await page.click("#shadow-well");
    await page.waitForSelector("#color-pop:not([hidden])");
    const beforePicker = await data();
    await page.click('#color-swatches .color-pop__swatch[data-color="#c2402b"]');
    await page.waitForTimeout(80);
    assert(beforePicker !== await data(), "picker swatch did not preview the shadow");
    await page.click(".color-pop__done");
    await page.waitForTimeout(80);
    assert(await page.$eval("#shadow-hex", (n) => (n as HTMLInputElement).value) === "#c2402b", "picker did not commit the shadow colour");

    // Keyboard only: Enter on the well opens the picker with focus in the colour field, Tab reaches
    // the hue slider, the hex field, the eyedropper and the swatches, Enter on a swatch previews it
    // without closing, Escape cancels and returns focus, and Tab stays inside the dialog.
    const activeMatches = (selector: string): Promise<boolean> =>
      page.evaluate((sel) => !!document.activeElement?.matches(sel), selector);
    const shadowHex = (): Promise<string> => page.$eval("#shadow-hex", (n) => (n as HTMLInputElement).value);
    const colourBeforeKeys = await shadowHex();
    await page.focus("#shadow-well");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#color-pop:not([hidden])");
    assert(await activeMatches(".color-pop__sv"), "the picker did not take focus when it opened");
    assert((await page.$eval(".color-pop__title", (n) => n.textContent ?? "")).length > 0 &&
      (await page.$eval("#color-pop", (n) => n.getAttribute("aria-labelledby"))) === "color-pop-title",
      "the picker dialog is not named by its title");
    // The colour field speaks its value, and the words change as the keys move.
    const spokenColour = (): Promise<string> => page.$eval("#color-pop-sv-value", (n) => n.textContent ?? "");
    const spokenBefore = await spokenColour();
    assert(spokenBefore.includes("Saturation") && spokenBefore.includes("#"),
      `the colour field says nothing about the colour ("${spokenBefore}")`);
    assert((await page.$eval("#color-pop-sv-value", (n) => n.getAttribute("aria-live"))) === "polite",
      "the spoken colour is not a live region");
    await page.keyboard.press("ArrowRight");
    assert((await spokenColour()) !== spokenBefore,
      `the spoken colour did not follow the arrow key ("${spokenBefore}")`);
    await page.keyboard.press("ArrowUp");
    assert((await spokenColour()).includes("brightness"), "the spoken colour lost its brightness");
    const hueBefore = await page.$eval(".color-pop__hue", (n) => n.getAttribute("aria-valuenow"));
    await page.keyboard.press("Tab");
    assert(await activeMatches(".color-pop__hue"), "Tab did not reach the hue slider");
    assert((await spokenColour()) === "", "the colour field kept speaking after focus left it");
    await page.keyboard.press("ArrowRight");
    assert(hueBefore !== await page.$eval(".color-pop__hue", (n) => n.getAttribute("aria-valuenow")),
      "the hue slider ignored ArrowRight");
    await page.keyboard.press("Tab");
    assert(await activeMatches(".color-pop__hex input"), "Tab did not reach the hex field");
    await page.keyboard.press("Tab");
    assert(await activeMatches(".color-pop__eye"), "Tab did not reach the eyedropper");
    await page.keyboard.press("Tab");
    assert(await activeMatches(".color-pop__swatch"), "Tab did not reach the swatches");
    // Each grid is one Tab stop: the arrows move inside it, eight per row, Home/End to the ends.
    const swatchIndex = (): Promise<number> => page.evaluate(() =>
      Array.from(document.querySelectorAll("#color-swatches .color-pop__swatch")).indexOf(document.activeElement as Element));
    assert((await page.$$eval("#color-swatches .color-pop__swatch[tabindex='0']", (n) => n.length)) === 1,
      "the swatch grid is not a single Tab stop");
    // The stop follows the last swatch that had focus, so start from a known place.
    await page.keyboard.press("Home");
    assert((await swatchIndex()) === 0, "Home did not go to the first swatch");
    await page.keyboard.press("ArrowRight");
    assert((await swatchIndex()) === 1, "ArrowRight did not move to the next swatch");
    await page.keyboard.press("ArrowDown");
    assert((await swatchIndex()) === 9, "ArrowDown did not move one row down");
    await page.keyboard.press("End");
    assert((await swatchIndex()) === 23, "End did not reach the last swatch");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    assert(await activeMatches(".color-pop__swatch"), "Enter on a swatch closed the picker instead of choosing it");
    assert((await page.$$eval(".color-pop__swatch[aria-pressed='true']", (n) => n.length)) === 1,
      "the chosen swatch is not marked as pressed");
    const recents = await page.$$eval(".color-pop__recent .color-pop__swatch", (n) => n.length);
    const recentStops = await page.$$eval(".color-pop__recent .color-pop__swatch[tabindex='0']", (n) => n.length);
    assert(recentStops === Math.min(recents, 1), `the recents row is not a single Tab stop (${recentStops} of ${recents})`);
    await page.keyboard.press("Tab");
    assert(!(await activeMatches("#color-swatches .color-pop__swatch")), "Tab stayed inside the swatch grid");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(80);
    assert(!(await page.$("#color-pop:not([hidden])")), "Escape did not close the picker");
    assert((await shadowHex()) === colourBeforeKeys, "Escape kept the colour the keys previewed");
    assert(await activeMatches("#shadow-well"), "Escape did not return focus to the well");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#color-pop:not([hidden])");
    await page.focus(".color-pop__done");
    await page.keyboard.press("Tab");
    assert(await activeMatches(".color-pop__close"), "Tab left the picker instead of wrapping to its first control");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(80);

    // A preview has to erase every frame it painted, not only the first and the last: scrubbing the
    // size up and back down used to leave the wider type behind as horizontal bands.
    const sizeSlider = (await page.locator("#font-size").boundingBox())!;
    const sizeY = sizeSlider.y + sizeSlider.height / 2;
    await page.mouse.move(sizeSlider.x + 6, sizeY);
    await page.mouse.down();
    await page.mouse.move(sizeSlider.x + sizeSlider.width * 0.55, sizeY, { steps: 6 });
    await page.mouse.move(sizeSlider.x + sizeSlider.width * 0.12, sizeY, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const scrubbed = await pixels();
    const scrubEye = page.locator("#layer-list .layer-row .layer-eye").first();
    await scrubEye.click(); await page.waitForTimeout(80);
    await scrubEye.click(); await page.waitForTimeout(150);
    const scrubDelta = differs(scrubbed, await pixels());
    assert(scrubDelta < 8, `scrubbing the text size left the earlier sizes behind (${scrubDelta} px)`);

    // Style edits with no selection change tool defaults and are undoable too.
    await pickTool(page, "text");
    const defaultStroke = await page.$eval("#stroke-hex", (n) => (n as HTMLInputElement).value);
    await page.fill("#stroke-hex", "#23406b"); await page.press("#stroke-hex", "Enter");
    assert(await page.$eval("#stroke-hex", (n) => (n as HTMLInputElement).value) === "#23406b", "tool default colour did not apply");
    assert(!(await page.$eval("#undo", (n) => (n as HTMLButtonElement).disabled)), "tool style change was not undoable");
    await page.click("#undo");
    await page.waitForTimeout(80);
    assert(await page.$eval("#stroke-hex", (n) => (n as HTMLInputElement).value) === defaultStroke, "undo did not restore the tool default");

    // Highlight is fully selectable and has its own blend, dash and size controls.
    await page.click("#clear");
    await pickTool(page, "highlight");
    await page.mouse.move(box.x + 40, box.y + 230); await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 230, { steps: 6 }); await page.mouse.up();
    assert(await page.$eval('.tool[data-tool="highlight"]', (n) => n.getAttribute("aria-pressed")) === "true", "highlight should stay active for repeated strokes");
    await pickTool(page, "select");
    await page.mouse.click(box.x + 130, box.y + 230);
    assert(await page.$eval("#insp-title", (n) => n.textContent) === "SELECTED", "highlight could not be selected");
    assert(!(await page.$eval("#ctrl-blend", (n) => (n as HTMLElement).hidden)), "highlight blend controls hidden");
    assert(await page.$eval("#blend-value", (n) => n.textContent) === "Difference", "highlight default blend is not Difference");
    const beforeHighlight = await data();
    await page.click("#blend-btn");
    await page.waitForSelector("#blend-list.is-open");
    // Hovering a blend row previews it on the mark, whichever tool drew it, and leaving restores it.
    const beforeBlendHover = await pixels();
    await page.hover('#blend-list [data-blend="multiply"]');
    await page.waitForTimeout(150);
    assert(differs(beforeBlendHover, await pixels()) > 20, "blend hover did not preview the mode");
    await page.hover("#blend-btn");
    await page.waitForTimeout(250);
    assert(differs(beforeBlendHover, await pixels()) < 8, "leaving a blend row left its preview behind");
    await page.click('#blend-list [data-blend="screen"]');
    await page.waitForTimeout(80);
    assert(beforeHighlight !== await data(), "highlight blend did not change the pixels");
    await page.click("#dash-seg button[data-dash=\"dashed\"]");
    assert(await page.$eval("#dash-seg button[data-dash=\"dashed\"]", (n) => n.getAttribute("aria-pressed")) === "true", "highlight dash did not apply");

    // Effects expose strength through opacity as well as size.
    await page.click("#clear");
    await pickTool(page, "blur");
    await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 140, { steps: 5 }); await page.mouse.up();
    assert(await page.$eval('.tool[data-tool="select"]', (n) => n.getAttribute("aria-pressed")) === "true", "blur did not finish as one-shot");
    assert(!(await page.$eval("#ctrl-opacity", (n) => (n as HTMLElement).hidden)), "effect opacity hidden");
    const beforeBlurOpacity = await data();
    await page.$eval("#opacity", (n) => { const input = n as HTMLInputElement; input.value = "35"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(80);
    assert(beforeBlurOpacity !== await data(), "effect opacity did not change the pixels");

    // Layer reordering: keyboard and buttons use the visual order and are undoable.
    await page.click("#clear");
    for (const [x, y] of [[40, 40], [180, 40]] as Array<[number, number]>) {
      await pickTool(page, "rect");
      await page.mouse.move(box.x + x, box.y + y); await page.mouse.down();
      await page.mouse.move(box.x + x + 50, box.y + y + 40, { steps: 4 }); await page.mouse.up();
    }
    assert((await page.$$eval("#layer-list .layer-row", (n) => n.length)) === 2, "expected two layers");
    assert((await page.$$eval("#layer-list .layer-grip", (n) => n.length)) === 2, "layer drag grips missing");
    const topBefore = await page.$eval("#layer-list .layer-row", (n) => (n as HTMLElement).dataset.id);
    await page.locator("#layer-list .layer-row").first().click();
    await page.keyboard.press("Alt+ArrowDown");
    await page.waitForTimeout(80);
    const topAfter = await page.$eval("#layer-list .layer-row", (n) => (n as HTMLElement).dataset.id);
    assert(topBefore !== topAfter, "Alt+ArrowDown did not reorder the layer");
    assert((await page.$eval("#status-text", (n) => n.textContent))?.includes("moved"), "reorder status missing");
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(80);
    assert(topBefore === await page.$eval("#layer-list .layer-row", (n) => (n as HTMLElement).dataset.id), "layer reorder was not undoable");
    assert((await page.$$eval("#layer-list .layer-row", (n) => n.map((row) => (row as HTMLElement).dataset.kind))).every(Boolean), "layer rows missing a kind");

    // Clicking a tool leaves keyboard shortcuts usable.
    await pickTool(page, "rect");
    await page.keyboard.press("3");
    assert(await page.$eval('.tool[data-tool="line"]', (n) => n.getAttribute("aria-pressed")) === "true", "tool shortcut dead after button click");

    // A click without movement must not create an undo step.
    await page.click("#clear");
    await pickTool(page, "rect");
    await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 120, { steps: 5 }); await page.mouse.up();
    const shapeBefore = await data();
    await pickTool(page, "select");
    await page.mouse.click(box.x + 100, box.y + 80);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(80);
    assert(shapeBefore !== await data(), "plain selection click created an undo step");

    // Zoom controls resize the displayed canvas and Fit restores it.
    const fitWidth = (await page.locator("#canvas").boundingBox())!.width;
    await page.click("#zoom-in");
    assert((await page.locator("#canvas").boundingBox())!.width > fitWidth, "zoom in did not grow the canvas");
    await page.click("#zoom-fit");
    assert(Math.abs((await page.locator("#canvas").boundingBox())!.width - fitWidth) < 2, "zoom fit did not restore the canvas");

    // Wheel over the image zooms at the pointer; middle-button drag pans the stage.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const zoomBefore = await page.$eval("#zoom-level", (n) => n.textContent);
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(120);
    assert(await page.$eval("#zoom-level", (n) => n.textContent) !== zoomBefore, "wheel did not zoom the image");
    // Zoom far enough that the stage really overflows, then park it away from the edges.
    for (let i = 0; i < 6; i += 1) await page.click("#zoom-in");
    await page.$eval("#stage", (n) => { const el = n as HTMLElement; el.scrollLeft = 80; el.scrollTop = 60; });
    const scrolled = await page.$eval("#stage", (n) => (n as HTMLElement).scrollLeft + (n as HTMLElement).scrollTop);
    const center = await page.locator("#canvas").boundingBox();
    assert(center !== null, "zoomed canvas disappeared");
    await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(center.x + center.width / 2 + 40, center.y + center.height / 2 + 30, { steps: 4 });
    await page.mouse.up({ button: "middle" });
    await page.waitForTimeout(80);
    const panned = await page.$eval("#stage", (n) => (n as HTMLElement).scrollLeft + (n as HTMLElement).scrollTop);
    assert(panned !== scrolled, `middle drag did not pan the stage (${scrolled} -> ${panned})`);
    await page.click("#zoom-fit");
    await page.$eval("#stage", (n) => { const el = n as HTMLElement; el.scrollLeft = 0; el.scrollTop = 0; });

    // Dim is composited at its layer: a text layer above it stays bright, one below is dimmed.
    const maxLuminance = (x: number, y: number, w: number, h: number): Promise<number> => page.evaluate(({ x, y, w, h }) => {
      const c = document.querySelector("canvas") as HTMLCanvasElement;
      const data = c.getContext("2d")!.getImageData(x, y, w, h).data;
      let max = 0;
      for (let i = 0; i < data.length; i += 4) max = Math.max(max, (data[i]! + data[i + 1]! + data[i + 2]!) / 3);
      return max;
    }, { x, y, w, h });
    const drawDimRect = async (): Promise<void> => {
      await pickTool(page, "rect");
      await page.click('#look-seg [data-look="normal"]');
      await page.$eval("#dim", (n) => { const input = n as HTMLInputElement; input.value = "100"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
      await page.mouse.move(box.x + 250, box.y + 40); await page.mouse.down();
      await page.mouse.move(box.x + 380, box.y + 150, { steps: 4 }); await page.mouse.up();
      await page.waitForTimeout(80);
    };
    const addText = async (): Promise<void> => {
      await pickTool(page, "text");
      await page.$eval("#font-size", (n) => { const input = n as HTMLInputElement; input.value = "64"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
      await page.mouse.click(box.x + 20, box.y + 240);
      await page.waitForSelector(".text-entry");
      await page.fill(".text-entry", "DIM");
      await page.press(".text-entry", "Control+Enter");
      await page.waitForTimeout(80);
    };
    const clearCanvas = async (): Promise<void> => {
      if (!(await page.$eval("#clear", (n) => (n as HTMLButtonElement).disabled))) await page.click("#clear");
    };
    await clearCanvas();
    await drawDimRect();
    await addText();
    assert((await maxLuminance(0, 225, 190, 75)) > 200, "text above a dim layer was dimmed");
    await clearCanvas();
    await addText();
    const afterTextLayers = await page.$$eval("#layer-list .layer-row", (n) => n.length);
    await drawDimRect();
    const afterRectLayers = await page.$$eval("#layer-list .layer-row", (n) => n.length);
    assert(afterTextLayers > 0, "addText created no layer");
    assert(afterRectLayers > afterTextLayers, `drawDimRect created no layer (${afterTextLayers} -> ${afterRectLayers})`);
    assert((await maxLuminance(0, 225, 190, 75)) < 90, "text below a dim layer stayed bright");

    // The veil colour is editable, independently of the frame colour.
    await clearCanvas();
    await drawDimRect();
    const cornerBefore = await page.evaluate(() => {
      const c = document.querySelector("canvas") as HTMLCanvasElement;
      return [...c.getContext("2d")!.getImageData(4, 4, 1, 1).data];
    });
    await page.fill("#dim-hex", "#c2402b"); await page.press("#dim-hex", "Enter");
    await page.waitForTimeout(100);
    const cornerAfter = await page.evaluate(() => {
      const c = document.querySelector("canvas") as HTMLCanvasElement;
      return [...c.getContext("2d")!.getImageData(4, 4, 1, 1).data];
    });
    assert((cornerAfter[0] ?? 0) > (cornerBefore[0] ?? 0) + 20, `dim colour did not tint the veil: ${cornerBefore.join(",")} -> ${cornerAfter.join(",")}`);
    assert((cornerAfter[0] ?? 0) > (cornerAfter[2] ?? 0) + 20, "dim colour is not red");
    await page.fill("#dim-hex", "#14100c"); await page.press("#dim-hex", "Enter");

    // A blur above a dim samples the dimmed scene, not the bare capture.
    await clearCanvas();
    await drawDimRect();
    await page.click("#tab-effects");
    await pickTool(page, "blur");
    await page.mouse.move(box.x + 20, box.y + 220); await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 290, { steps: 4 }); await page.mouse.up();
    await page.waitForTimeout(150);
    assert((await maxLuminance(30, 240, 120, 40)) < 90, "blur ignored the dim painted below it");
    await page.click("#tab-tools");

    // The font menu previews families and applies an installed/system family by name.
    await clearCanvas();
    await pickTool(page, "text");
    await page.mouse.click(box.x + 60, box.y + 200);
    await page.waitForSelector(".text-entry");
    await page.fill(".text-entry", "Aa");
    await page.press(".text-entry", "Control+Enter");
    await page.waitForTimeout(80);
    await page.click("#font-btn");
    await page.waitForSelector("#font-panel.is-open");
    await page.fill("#font-search", "Georgia");
    await page.waitForTimeout(80);
    const georgia = page.locator('#font-options [data-font="Georgia"]');
    assert(await georgia.count() === 1, "Georgia missing from the font menu");
    assert((await georgia.locator(".font-preview").evaluate((n) => getComputedStyle(n).fontFamily)).includes("Georgia"), "font row does not preview its family");
    await georgia.hover();
    await page.waitForTimeout(40);
    assert(await georgia.evaluate((n) => n.classList.contains("is-active")), "font hover did not use the shared active rail");
    assert((await page.$eval("#font-sample", (n) => getComputedStyle(n).fontFamily)).includes("Georgia"), "hover did not preview the sample line");
    await page.fill("#font-search", "");
    await page.waitForFunction(() => document.querySelectorAll("#font-options .dd-option").length > 50);
    const pinned = await page.evaluate(() => {
      const panel = document.getElementById("font-panel")!;
      const list = document.getElementById("font-options")!;
      list.scrollTop = 600;
      const sample = document.getElementById("font-sample")!.getBoundingClientRect();
      const search = document.getElementById("font-search")!.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      return list.scrollTop > 0 && sample.top >= box.top - 1 && sample.bottom <= box.bottom && search.top >= box.top - 1;
    });
    assert(pinned, "font sample or search scrolled out of the open menu");
    // Hovering families of different widths previews each on the canvas; leaving the list must put
    // the committed face back without the wider previews still painted around it.
    await page.hover("#font-btn");
    await page.waitForTimeout(200);
    const beforeFontTrail = await pixels();
    for (const family of ["Arial", "Impact", "Consolas"]) {
      const familyRow = page.locator(`#font-options [data-font="${family}"]`);
      await familyRow.hover();
      await page.waitForTimeout(90);
    }
    await page.hover("#font-btn");
    await page.waitForTimeout(250);
    assert(differs(beforeFontTrail, await pixels()) < 8, "hovering font families left the earlier preview behind");
    await georgia.click();
    await page.waitForTimeout(100);
    assert(await page.$eval("#font-value", (n) => n.textContent) === "Georgia", "font choice did not apply");
    // Applying the hovered family must show exactly that family, with none of the hover previews
    // still painted around it.
    const appliedFont = await pixels();
    const fontEye = page.locator("#layer-list .layer-row .layer-eye").first();
    await fontEye.click(); await page.waitForTimeout(80);
    await fontEye.click(); await page.waitForTimeout(150);
    assert(differs(appliedFont, await pixels()) < 8, "applying a previewed family left the hover preview behind");

    // Blend and Font answer the same keys as Preview: the trigger keeps focus, the highlight is
    // named for a screen reader, Enter applies and Escape closes without applying.
    await page.focus("#blend-btn");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(250);
    assert(await page.$eval("#blend-list", (n) => n.classList.contains("is-open")), "ArrowDown did not open the blend menu");
    assert((await page.$eval("#blend-btn", (n) => n.getAttribute("aria-activedescendant"))) !== null, "the blend menu named no active option");
    await page.keyboard.press("End");
    const blendLast = await page.$$eval("#blend-list .dd-option", (rows) => rows[rows.length - 1]!.id);
    assert(
      await page.$eval("#blend-btn", (n) => n.getAttribute("aria-activedescendant")) === blendLast,
      `End did not reach the last blend mode: ${await page.$eval("#blend-btn", (n) => n.getAttribute("aria-activedescendant"))}`,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    assert(!(await page.$eval("#blend-list", (n) => n.classList.contains("is-open"))), "Escape did not close the blend menu");
    assert(await page.$eval("#blend-value", (n) => n.textContent) === "Normal", "Escape applied the blend highlight");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(250);
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    const blendTarget = await page.$eval("#blend-btn", (n) => {
      const id = n.getAttribute("aria-activedescendant") ?? "";
      return { id, label: document.getElementById(id)?.textContent ?? "" };
    });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
    assert(
      await page.$eval("#blend-value", (n) => n.textContent) === blendTarget.label,
      `Enter applied a different mode than the highlight (${blendTarget.id} / ${blendTarget.label})`,
    );
    // Back to Normal, so the rest of the suite runs with the default blend.
    await page.focus("#blend-btn");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(200);
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    assert(await page.$eval("#blend-value", (n) => n.textContent) === "Normal", "the blend mode was not reset to Normal");

    await page.focus("#font-btn");
    await page.keyboard.press("ArrowDown");
    await page.waitForSelector("#font-panel.is-open");
    assert(await page.evaluate(() => document.activeElement?.id) === "font-search", "opening the font menu did not focus its search field");
    await page.keyboard.press("ArrowDown");
    const fontTarget = await page.$eval("#font-btn", (n) => {
      const id = n.getAttribute("aria-activedescendant") ?? "";
      return { id, label: document.querySelector(`#${id} .font-name`)?.textContent ?? "" };
    });
    assert(fontTarget.id.startsWith("font-option-"), `the font menu named no active row (${fontTarget.id})`);
    assert(fontTarget.label !== "", "the highlighted font row has no name");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
    assert(
      await page.$eval("#font-value", (n) => n.textContent) === fontTarget.label,
      `Enter applied "${await page.$eval("#font-value", (n) => n.textContent)}" instead of "${fontTarget.label}"`,
    );
    assert(!(await page.$eval("#font-panel", (n) => n.classList.contains("is-open"))), "Enter did not close the font menu");

    // Save: the enabled button runs the download path and reports completion.
    await page.check("#keep-open");
    await page.evaluate(() => {
      const downloads = chrome.downloads as unknown as { download: () => Promise<number>; search: () => Promise<unknown[]> };
      downloads.download = async () => 1;
      downloads.search = async () => [{ id: 1, state: "complete" }];
    });
    await page.click("#save");
    await page.waitForFunction(() => document.getElementById("status-text")?.textContent === "Saved to Downloads", { timeout: 5000 });
    assert(!(await page.$eval("#save", (n) => (n as HTMLButtonElement).disabled)), "Save stayed disabled after download");

    // Preview resolution: the editor paints smaller, and Save still writes the full capture.
    const canvasSize = (): Promise<number> => page.evaluate(() => (document.querySelector("canvas") as HTMLCanvasElement).width);
    // The saved blob is read as it is created: the page revokes its URL as soon as the download
    // reports complete, so fetching that URL afterwards races the revoke.
    const exported = (): Promise<{ w: number; h: number }> => page.evaluate(async () => {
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
      for (let i = 0; i < 100 && !saved; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      (URL as unknown as { createObjectURL: (object: Blob) => string }).createObjectURL = original;
      if (!saved) throw new Error("Save created no image");
      const bitmap = await createImageBitmap(saved);
      return { w: bitmap.width, h: bitmap.height };
    });

    await pickPreview(page, "quarter");
    assert(await canvasSize() === 100, `a quarter preview kept a ${await canvasSize()} px canvas`);
    assert(((await page.$eval("#dims", (n) => n.textContent)) ?? "").includes("Preview 25%"), "the footer did not show the preview reduction");
    await pickTool(page, "pen");
    const beforePreviewDraw = await data();
    await draw();
    assert(beforePreviewDraw !== await data(), "drawing at a reduced preview changed nothing");
    const savedAtQuarter = await exported();
    assert(savedAtQuarter.w === 400 && savedAtQuarter.h === 300, `Save wrote ${savedAtQuarter.w} × ${savedAtQuarter.h} instead of the full 400 × 300`);

    // A custom percentage is its own divisor, and Full returns to 1:1.
    await pickPreview(page, "custom");
    await page.fill("#preview-percent", "50");
    await page.dispatchEvent("#preview-percent", "change");
    await page.waitForTimeout(200);
    assert(await canvasSize() === 200, `a 50% preview kept a ${await canvasSize()} px canvas`);
    await pickPreview(page, "full");
    assert(await canvasSize() === 400, "Full did not return to the capture size");

    // The Preview menu answers the keys the select did: arrows step a closed control, the open list
    // moves its highlight, Home/End reach the ends, Enter applies and Escape closes without applying.
    await page.focus("#preview-btn");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(250);
    assert(await canvasSize() === 200, `ArrowDown did not step the preview: ${await canvasSize()}`);
    assert((await page.$eval("#preview-value", (n) => n.textContent)) === "1/2", "the button did not show the stepped choice");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    assert(await page.$eval("#preview-list", (n) => n.classList.contains("is-open")), "Enter did not open the menu");
    await page.keyboard.press("End");
    assert(
      await page.$eval("#preview-btn", (n) => n.getAttribute("aria-activedescendant")) === "preview-option-custom",
      "End did not reach the last option",
    );
    assert(await canvasSize() === 200, "moving the highlight applied a choice before Enter");
    await page.keyboard.press("Home");
    assert(
      await page.$eval("#preview-btn", (n) => n.getAttribute("aria-activedescendant")) === "preview-option-full",
      "Home did not return to the first option",
    );
    await page.keyboard.press("ArrowDown");
    assert(
      await page.$eval("#preview-btn", (n) => n.getAttribute("aria-activedescendant")) === "preview-option-half",
      "ArrowDown did not move the highlight",
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    assert(!(await page.$eval("#preview-list", (n) => n.classList.contains("is-open"))), "Escape did not close the menu");
    assert(await canvasSize() === 200, "Escape applied the highlighted choice");
    assert(await page.evaluate(() => document.activeElement?.id) === "preview-btn", "Escape moved focus off the button");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    assert(!(await page.$eval("#preview-list", (n) => n.classList.contains("is-open"))), "Enter did not apply and close");
    assert(
      await page.evaluate(() => document.activeElement?.id) === "preview-percent",
      "choosing Custom did not move focus to the percentage field",
    );
    assert(!(await page.$eval("#preview-percent", (n) => (n as HTMLInputElement).hidden)), "the percentage field stayed hidden for Custom");
    await pickPreview(page, "full");
    assert(await canvasSize() === 400, "Full did not return to the capture size after the keyboard checks");

    // Blur, pixelate and eraser sample the pixels under the mark, so a reduced preview is where
    // their coordinates can slip. They get their own capture: a red block inside each effect rect
    // makes a sample taken from the wrong place obvious, and stripes elsewhere show any smear.
    const stripePage = await run.context.newPage();
    await stripePage.goto("about:blank");
    const stripeBase: string = await stripePage.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 400; c.height = 300;
      const x = c.getContext("2d")!;
      x.fillStyle = "#ffffff"; x.fillRect(0, 0, 400, 300);
      x.fillStyle = "#000000";
      for (let i = 0; i < 400; i += 16) x.fillRect(i, 0, 8, 300);
      x.fillStyle = "#c2402b";
      x.fillRect(30, 30, 60, 60);
      x.fillRect(170, 30, 60, 60);
      return (c.toDataURL("image/png").split(",")[1] ?? "");
    });
    await stripePage.close();
    await seed(await run.context.newPage(), run.extensionId, "annotate", stripeBase);
    const effects = await run.context.newPage();
    effects.on("pageerror", (e) => errors.push(String(e)));
    await effects.setViewportSize({ width: 1280, height: 800 });
    await effects.goto(`chrome-extension://${run.extensionId}/annotate.html`);
    await effects.waitForFunction(() => (document.getElementById("dims")?.textContent ?? "").includes("400"));
    await effects.check("#keep-open");
    await pickPreview(effects, "quarter");
    assert(
      await effects.evaluate(() => (document.querySelector("canvas") as HTMLCanvasElement).width) === 100,
      "the effect checks did not start at a quarter preview",
    );

    /** Drags a mark with a real pointer, from one capture point to another. */
    const mark = async (tool: string, x1: number, y1: number, x2: number, y2: number): Promise<void> => {
      await pickTool(effects, tool);
      const rect = (await effects.locator("#canvas").boundingBox())!;
      const at = (x: number, y: number) => ({ x: rect.x + (x / 400) * rect.width, y: rect.y + (y / 300) * rect.height });
      const from = at(x1, y1);
      const to = at(x2, y2);
      await effects.mouse.move(from.x, from.y);
      await effects.mouse.down();
      await effects.mouse.move(to.x, to.y, { steps: 8 });
      await effects.mouse.up();
      await effects.waitForTimeout(180);
    };
    const previewPixels = (): Promise<number[]> => effects.evaluate(() => {
      const c = document.querySelector("canvas") as HTMLCanvasElement;
      return Array.from(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data);
    });
    /** The box, in capture coordinates, where two preview frames differ. */
    const changedBox = async (before: number[], after: number[]): Promise<{ x: number; y: number; w: number; h: number } | null> => {
      const width = await effects.evaluate(() => (document.querySelector("canvas") as HTMLCanvasElement).width);
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -1;
      let y1 = -1;
      for (let i = 0; i < before.length; i += 4) {
        const delta = Math.abs(before[i]! - after[i]!) + Math.abs(before[i + 1]! - after[i + 1]!)
          + Math.abs(before[i + 2]! - after[i + 2]!) + Math.abs(before[i + 3]! - after[i + 3]!);
        if (delta <= 12) continue;
        const index = i / 4;
        const px = index % width;
        const py = Math.floor(index / width);
        x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
      }
      if (x1 < 0) return null;
      const scale = width / 400;
      return { x: x0 / scale, y: y0 / scale, w: (x1 - x0 + 1) / scale, h: (y1 - y0 + 1) / scale };
    };
    const inside = (b: { x: number; y: number; w: number; h: number } | null, x: number, y: number, w: number, h: number, slack = 3): boolean =>
      b !== null && b.x >= x - slack && b.y >= y - slack && b.x + b.w <= x + w + slack && b.y + b.h <= y + h + slack;

    // At a quarter preview each mark must change its own rect and nothing else.
    const beforeBlur = await previewPixels();
    await mark("blur", 20, 20, 100, 100);
    const blurBox = await changedBox(beforeBlur, await previewPixels());
    assert(inside(blurBox, 20, 20, 80, 80), `the blur changed pixels outside its rect at 1/4: ${JSON.stringify(blurBox)}`);

    const beforePixel = await previewPixels();
    await mark("pixelate", 160, 20, 240, 100);
    const pixelBox = await changedBox(beforePixel, await previewPixels());
    assert(inside(pixelBox, 160, 20, 80, 80), `the pixelate changed pixels outside its rect at 1/4: ${JSON.stringify(pixelBox)}`);

    const beforeErase = await previewPixels();
    await mark("eraser", 260, 200, 340, 200);
    const eraseBox = await changedBox(beforeErase, await previewPixels());
    assert(eraseBox === null, `the eraser smeared the scene it restores at 1/4: ${JSON.stringify(eraseBox)}`);

    // Save writes the full capture, and each effect carries its own pixels into it.
    const effectSizes = await effects.evaluate(async () => {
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
      for (let i = 0; i < 100 && !saved; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      (URL as unknown as { createObjectURL: (object: Blob) => string }).createObjectURL = original;
      if (!saved) throw new Error("Save created no image");
      const bitmap = await createImageBitmap(saved);
      const copy = document.createElement("canvas");
      copy.width = bitmap.width;
      copy.height = bitmap.height;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      /** Mean red minus blue over a box: positive only where the red block was sampled. */
      const warmth = (x: number, y: number, w: number, h: number) => {
        const data = ctx.getImageData(x, y, w, h).data;
        let red = 0;
        let blue = 0;
        for (let i = 0; i < data.length; i += 4) { red += data[i]!; blue += data[i + 2]!; }
        const n = data.length / 4;
        return Math.round((red - blue) / n);
      };
      return {
        w: bitmap.width,
        h: bitmap.height,
        blurred: warmth(24, 24, 72, 72),
        pixelated: warmth(164, 24, 72, 72),
        plain: warmth(300, 24, 72, 72),
        blocks: [at(200, 60)[0], at(205, 60)[0]],
        stripes: [at(256, 60)[0], at(264, 60)[0]],
        erased: [at(256, 200)[0], at(264, 200)[0]],
      };
    });
    assert(effectSizes.w === 400 && effectSizes.h === 300, `Save at 1/4 with effects wrote ${effectSizes.w} × ${effectSizes.h}`);
    assert(effectSizes.blurred > 40, `the saved blur sampled the wrong pixels: warmth ${effectSizes.blurred}`);
    assert(effectSizes.pixelated > 40, `the saved pixelate sampled the wrong pixels: warmth ${effectSizes.pixelated}`);
    assert(Math.abs(effectSizes.plain) < 30, `the saved plain area changed: warmth ${effectSizes.plain}`);
    assert(effectSizes.blocks[0] === effectSizes.blocks[1], "the saved pixelate did not make a block");
    assert(effectSizes.stripes[0] !== effectSizes.stripes[1], "the saved image lost detail outside the effects");
    assert(effectSizes.erased[0]! < 60 && effectSizes.erased[1]! > 190, `the saved eraser shifted the scene: ${effectSizes.erased.join("/")}`);
    await effects.close();

    // A hairline can be picked up a few screen pixels away, at the fitted zoom.
    await clearCanvas();
    await pickTool(page, "line");
    await page.$eval("#width-range", (n) => { const input = n as HTMLInputElement; input.value = "1"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.mouse.move(box.x + 50, box.y + 60); await page.mouse.down();
    await page.mouse.move(box.x + 250, box.y + 60, { steps: 4 }); await page.mouse.up();
    await page.waitForTimeout(80);
    await pickTool(page, "select");
    await page.mouse.click(box.x + 150, box.y + 65);
    await page.waitForTimeout(60);
    assert(!(await page.$eval("#sel-overlay", (n) => (n as HTMLElement).hidden)), "a thin line could not be picked up a few pixels away");

    // An unselected stroke's box is not a target: a click on empty canvas inside the big box of a
    // diagonal line deselects instead of grabbing the line.
    await clearCanvas();
    await pickTool(page, "line");
    await page.mouse.move(box.x + 50, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + 230, box.y + 140, { steps: 4 }); await page.mouse.up();
    await page.waitForTimeout(80);
    await pickTool(page, "select");
    await page.mouse.click(box.x + 360, box.y + 260);
    await page.mouse.click(box.x + 230, box.y + 55);
    await page.waitForTimeout(60);
    assert((await page.$eval("#sel-overlay", (n) => (n as HTMLElement).hidden)), "an unselected line's box swallowed an empty-canvas click");

    // Once it is selected by its ink (within 8 screen px), its whole box grabs and moves it.
    await page.mouse.click(box.x + 140, box.y + 90);
    await page.waitForTimeout(60);
    assert(!(await page.$eval("#sel-overlay", (n) => (n as HTMLElement).hidden)), "a line could not be selected by its ink");
    const beforeBoxGrab = await pixels();
    await page.mouse.move(box.x + 230, box.y + 55);
    await page.mouse.down();
    await page.mouse.move(box.x + 190, box.y + 35, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(80);
    assert((await page.$eval("#status-text", (n) => n.textContent)) === "Mark moved", "a selected line could not be grabbed inside its box");
    assert(differs(beforeBoxGrab, await pixels()) > 8, "grabbing a selected line by its box did not move it");

    // Erasing on nothing is not a mark: no layer and no "added" status.
    await clearCanvas();
    await pickTool(page, "eraser");
    const layerCount = (): Promise<number> => page.$$eval("#layer-list .layer-row", (n) => n.length);
    for (let i = 0; i < 3; i += 1) { await page.mouse.click(box.x + 330, box.y + 240); await page.waitForTimeout(30); }
    assert(await layerCount() === 0, `erasing nothing added ${await layerCount()} layers`);
    assert(!((await page.$eval("#status-text", (n) => n.textContent)) ?? "").includes("added"), "erasing nothing reported a new mark");

    // Strokes merge into one layer while the toggle is on; off gives each stroke its own layer.
    await pickTool(page, "pen");
    for (const x of [30, 60]) {
      await page.mouse.move(box.x + x, box.y + 100); await page.mouse.down();
      await page.mouse.move(box.x + x + 20, box.y + 120, { steps: 3 }); await page.mouse.up();
      await page.waitForTimeout(40);
    }
    assert(await layerCount() === 1, `merge on made ${await layerCount()} layers`);

    // A merged layer holds separate strokes: the second is not joined to the end of the first by a
    // line, so the white band between them stays clean.
    await clearCanvas();
    const bandY = box.y + box.height * 0.85;
    for (const from of [0.1, 0.5]) {
      await page.mouse.move(box.x + box.width * from, bandY); await page.mouse.down();
      await page.mouse.move(box.x + box.width * (from + 0.1), bandY, { steps: 5 }); await page.mouse.up();
      await page.waitForTimeout(60);
    }
    assert(await layerCount() === 1, `two merged strokes made ${await layerCount()} layers`);
    const gapInk = await page.evaluate(() => {
      const canvas = document.querySelector("canvas") as HTMLCanvasElement;
      const g = canvas.getContext("2d")!;
      const x = Math.round(canvas.width * 0.22), y = Math.round(canvas.height * 0.80);
      const d = g.getImageData(x, y, Math.round(canvas.width * 0.26), Math.round(canvas.height * 0.10)).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 200 || d[i + 1]! < 200 || d[i + 2]! < 200) ink += 1;
      return ink;
    });
    assert(gapInk === 0, `the merged strokes were joined: ${gapInk} ink pixels in the gap`);
    await page.uncheck("#merge-strokes");
    for (const x of [120, 160]) {
      await page.mouse.move(box.x + x, box.y + 160); await page.mouse.down();
      await page.mouse.move(box.x + x + 20, box.y + 180, { steps: 3 }); await page.mouse.up();
      await page.waitForTimeout(40);
    }
    assert(await layerCount() === 3, `merge off made ${await layerCount()} layers`);
    await page.check("#merge-strokes");

    // Guides snap a shape corner to the canvas centre and can be turned off with the rulers.
    await clearCanvas();
    await pickTool(page, "rect");
    await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 4, box.y + 120, { steps: 5 });
    assert(!(await page.$eval("#snap-guides", (n) => (n as HTMLElement).hidden)), "no guide appeared near the centre");
    await page.mouse.up();
    assert(await page.$eval("#ruler-h", (n) => (n as HTMLElement).getBoundingClientRect().height > 8), "the ruler is missing");
    // Both rulers sit in the margin outside the capture, never over its pixels.
    const imageRect = (await page.locator("#canvas").boundingBox())!;
    const rulerRect = (await page.locator("#ruler-h").boundingBox())!;
    assert(rulerRect.y + rulerRect.height <= imageRect.y + 1, "the ruler covers the capture");
    const rulerVRect = (await page.locator("#ruler-v").boundingBox())!;
    assert(rulerVRect.x + rulerVRect.width <= imageRect.x + 1, "the vertical ruler covers the capture");
    await page.uncheck("#guides-on");
    assert(await page.$eval("#ruler-h", (n) => getComputedStyle(n).display === "none"), "turning guides off left the rulers");
    await pickTool(page, "rect");
    await page.mouse.move(box.x + 40, box.y + 220); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 4, box.y + 300, { steps: 5 });
    assert(await page.$eval("#snap-guides", (n) => (n as HTMLElement).hidden), "snapping stayed on with guides off");
    await page.mouse.up();
    await page.check("#guides-on");

    // Text alignment changes the canvas and reports its pressed state.
    await clearCanvas();
    await addText();
    await pickTool(page, "select");
    await page.locator("#layer-list .layer-row").first().click();
    const beforeAlign = await pixels();
    await page.click('#align-seg [data-align="center"]');
    await page.waitForTimeout(100);
    assert(differs(beforeAlign, await pixels()) > 8, "alignment did not change the canvas");
    assert(await page.$eval('#align-seg [data-align="center"]', (n) => n.getAttribute("aria-pressed") === "true"), "alignment did not show its state");

    // The inline editor starts on the text block: a centred mark is edited centred on the point
    // it was placed at, instead of from that point rightwards as the old editor did.
    await clearCanvas();
    await pickTool(page, "text");
    await page.$eval("#font-size", (n) => { const input = n as HTMLInputElement; input.value = "40"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.mouse.click(box.x + 200, box.y + 200);
    await page.waitForSelector(".text-entry");
    await page.fill(".text-entry", "BLOCK");
    await page.press(".text-entry", "Control+Enter");
    await page.waitForTimeout(80);
    await pickTool(page, "select");
    await page.locator("#layer-list .layer-row").first().click();
    await page.click('#align-seg [data-align="center"]');
    await page.waitForTimeout(100);
    await page.mouse.dblclick(box.x + 200, box.y + 205);
    await page.waitForSelector(".text-entry");
    const entry = await page.evaluate(() => {
      const input = document.querySelector(".text-entry") as HTMLTextAreaElement;
      const box = input.getBoundingClientRect();
      return { align: getComputedStyle(input).textAlign, mid: box.x + box.width / 2 };
    });
    assert(entry.align === "center", `the inline editor lost the centre alignment: ${entry.align}`);
    assert(Math.abs(entry.mid - (box.x + 200)) <= 4, `the inline editor does not start on the block: ${JSON.stringify(entry)}`);
    await page.press(".text-entry", "Escape");
    await page.waitForTimeout(60);

    // The Guides switch stays reachable on a narrow window, where the roomier footer toggles hide.
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 760, height: 900 });
    await page.waitForTimeout(150);
    assert(await page.$eval("#guides-on", (n) => {
      const label = n.closest("label") as HTMLElement;
      return getComputedStyle(label).display !== "none" && label.getBoundingClientRect().width > 0;
    }), "the Guides toggle is unreachable on a narrow window");
    await page.setViewportSize(viewport);
    await page.waitForTimeout(150);

    assert(await pendingCount(page, "annotate") === 0, "pending image record not consumed");
    assert(errors.length === 0, `page errors: ${errors.join("; ")}`);

    // A 3000 px capture still loads, fits and saves (IndexedDB has no 10 MB session ceiling).
    const big = await run.context.newPage();
    const bigBase64: string = await big.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 3000; c.height = 2000;
      const x = c.getContext("2d")!;
      x.fillStyle = "#f7f2e6"; x.fillRect(0, 0, 3000, 2000);
      x.fillStyle = "#23406b"; x.fillRect(500, 500, 1200, 700);
      return c.toDataURL("image/png").split(",")[1] ?? "";
    });
    await seed(big, run.extensionId, "annotate", bigBase64);
    await big.close();
    const large = await run.context.newPage();
    const largeErrors: string[] = [];
    large.on("pageerror", (e) => largeErrors.push(String(e)));
    await large.goto(`chrome-extension://${run.extensionId}/annotate.html`);
    await large.waitForFunction(() => (document.getElementById("dims")?.textContent ?? "").includes("3000"), { timeout: 10000 });
    assert(await large.$eval("#save", (n) => !(n as HTMLButtonElement).disabled), "large capture did not enable Save");
    assert((await large.locator("#canvas").boundingBox())!.width <= 1800, "large capture was not fitted");
    assert(largeErrors.length === 0, `large capture page errors: ${largeErrors.join("; ")}`);
    await large.close();
    console.log("PASS annotate: tools, one-shot, panel gating, shadow, highlights, hairlines, merge, guides, align, layers, zoom, undo, save, handoff");
  } finally {
    await run.cleanup();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
