/**
 * REAL-BROWSER TEST of the dropdowns. It clicks each dropdown with a real mouse press, scrolls a
 * list with a real mouse wheel, and checks that the list stays open. It also checks that a list
 * opens every time, including when its chosen item is near the bottom. The last case uses keys
 * only: a real ArrowDown opens a focused trigger, the arrows move the highlight, Enter chooses the
 * highlighted row and Escape closes without a change.
 *
 *   CHROME_PATH="/path/to/chromium" bun development/tests/e2e/dropdown.e2e.ts
 *   CHROME_PATH=... SPECTRA_DIST=/some/built/folder bun development/tests/e2e/dropdown.e2e.ts   (defaults to dist/)
 */
import { join } from "node:path";
import { DEFAULT_PREFS } from "../../../src/settings/settings-store";
import { clearProfile, createChecks, openBrowserPage, popupStub, serveFolder, tempProfile } from "./devtools";

const binary = process.env.CHROME_PATH;
if (!binary) {
  console.log("SKIPPED: set CHROME_PATH to a Chromium-based browser binary to run the dropdown test.");
  process.exit(0);
}

const DIST = process.env.SPECTRA_DIST ?? join(import.meta.dir, "../../../dist");
const server = serveFolder(DIST);
const stub = popupStub(DEFAULT_PREFS);

const port = 9800 + Math.floor(Math.random() * 100);
const profile = tempProfile("dropdown");
const { browser, transport, send } = await openBrowserPage(binary, port, profile);

await send("Page.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: stub });
await send("Emulation.setDeviceMetricsOverride", { width: 380, height: 600, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/popup.html` });
await Bun.sleep(1200);

/** Runs a script in the popup and returns its JSON value. */
async function evalJson<T>(body: string): Promise<T> {
  const r = await send<{ result: { value: string } }>("Runtime.evaluate", {
    expression: `JSON.stringify((() => { ${body} })())`,
    returnByValue: true,
  });
  return JSON.parse(r.result.value) as T;
}

/** A real mouse press and release at the centre of an element. */
async function clickElement(selector: string, index = 0): Promise<void> {
  const point = await evalJson<{ x: number; y: number } | null>(`
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
  if (!point) throw new Error(`No element ${selector} at index ${index}`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
}

/** A real key press: the browser sees a keydown and keyup, as from the user's own keyboard. */
async function pressKey(key: string, keyCode: number): Promise<void> {
  const event = { key, code: key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

const isOpen = (): Promise<boolean> => evalJson<boolean>(`return !!document.querySelector('.dd-panel.is-open');`);
const pause = (ms = 450): Promise<void> => Bun.sleep(ms);

const { checks, check } = createChecks();

// 1. A dropdown opens on a real click.
await clickElement(".dd-button", 0);
await pause();
check("preset list opens on a click", await isOpen());

// 2. Scrolling inside the open list does not close it.
const listPoint = await evalJson<{ x: number; y: number }>(`const r = document.querySelector('.dd-panel').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: listPoint.x, y: listPoint.y, deltaX: 0, deltaY: 90 });
await pause(400);
const scrolled = await evalJson<number>(`return document.querySelector('.dd-panel') ? document.querySelector('.dd-panel').scrollTop : -1;`);
check("preset list really scrolls with the mouse wheel", scrolled > 0, `scrollTop ${scrolled}`);
check("the list stays open after scrolling", await isOpen());

// 3. Closing it with Escape.
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await pause(350);
check("Escape closes the list", !(await isOpen()));

// 4. A list opens even when its chosen item is at the bottom (the case that used to close at once).
await evalJson<null>(`const s = document.getElementById('ratio'); s.value = s.options[s.options.length - 1].value; s.dispatchEvent(new Event('change', { bubbles: true })); return null;`);
await clickElement(".dd-button", 1);
await pause(600);
check("ratio list opens when its chosen item is at the bottom", await isOpen());
await clickElement(".dd-button", 1);
await pause(350);

// 5. Opening and closing many times: every open must stick.
let stuck = 0;
for (let i = 0; i < 6; i++) {
  await clickElement(".dd-button", i % 2);
  await pause(380);
  if (await isOpen()) stuck++;
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await pause(300);
}
check("6 open and close cycles on the size page all stay open", stuck === 6, `${stuck} of 6 stayed open`);

// 6. The Output page: density and format open, and a click on an item chooses it.
await clickElement(".tab", 1);
await pause(650);
await clickElement(".dd-button", 2);
await pause(450);
check("density list opens on the Output page", await isOpen());
await clickElement(".dd-option", 0);
await pause(450);
const chosen = await evalJson<{ value: string; open: boolean }>(`return { value: document.getElementById('dpr').value, open: !!document.querySelector('.dd-panel.is-open') };`);
check("clicking an item chooses it and closes the list", chosen.value === "1" && !chosen.open, `value ${chosen.value}, open ${chosen.open}`);
await clickElement(".dd-button", 3);
await pause(450);
check("format list opens on the Output page", await isOpen());

// 7. Keyboard only, in real Chrome: the focused trigger opens the density list with ArrowDown, the
//    arrows move the highlight, End lands on a row, Enter chooses it, Escape closes without a change.
await pressKey("Escape", 27);
await pause(350);
const focusDensity = (): Promise<null> => evalJson<null>(`document.querySelector('#dpr + .dd-button').focus(); return null;`);
const highlighted = (): Promise<{ id: string | null; text: string }> => evalJson<{ id: string | null; text: string }>(
  `const b = document.querySelector('#dpr + .dd-button'); const id = b.getAttribute('aria-activedescendant'); const row = id ? document.getElementById(id) : null; return { id, text: row ? (row.textContent || '') : '' };`);
const densityValue = (): Promise<string> => evalJson<string>(`return document.getElementById('dpr').value;`);

await focusDensity();
await pressKey("ArrowDown", 40);
await pause(450);
check("ArrowDown on the focused trigger opens the density list", await isOpen());
const firstRow = await highlighted();
await pressKey("ArrowDown", 40);
const nextRow = await highlighted();
check("ArrowDown moves the keyboard highlight", nextRow.id !== null && nextRow.id !== firstRow.id, `${firstRow.id} -> ${nextRow.id}`);
await pressKey("End", 35);
const endRow = await highlighted();
check("End lands on a row", endRow.id !== null && endRow.text !== "", endRow.text);
const wantedText = JSON.stringify(endRow.text);
const expectedValue = await evalJson<string>(`const s = document.getElementById('dpr'); const o = Array.from(s.options).find((o) => (o.textContent || '') === ${wantedText}); return o ? o.value : '';`);
await pressKey("Enter", 13);
await pause(450);
const afterEnter = await evalJson<{ value: string; shown: string; open: boolean; focused: boolean }>(
  `const b = document.querySelector('#dpr + .dd-button'); return { value: document.getElementById('dpr').value, shown: b.querySelector('.dd-value').textContent, open: !!document.querySelector('.dd-panel.is-open'), focused: document.activeElement === b };`);
check("Enter chooses the highlighted row", afterEnter.value === expectedValue && afterEnter.shown === endRow.text,
  `value ${afterEnter.value}, expected ${expectedValue}, shows "${afterEnter.shown}", wanted "${endRow.text}"`);
check("Enter closes the list and returns focus to the trigger", !afterEnter.open && afterEnter.focused,
  `open ${afterEnter.open}, focused ${afterEnter.focused}`);
await focusDensity();
await pressKey("ArrowDown", 40);
await pause(450);
await pressKey("Escape", 27);
await pause(350);
check("Escape closes the list without changing the value", !(await isOpen()) && (await densityValue()) === afterEnter.value);

const failed = checks.filter((c) => !c.pass);
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed.`);

await transport.detach(1);
browser.browser.close();
browser.stop();
server.stop();
await clearProfile(profile);
process.exit(failed.length === 0 ? 0 : 1);
