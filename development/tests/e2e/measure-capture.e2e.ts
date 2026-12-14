/**
 * MEASUREMENT: how long a real capture takes, against the time the popup promises.
 *
 * Drives the built extension in a real Chromium with a raw CDP socket, the same way
 * full-capture.e2e.ts does, and times each capture from the CAPTURE press (the second press for a
 * large picture) to the job reaching `done`, which is after the file is on disk. It prints the
 * popup's warning line next to the measured time, so the estimate's rate can be checked.
 *
 *   CHROME_PATH="/path/to/chromium" bun development/tests/e2e/measure-capture.e2e.ts
 *   CHROME_PATH=... SPECTRA_DIST=/some/built/folder bun development/tests/e2e/measure-capture.e2e.ts
 */
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS } from "../../../src/settings/settings-store";
import { DevToolsTransport, launchBrowser, serveFolder, tempProfile } from "./devtools";
import { registerFolder } from "../browser-cleanup";

const binary = process.env.CHROME_PATH;
if (!binary) {
  console.log("SKIPPED: set CHROME_PATH to a Chromium-based browser binary to run this measurement.");
  process.exit(0);
}

const DIST = (process.env.SPECTRA_DIST ?? join(import.meta.dir, "../../../dist")).replace(/\\/g, "/");
const FIXTURES = join(import.meta.dir, "../fixtures");
const OUT = join(process.env.TMPDIR ?? process.env.TEMP ?? tmpdir(), `spectra-measure-capture-${process.pid}`);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
// A failed or interrupted run must not leave its downloads and profile behind.
registerFolder(OUT);

/** The width and height in a PNG's IHDR chunk, which is the file a user actually gets. */
async function pngSize(file: string): Promise<string> {
  const head = (await readFile(file)).subarray(0, 24);
  return `${head.readUInt32BE(16)} × ${head.readUInt32BE(20)} px`;
}

async function pngFiles(): Promise<Set<string>> {
  return new Set((await readdir(OUT)).filter((name) => name.endsWith(".png")));
}

const server = serveFolder(FIXTURES, "/normal-page.html");
const base = `http://127.0.0.1:${server.port}`;
const NOISE = process.env.NOISE === "1";
/** The page to capture: normal-page.html by default, photo-page.html for a photo-heavy page. */
const PAGE = process.env.PAGE ?? "normal-page.html";

const profile = tempProfile("measure-capture");
const port = 9300 + Math.floor(Math.random() * 300);
const { browser: socket, stop } = await launchBrowser(binary, port, profile, [
  `--disable-extensions-except=${DIST}`,
  `--load-extension=${DIST}`,
]);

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

const pageId = await createTarget(`${base}/${PAGE}`);
const popupId = await createTarget(`chrome-extension://${extensionId}/popup.html`);
const transport = new DevToolsTransport(new Map([[1, await targetSocket(pageId)], [2, await targetSocket(popupId)]]));
await transport.attach(2);
const send = <T>(method: string, params: Record<string, unknown> = {}) => transport.send<T>(2, method, params);
await send("Page.enable");
await send("Runtime.enable");

async function waitForPopup(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const ready = await send<{ result: { value: boolean } }>("Runtime.evaluate", {
      expression: "document.readyState === 'complete' && !!document.getElementById('capture')",
      returnByValue: true,
    });
    if (ready.result.value) return;
    await Bun.sleep(100);
  }
  throw new Error("the popup page did not load");
}

const popupEval = <T>(body: string): Promise<T> => transport.send<{ result: { value?: string; description?: string } }>(2, "Runtime.evaluate", {
  expression: `Promise.resolve((() => { ${body} })()).then((value) => JSON.stringify(value))`,
  returnByValue: true,
  awaitPromise: true,
}).then((r) => {
  if (r.result.value === undefined) throw new Error(`script failed: ${r.result.description ?? body.trim().slice(0, 80)}`);
  return JSON.parse(r.result.value) as T;
});

await waitForPopup();
await popupEval(`return chrome.storage.local.set({ prefs: ${JSON.stringify({ ...DEFAULT_PREFS, saveAs: false, folderOn: false, notifications: false })} }).then(() => null);`);
await send("Page.reload");
await waitForPopup();

function formScript(width: number, height: number, dpr: number): string {
  return `
    const set = (id, value) => {
      const node = document.getElementById(id);
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    // A locked ratio would rewrite one field from the other, so the size is set freely.
    const ratio = document.getElementById('ratio');
    ratio.value = 'free';
    ratio.dispatchEvent(new Event('change', { bubbles: true }));
    const mode = document.querySelector('#mode input[value="viewport"]');
    mode.checked = true;
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    set('width', '${width}');
    set('height', '${height}');
    set('dpr', '${dpr}');
    return null;`;
}

type Job = { status: string; code?: string; pixels?: number };

/** The file this capture wrote, read from its header after the job is done. */
async function savedSize(known: Set<string>): Promise<string> {
  const fresh = [...(await pngFiles())].find((name) => !known.has(name));
  return fresh ? pngSize(join(OUT, fresh)) : "no new file";
}

/** One capture: the popup warning, the total wait and the wait after the confirm press. */
async function measure(width: number, height: number, dpr: number): Promise<void> {
  await socket.send("Target.activateTarget", { targetId: pageId });
  await popupEval(`return chrome.storage.session.set({ job: { status: 'idle', step: '' } }).then(() => null);`);
  await popupEval(formScript(width, height, dpr));
  // renderAll is debounced, so read the form and the warning once the popup has settled.
  await Bun.sleep(800);
  const warning = await popupEval<{ shown: boolean; text: string; form: string; est: string }>(
    `const n = document.getElementById('capture-warning');
     const v = (id) => document.getElementById(id).value;
     return { shown: !n.hidden, text: (document.getElementById('capture-warning-text').textContent || ''),
       form: v('width') + ' x ' + v('height') + ' at ' + v('dpr') + 'x',
       est: (document.getElementById('est-px').textContent || '') + ' ' + (document.getElementById('est-mp').textContent || '') };`,
  );
  const outW = Math.round(width * dpr);
  const outH = Math.round(height * dpr);
  const pixels = outW * outH;

  const job = (): Promise<Job | null> => popupEval<Job | null>(`return chrome.storage.session.get('job').then((s) => s.job ?? null);`);
  const known = await pngFiles();
  const started = Date.now();
  await popupEval(`document.getElementById('capture').click(); return null;`);
  let confirmAt = 0;
  for (let attempt = 0; attempt < 600; attempt++) {
    const now = await job();
    if (now?.status === "needs-confirm") {
      confirmAt = Date.now();
      await popupEval(`document.getElementById('capture').click(); return null;`);
      break;
    }
    if (now?.status === "done" || now?.status === "failed") break;
    await Bun.sleep(50);
  }
  let done: Job | null = null;
  for (let attempt = 0; attempt < 6000; attempt++) {
    done = await job();
    if (done && done.status !== "running" && done.status !== "needs-confirm") break;
    await Bun.sleep(50);
  }
  const total = Date.now() - started;
  const captureMs = confirmAt ? Date.now() - confirmAt : total;
  const mp = pixels / 1_000_000;
  console.log(
    `  ${width} × ${height} at ${dpr}×, popup form ${warning.form}, estimate ${warning.est.trim()}\n` +
    `    requested ${outW} × ${outH} px, ${mp.toFixed(1)} MP; saved ${await savedSize(known)}\n` +
    `    warning: ${warning.shown ? warning.text : "(none)"}\n` +
    `    job ${done?.status ?? "no job"}${done?.code ? ` (${done.code})` : ""}, capture ${captureMs} ms${confirmAt ? ` (plus ${confirmAt - started} ms before the confirm press)` : ""}`,
  );
}

console.log(`measure-capture: ${DIST} (${NOISE ? "random noise page, worst case" : PAGE})`);
// Random noise is the worst case for the PNG encoder, so the numbers are a fair upper bound.
if (NOISE) {
await transport.attach(1);
await transport.send(1, "Runtime.evaluate", {
  expression: `(() => {
    const c = document.createElement('canvas');
    c.width = window.innerWidth; c.height = window.innerHeight;
    const x = c.getContext('2d');
    const img = x.createImageData(c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = Math.random() * 255; img.data[i + 1] = Math.random() * 255; img.data[i + 2] = Math.random() * 255; img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    document.body.style.margin = '0';
    document.body.style.background = 'url(' + c.toDataURL() + ') 0 0 / ' + c.width + 'px ' + c.height + 'px';
  })()`,
  returnByValue: true,
});
await transport.detach(1);
await Bun.sleep(400);
}

await measure(800, 600, 2);
await measure(1200, 900, 4);
await measure(1200, 900, 8);
await measure(1200, 900, 10);
await measure(1200, 900, 12);
// BIG=1 adds the canvas ceiling: 390 × 844 at 28.5× is 267.4 MP, the largest picture allowed.
if (process.env.BIG === "1") await measure(390, 844, 28.5);

await stop();
await Bun.sleep(300);
await rm(OUT, { recursive: true, force: true });
