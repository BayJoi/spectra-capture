/**
 * FULL END-TO-END TEST: the real built extension, loaded into a real Chromium, captures a real
 * page and writes a real file. It drives the actual popup page over DevTools, so the whole path
 * runs: popup -> service worker -> chrome.debugger -> screenshot -> offscreen blob ->
 * chrome.downloads -> a PNG on disk, whose exact pixel size is then read from its header.
 *
 * Thirteen captures, twelve downloads and one editor handoff: a visible area at 2x, a visible area
 * at 1x, a full page of the 12000 px fixture (which exercises tiling and stitching), Area at 1×,
 * 2×, 6× and the highest density the current machine allows (including a large tiled pick that
 * needs confirmation), Element at 2×, 6× and the highest density, an annotation handoff, and two
 * full pages of the sticky-after-the-first-screen fixture, one with hiding off and one with After
 * the first screen on. Picks are driven from inside the page, because the picker closes the popup
 * tab and our own CDP session would block the worker's debugger.
 *
 *   CHROME_PATH="/path/to/chromium" bun development/tests/e2e/full-capture.e2e.ts
 *   CHROME_PATH=... SPECTRA_DIST=/some/built/folder bun development/tests/e2e/full-capture.e2e.ts
 */
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DEFAULT_PREFS } from "../../../src/settings/settings-store";
import { en } from "../../../src/i18n/en";
import { DevToolsTransport, clearProfile, createChecks, launchBrowser, serveFolder, tempProfile } from "./devtools";
import { registerFolder } from "../browser-cleanup";

const binary = process.env.CHROME_PATH;
if (!binary) {
  console.log("SKIPPED: set CHROME_PATH to a Chromium-based browser binary to run the full capture test.");
  process.exit(0);
}

const DIST = (process.env.SPECTRA_DIST ?? join(import.meta.dir, "../../../dist")).replace(/\\/g, "/");
const FIXTURES = join(import.meta.dir, "../fixtures");
// A folder of its own: the browser profile also lives under "spectra-e2e-capture-<pid>", so sharing
// the name put Chrome's profile files next to the captures.
const OUT = join(process.env.TMPDIR ?? process.env.TEMP ?? tmpdir(), `spectra-e2e-output-${process.pid}`);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
// A failed or interrupted run must not leave its captures and profile behind.
registerFolder(OUT);

const server = serveFolder(FIXTURES, "/normal-page.html");
const base = `http://127.0.0.1:${server.port}`;

const { checks, check } = createChecks();

const profile = tempProfile("capture");
const port = 9300 + Math.floor(Math.random() * 300);
const { browser: socket, stop } = await launchBrowser(binary, port, profile, [
  `--disable-extensions-except=${DIST}`,
  `--load-extension=${DIST}`,
]);

/** The websocket URL of a target, from the browser's own target list. */
async function targetSocket(targetId: string): Promise<string> {
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>;
  const found = list.find((t) => t.id === targetId);
  if (!found) throw new Error(`target ${targetId} has no websocket`);
  return found.webSocketDebuggerUrl;
}

async function createTarget(url: string): Promise<string> {
  const { targetId } = await socket.send<{ targetId: string }>("Target.createTarget", { url });
  return targetId;
}

// The extension id comes from its service worker, the same way Chrome learns it on install. Chromium
// also ships component extensions with workers of their own, so the manifest's worker file picks ours.
const workerFile = (JSON.parse(await readFile(join(DIST, "manifest.json"), "utf8")) as { background: { service_worker: string } }).background.service_worker;
let extensionId = "";
for (let attempt = 0; attempt < 60 && !extensionId; attempt++) {
  const { targetInfos } = await socket.send<{ targetInfos: Array<{ type: string; url: string }> }>("Target.getTargets");
  const worker = targetInfos.find((t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://") && t.url.endsWith(`/${workerFile}`));
  if (worker) extensionId = new URL(worker.url).host;
  else await Bun.sleep(250);
}
if (!extensionId) throw new Error("the extension's service worker never appeared — is dist/ built?");

await socket.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: OUT });

const pageId = await createTarget(`${base}/normal-page.html`);
const popupId = await createTarget(`chrome-extension://${extensionId}/popup.html`);
const transport = new DevToolsTransport(new Map([[1, await targetSocket(pageId)], [2, await targetSocket(popupId)]]));
await transport.attach(2);
const send = <T>(method: string, params: Record<string, unknown> = {}) => transport.send<T>(2, method, params);
await send("Page.enable");
await send("Runtime.enable");

/** Waits until the popup page has finished loading its script. */
async function waitForPopup(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const ready = await send<{ result: { value: boolean } }>("Runtime.evaluate", {
      expression: "document.readyState === 'complete' && document.documentElement?.dataset.ready === 'true' && !!document.getElementById('capture')",
      returnByValue: true,
    });
    if (ready.result.value) return;
    await Bun.sleep(100);
  }
  throw new Error("the popup page did not load");
}

/** A `Runtime.evaluate` wrapper for one attached tab: the script's value comes back as JSON. */
function evaluator(tab: DevToolsTransport, id: number): <T>(body: string) => Promise<T> {
  return <T>(body: string) => tab.send<{ result: { value?: string; description?: string } }>(id, "Runtime.evaluate", {
    expression: `Promise.resolve((() => { ${body} })()).then((value) => JSON.stringify(value))`,
    returnByValue: true,
    awaitPromise: true,
  }).then((r) => {
    if (r.result.value === undefined) throw new Error(`script failed: ${r.result.description ?? body.trim().slice(0, 80)}`);
    return JSON.parse(r.result.value) as T;
  });
}

const popupEval = evaluator(transport, 2);

await waitForPopup();
// No Save As dialog and no helper tabs: this test writes straight to the download folder.
await popupEval(`return chrome.storage.local.set({ prefs: ${JSON.stringify({ ...DEFAULT_PREFS, saveAs: false, folderOn: false, notifications: false })} }).then(() => null);`);
await send("Page.reload");
await waitForPopup();

/** Reads the size of a PNG file from its IHDR chunk. */
async function pngSize(file: string): Promise<{ width: number; height: number }> {
  const head = (await readFile(file)).subarray(0, 24);
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

/**
 * The file a capture wrote. The worker reports `done` only after the download finished, so the new
 * `.png` that is not in `known` is complete.
 */
async function downloadFile(known: Set<string>): Promise<string> {
  for (let attempt = 0; attempt < 600; attempt++) {
    const file = (await readdir(OUT)).find((name) => name.endsWith(".png") && !known.has(name));
    if (file) return join(OUT, file);
    await Bun.sleep(100);
  }
  throw new Error(`no file was written by the capture (folder: ${(await readdir(OUT)).join(", ") || "empty"})`);
}

/** The script that sets the popup form: mode, size and density. */
function formScript(mode: string, width: number, height: number, dpr: number): string {
  return `
    const set = (id, value) => {
      const node = document.getElementById(id);
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const mode = document.querySelector('#mode input[value="${mode}"]');
    mode.checked = true;
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    set('width', '${width}');
    set('height', '${height}');
    set('dpr', '${dpr}');
    return null;`;
}

/** Sets the popup form, presses CAPTURE, waits for the job and checks the saved file. */
async function capture(options: { mode: string; width: number; height: number; dpr: number }): Promise<void> {
  await socket.send("Target.activateTarget", { targetId: pageId });
  const known = new Set(await readdir(OUT));
  await popupEval(formScript(options.mode, options.width, options.height, options.dpr));
  await popupEval(`document.getElementById('capture').click(); return null;`);

  const label = `${options.mode} ${options.width}×${options.height} at ${options.dpr}×`;
  if (!(await waitForJob(label, popupEval))) return;

  const file = await downloadFile(known);
  const size = await pngSize(file);
  const width = Math.round(options.width * options.dpr);
  if (options.mode === "fullpage") {
    // Only the width is chosen; the height must be the whole page, longer than the viewport.
    check(`${label} keeps the width and the whole height`, size.width === width && size.height > options.height, `${size.width}×${size.height} as ${basename(file)}`);
  } else {
    check(`${label} saves the chosen size`, size.width === width && size.height === Math.round(options.height * options.dpr), `${size.width}×${size.height} as ${basename(file)}`);
  }
}

await capture({ mode: "viewport", width: 800, height: 600, dpr: 2 });
await capture({ mode: "viewport", width: 400, height: 300, dpr: 1 });

// The 12000 px fixture must come back at its full height, never clipped to the viewport.
await socket.send("Target.activateTarget", { targetId: pageId });
await transport.attach(1);
await transport.send(1, "Page.navigate", { url: `${base}/long-page.html` });
await Bun.sleep(1500);
await transport.detach(1);

await capture({ mode: "fullpage", width: 800, height: 600, dpr: 1 });

// From here on a second extension tab reads the job, downloads and logs: Area closes the popup that
// starts it, so the first tab is gone once that capture begins.
const readerId = await createTarget(`chrome-extension://${extensionId}/popup.html`);
const reader = new DevToolsTransport(new Map([[3, await targetSocket(readerId)]]));
await reader.attach(3);
const readerEval = evaluator(reader, 3);

/**
 * A fresh popup tab, ready to drive. Area and Element close the popup that starts them, so each pick
 * needs its own tab; the reader above stays open to report the job.
 */
async function openPopup(): Promise<<T>(body: string) => Promise<T>> {
  const id = await createTarget(`chrome-extension://${extensionId}/popup.html`);
  const tab = new DevToolsTransport(new Map([[4, await targetSocket(id)]]));
  await tab.attach(4);
  const run = evaluator(tab, 4);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await run<boolean>("return document.documentElement?.dataset.ready === 'true' && !!document.getElementById('capture');")) return run;
    await Bun.sleep(100);
  }
  throw new Error("the popup tab did not load");
}

/**
 * Installed in the page before the worker starts picking. Our own CDP session on the tab would make
 * `chrome.debugger.attach` fail with DEBUGGER_BUSY, so the drag cannot come from this test. It waits
 * for the picker overlay, then sends the pointer events a mouse would send: 300 × 200 from (100,100).
 */
/** Sends a pointer event a mouse would send, at one point of the page. */
const POINTER = `const fire = (type, x, y, buttons) => window.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse',
    isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons, clientX: x, clientY: y,
  }));`;

/** A drag from one point to another once the picker overlay appears. */
function autoDrag(x1: number, y1: number, x2: number, y2: number): string {
  return `(() => {
  ${POINTER}
  const observer = new MutationObserver(() => {
    if (!document.querySelector('[data-spectra-picker]')) return;
    observer.disconnect();
    fire('pointerdown', ${x1}, ${y1}, 1);
    fire('pointermove', ${Math.round((x1 + x2) / 2)}, ${Math.round((y1 + y2) / 2)}, 1);
    fire('pointermove', ${x2}, ${y2}, 1);
    fire('pointerup', ${x2}, ${y2}, 0);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})()`;
}

const AUTO_DRAG = autoDrag(100, 100, 400, 300);
const BIG_DRAG = autoDrag(10, 20, 1010, 720);

/**
 * Installed the same way as `AUTO_DRAG`, for Element mode: it hovers the first paragraph, records
 * that element's box, then clicks it. The picker reads the element under the pointer in a frame, so
 * the click waits for that frame first.
 */
const AUTO_CLICK = `(() => {
  ${POINTER}
  new MutationObserver((_, observer) => {
    if (!document.querySelector('[data-spectra-picker]')) return;
    observer.disconnect();
    const r = document.querySelector('p').getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    window.__spectraTestRect = { width: r.width, height: r.height };
    fire('pointermove', x, y, 0);
    // The picker reads the element under the pointer in its own frame, queued before this one.
    requestAnimationFrame(() => { fire('pointerdown', x, y, 1); fire('pointerup', x, y, 0); });
  }).observe(document.documentElement, { childList: true, subtree: true });
})()`;

/** Waits for the worker's job to stop running, and checks that it finished. */
async function waitForJob(label: string, read: <T>(body: string) => Promise<T> = readerEval): Promise<boolean> {
  const deadline = Date.now() + 180_000;
  let job: { status: string; code?: string } | null = null;
  while (Date.now() < deadline) {
    job = await read<{ status: string; code?: string } | null>(`return chrome.storage.session.get('job').then((s) => s.job ?? null);`);
    if (job && job.status !== "running" && job.status !== "needs-confirm") break;
    await Bun.sleep(250);
  }
  check(`${label} finishes`, job?.status === "done", `${job?.status ?? "no job"}${job?.code ? ` (${job.code})` : ""}`);
  return job?.status === "done";
}

/** Reads the highest density the popup offers for a viewport size. */
async function highestDpr(width: number, height: number): Promise<number> {
  const popup = await openPopup();
  await popup(formScript("region", width, height, 1));
  return popup<number>(`return Number(Array.from(document.getElementById('dpr').options).pop()?.value ?? 0);`);
}

/**
 * One pick mode: installs the drag or click in the page, presses CAPTURE and waits for the saved
 * file. The worker emulates the viewport before showing the picker, so the pick is in viewport CSS
 * pixels, and the file is that box times the chosen density.
 */
async function pickCapture(
  mode: "region" | "element",
  install: string,
  dpr: number,
  width = 1024,
  height = 768,
): Promise<{ file: string | null; box: { width: number; height: number } | null }> {
  await transport.attach(1);
  await transport.send(1, "Page.navigate", { url: `${base}/normal-page.html` });
  await Bun.sleep(1200);
  await transport.send(1, "Runtime.evaluate", { expression: install, returnByValue: true });
  await transport.detach(1);

  const known = new Set(await readdir(OUT));
  const popup = await openPopup();
  await popup(formScript(mode, width, height, dpr));
  await socket.send("Target.activateTarget", { targetId: pageId });
  await popup(`document.getElementById('capture').click(); return null;`);
  const label = `${mode === "region" ? "the dragged area" : "the clicked element"} at ${dpr}×`;
  const file = (await waitForJob(label)) ? await downloadFile(known) : null;
  let box: { width: number; height: number } | null = null;
  if (mode === "element") {
    await transport.attach(1);
    box = await evaluator(transport, 1)<{ width: number; height: number }>("return window.__spectraTestRect ?? null;");
    await transport.detach(1);
  }
  return { file, box };
}

// Area at several densities: the same 300 × 200 drag scales by the chosen density.
for (const dpr of [1, 2, 6]) {
  const { file } = await pickCapture("region", AUTO_DRAG, dpr);
  if (file) {
    const size = await pngSize(file);
    check(`area 300×200 at ${dpr}× saves ${300 * dpr}×${200 * dpr}`,
      size.width === 300 * dpr && size.height === 200 * dpr, `${size.width}×${size.height}`);
  }
}

// Element at several densities: the clicked paragraph keeps its own box times the density.
for (const dpr of [2, 6]) {
  const { file, box } = await pickCapture("element", AUTO_CLICK, dpr);
  if (file && box) {
    const size = await pngSize(file);
    // The picker rounds the CSS box to whole pixels first, then the density multiplies it.
    const expectedW = Math.round(box.width) * dpr;
    const expectedH = Math.round(box.height) * dpr;
    check(`the clicked element at ${dpr}× saves its own box times ${dpr}`,
      size.width === expectedW && size.height === expectedH,
      `${size.width}×${size.height} from ${box.width}×${box.height} CSS px`);
  }
}

// The highest density the current machine offers must work for both pick modes. When the large
// Area pick is past the confirmation size, the pick itself counts as its confirmation.
const maxDpr = await highestDpr(1024, 768);
check("the density menu offers a computed maximum", maxDpr >= 1, `${maxDpr}×`);
{
  const { file } = await pickCapture("region", BIG_DRAG, maxDpr, 1024, 768);
  if (file) {
    const size = await pngSize(file);
    const width = Math.round(1000 * maxDpr);
    const height = Math.round(700 * maxDpr);
    check(`a large area at the maximum ${maxDpr}× saves the full picked size`,
      size.width === width && size.height === height, `${size.width}×${size.height}`);
  }
}
{
  const { file, box } = await pickCapture("element", AUTO_CLICK, maxDpr, 1024, 768);
  if (file && box) {
    const size = await pngSize(file);
    const expectedW = Math.round(box.width) * maxDpr;
    const expectedH = Math.round(box.height) * maxDpr;
    check(`an element at the maximum ${maxDpr}× saves its own box times ${maxDpr}`,
      size.width === expectedW && size.height === expectedH,
      `${size.width}×${size.height} from ${box.width}×${box.height} CSS px`);
  }
}

// The editor handoff: with Annotate on, the worker stores the image as a Blob in IndexedDB and the
// editor must open it at full size. This is the only path that reads the pending record for real.
await popupEval(`return chrome.storage.local.set({ prefs: ${JSON.stringify({ ...DEFAULT_PREFS, annotate: true, saveAs: false, folderOn: false, notifications: false })} }).then(() => null);`);
await send("Page.reload");
await Bun.sleep(800);
await waitForPopup();
await socket.send("Target.activateTarget", { targetId: pageId });
await popupEval(formScript("viewport", 800, 600, 2));
await popupEval(`document.getElementById('capture').click(); return null;`);
if (await waitForJob("the annotate capture", readerEval)) {
  let annotateId = "";
  for (let attempt = 0; attempt < 60 && !annotateId; attempt++) {
    const { targetInfos } = await socket.send<{ targetInfos: Array<{ targetId: string; url: string }> }>("Target.getTargets");
    annotateId = targetInfos.find((t) => t.url.endsWith("/annotate.html"))?.targetId ?? "";
    if (!annotateId) await Bun.sleep(200);
  }
  if (!annotateId) {
    const { targetInfos } = await socket.send<{ targetInfos: Array<{ type: string; url: string }> }>("Target.getTargets");
    const recent = await readerEval<Array<{ message: string }>>(
      "return chrome.storage.session.get('logs').then((s) => Array.isArray(s.logs) ? s.logs.slice(-6) : []);");
    check("the annotation editor opens", false,
      `targets: ${targetInfos.map((t) => `${t.type} ${t.url}`).join(" | ")} · logs: ${recent.map((e) => e.message).join(" / ")}`);
  } else {
    const editor = new DevToolsTransport(new Map([[5, await targetSocket(annotateId)]]));
    await editor.attach(5);
    // The editor fills #dims only after it reads the record from IndexedDB and decodes the Blob;
    // that can take a moment on a busy machine, so poll instead of reading once.
    let dims = "";
    for (let attempt = 0; attempt < 50 && !dims.includes("1600 × 1200"); attempt++) {
      dims = await evaluator(editor, 5)<string>("return document.getElementById('dims').textContent;");
      if (!dims.includes("1600 × 1200")) await Bun.sleep(200);
    }
    check("the editor opens the capture from its Blob at full size", dims.includes("1600 × 1200"), dims);
    await editor.detach(5);
    await socket.send("Target.closeTarget", { targetId: annotateId });
  }
}

/**
 * Samples a vertical strip of the saved PNG inside the page. Says whether any pixel in the strip is
 * the fixture's sticky-nav red. The image never leaves the machine: it is passed as a data URL to a
 * canvas in the local test page.
 */
async function navRedIn(file: string, from: number, to: number): Promise<boolean> {
  const dataUrl = `data:image/png;base64,${(await readFile(file)).toString("base64")}`;
  await transport.attach(1);
  try {
    return await evaluator(transport, 1)<boolean>(`
      const img = new Image();
      img.src = ${JSON.stringify(dataUrl)};
      return new Promise((resolve) => {
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const context = canvas.getContext('2d');
          context.drawImage(img, 0, 0);
          const strip = context.getImageData(0, ${from}, 1, ${to - from}).data;
          let hit = false;
          for (let i = 0; i < strip.length; i += 4) {
            if (strip[i] > 150 && strip[i + 1] < 110 && strip[i + 2] < 110) hit = true;
          }
          resolve(hit);
        };
        img.onerror = () => resolve(false);
      });`);
  } finally {
    await transport.detach(1);
  }
}

// After the first screen: the full page is split into a first screen and the rest, and the sticky
// elements are hidden only after that first screen. This is the only automated run of that split,
// so it is checked twice: once with nothing hidden (the sticky nav must be in the picture) and once
// with the switch on (same height, nav gone). A dropped slice would change the saved height.
await popupEval(`return chrome.storage.local.set({ prefs: ${JSON.stringify({ ...DEFAULT_PREFS, saveAs: false, folderOn: false, notifications: false })} }).then(() => null);`);
await send("Page.reload");
// A reload keeps the old document readable for a moment; wait until the fresh popup has applied the
// stored preferences, or the form below would be driven on the page that is about to go away.
for (let attempt = 0; attempt < 100; attempt++) {
  const ready = await popupEval<{ ready: boolean; annotate: boolean }>(
    `return { ready: document.readyState === 'complete', annotate: document.getElementById('annotate').checked };`);
  if (ready.ready && !ready.annotate) break;
  await Bun.sleep(100);
}
await socket.send("Target.activateTarget", { targetId: pageId });
await transport.attach(1);
await transport.send(1, "Page.navigate", { url: `${base}/sticky-after-first.html` });
await Bun.sleep(1500);
const stickyPageHeight = await evaluator(transport, 1)<number>("return Math.ceil(document.scrollingElement.scrollHeight);");
await transport.detach(1);
const tickScript = (on: boolean): string => `
  const tick = (id, checked) => {
    const box = document.getElementById(id);
    box.checked = checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  };
  tick('annotate', false);
  tick('hide-fixed', ${on});
  tick('hide-fixed-after', ${on});
  return null;`;

/** Presses CAPTURE on the current form, waits for the job and returns the new file. */
async function captureAndFile(label: string, known: Set<string>): Promise<string | null> {
  await popupEval(`return chrome.storage.session.remove('job').then(() => null);`);
  await popupEval(`document.getElementById('capture').click(); return null;`);
  return (await waitForJob(label)) ? downloadFile(known) : null;
}

await popupEval(formScript("fullpage", 800, 600, 1));
await popupEval(tickScript(false));
const plainKnown = new Set(await readdir(OUT));
const plainFile = await captureAndFile("the full page with nothing hidden", plainKnown);
if (plainFile) {
  const size = await pngSize(plainFile);
  check("the full page with nothing hidden saves the whole height",
    size.width === 800 && size.height === stickyPageHeight, `${size.width}×${size.height} against ${stickyPageHeight} CSS px`);
  check("the sticky nav is in the picture when nothing is hidden",
    await navRedIn(plainFile, 700, 748), "nav red found at its place, y = 700-748");
}

await popupEval(tickScript(true));
const stickyKnown = new Set(await readdir(OUT));
const stickyFile = await captureAndFile("the after-the-first-screen full page", stickyKnown);
if (stickyFile) {
  const size = await pngSize(stickyFile);
  check("the first-screen split saves the whole page height",
    size.width === 800 && size.height === stickyPageHeight, `${size.width}×${size.height} against ${stickyPageHeight} CSS px`);
  check("the nav below the first screen is hidden after it",
    !(await navRedIn(stickyFile, 0, stickyPageHeight)), "no nav red anywhere in the split picture");
}
const splitLog = await readerEval<Array<{ message: string }>>(
  `return chrome.storage.session.get('logs').then((s) => Array.isArray(s.logs) ? s.logs : []);`);
check("the worker logged the after-the-first-screen hide",
  splitLog.some((entry) => entry.message === en.logs.fixedHiddenAfterFirst), "Sticky elements kept on the first screen and hidden after it.");

/** Counts the finished downloads, waiting until all 12 captures have left `in_progress`. */
async function completeDownloads(): Promise<number> {
  const deadline = Date.now() + 60_000;
  let count = 0;
  while (count < 12 && Date.now() < deadline) {
    count = await readerEval<number>(
      `return chrome.downloads.search({ state: 'complete' }).then((items) => items.length);`);
    if (count < 12) await Bun.sleep(250);
  }
  return count;
}

const downloads = await completeDownloads();
check("every capture finished as a complete download", downloads >= 12, `${downloads} complete downloads`);

const logs = await readerEval<Array<{ level: string; message: string }>>(
  `return chrome.storage.session.get('logs').then((s) => Array.isArray(s.logs) ? s.logs : []);`);
check("the worker wrote a console entry for the full page capture", logs.length > 0, `${logs.length} entries`);
check("no error was logged", logs.every((entry) => entry.level !== "error"), logs.filter((e) => e.level === "error").map((e) => e.message).join("; ") || "none");

const failed = checks.filter((c) => !c.pass);
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed.`);

await transport.detach(2);
await reader.detach(3);
await socket.close();
stop();
server.stop();
await clearProfile(profile);
await clearProfile(OUT);
process.exit(failed.length === 0 ? 0 : 1);
