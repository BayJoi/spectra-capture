/**
 * BAND CHECK: does the stitched picture repeat or lose a band at a tile seam?
 *
 * The fixture page paints one unique colour per CSS row (the row number is encoded in red and
 * green) and labels every 100 px. Each capture is decoded in the browser, one colour is read per
 * device row, and the row is compared with the CSS row it must show. A repeated or missing tile
 * moves every later row onto the wrong colour, so the check fails with the first bad row.
 *
 * Cases: a 1× reference (no tiles), 6× at 1366 × 768 (one shot), 6× at 3000 × 768 (column seam),
 * 6× at 1366 × 3000 (row seams) and the computed maximum at 1366 × 768 (18 tiles).
 *
 *   CHROME_PATH="/path/to/chromium" bun development/tests/e2e/density-bands.e2e.ts
 *
 * A downscaled copy of every capture is written to the system temp folder for a look, then the
 * whole folder is removed.
 */
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS } from "../../../src/settings/settings-store";
import { MAX_TEXTURE_SIZE_EXPRESSION } from "../../../src/shared/caps";
import { DevToolsTransport, clearProfile, createChecks, launchBrowser, serveFolder, tempProfile } from "./devtools";
import { registerFolder } from "../browser-cleanup";

const binary = process.env.CHROME_PATH;
if (!binary) {
  console.log("SKIPPED: set CHROME_PATH to a Chromium-based browser binary.");
  process.exit(0);
}

const DIST = (process.env.SPECTRA_DIST ?? join(import.meta.dir, "../../../dist")).replace(/\\/g, "/");
const FIXTURES = join(import.meta.dir, "../fixtures");
const OUT = join(process.env.TMPDIR ?? process.env.TEMP ?? tmpdir(), `spectra-bands-${process.pid}`);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
// A failed or interrupted run must not leave its captures and profile behind.
registerFolder(OUT);

const server = serveFolder(FIXTURES, "/density-bands.html");
const base = `http://127.0.0.1:${server.port}`;
const { checks, check } = createChecks();
const profile = tempProfile("bands");
const port = 9600 + Math.floor(Math.random() * 200);
// The cap test uses Chromium's own software GPU (SwiftShader), which reports a fixed 8192 px
// texture cap on every machine. It is not this computer's graphics card.
const softGl = process.env.SPECTRA_SOFT_GL === "1";
const { browser: socket, stop } = await launchBrowser(binary, port, profile, [
  `--disable-extensions-except=${DIST}`,
  `--load-extension=${DIST}`,
  ...(softGl ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : []),
], { gpu: softGl });

async function targetSocket(targetId: string): Promise<string> {
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>;
  const found = list.find((t) => t.id === targetId);
  if (!found) throw new Error(`target ${targetId} has no websocket`);
  return found.webSocketDebuggerUrl;
}

async function createTarget(url: string): Promise<string> {
  return (await socket.send<{ targetId: string }>("Target.createTarget", { url })).targetId;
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

const pageId = await createTarget(`${base}/density-bands.html`);
const popupId = await createTarget(`chrome-extension://${extensionId}/popup.html`);
const transport = new DevToolsTransport(new Map([
  [1, await targetSocket(pageId)],
  [2, await targetSocket(popupId)],
]));
await transport.attach(2);
const send = <T>(method: string, params: Record<string, unknown> = {}) => transport.send<T>(2, method, params);
await send("Page.enable");
await send("Runtime.enable");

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

const UNSAVED = { ...DEFAULT_PREFS, saveAs: false, folderOn: false, notifications: false };
await waitForPopup();
await popupEval(`return chrome.storage.local.set({ prefs: ${JSON.stringify(UNSAVED)} }).then(() => null);`);
await send("Page.reload");
await Bun.sleep(800);
await waitForPopup();
await popupEval(`window.__bands = {
  set: (width, height) => {
    const put = (id, value) => {
      const node = document.getElementById(id);
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const ratio = document.getElementById('ratio');
    ratio.value = 'free';
    ratio.dispatchEvent(new Event('change', { bubbles: true }));
    put('width', String(width));
    put('height', String(height));
    return null;
  },
  pick: (want) => {
    const select = document.getElementById('dpr');
    const allowed = Array.from(select.options).filter((o) => !o.disabled).map((o) => Number(o.value));
    const value = allowed.includes(want) ? want : allowed[allowed.length - 1];
    select.value = String(value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return value;
  },
  go: () => { document.getElementById('capture').click(); return null; },
  label: () => document.getElementById('capture-label').textContent,
  job: () => chrome.storage.session.get('job').then((s) => s.job ?? null),
  logs: () => chrome.storage.session.get('logs').then((s) => Array.isArray(s.logs) ? s.logs : []),
}; return typeof __bands;`);

async function pngSize(file: string): Promise<{ width: number; height: number }> {
  const head = (await readFile(file)).subarray(0, 24);
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

async function downloadFile(known: Set<string>): Promise<string> {
  for (let attempt = 0; attempt < 600; attempt++) {
    const file = (await readdir(OUT)).find((name) => name.endsWith(".png") && !known.has(name));
    if (file) return join(OUT, file);
    await Bun.sleep(200);
  }
  throw new Error("no file was written by the capture");
}

async function waitForStop(previousJobId?: string): Promise<{ status: string; code?: string; jobId?: string } | null> {
  const deadline = Date.now() + 300_000;
  let job: { status: string; code?: string; jobId?: string } | null = null;
  while (Date.now() < deadline) {
    job = await popupEval<{ status: string; code?: string; jobId?: string } | null>("return __bands.job();");
    if (previousJobId !== undefined && job?.jobId === previousJobId) {
      await Bun.sleep(100);
      continue;
    }
    if (job && job.status !== "running" && job.status !== "needs-confirm") break;
    if (job?.status === "needs-confirm") break;
    await Bun.sleep(300);
  }
  return job;
}

/** Captures the band page at one size and density, and returns the saved file. */
async function capture(width: number, height: number, dpr: number): Promise<string | null> {
  await socket.send("Target.activateTarget", { targetId: pageId });
  await popupEval(`return __bands.set(${width}, ${height});`);
  await Bun.sleep(400);
  const picked = await popupEval<number>(`return __bands.pick(${dpr});`);
  const known = new Set(await readdir(OUT));
  const previous = (await popupEval<{ jobId?: string } | null>("return __bands.job();"))?.jobId;
  await popupEval(`return __bands.go();`);
  let job = await waitForStop(previous);
  if (job?.status === "needs-confirm") {
    for (let wait = 0; wait < 40; wait++) {
      if ((await popupEval<string>("return __bands.label();")) === "Confirm large capture") break;
      await Bun.sleep(100);
    }
    await popupEval(`return __bands.go();`);
    job = await waitForStop(job.jobId);
  }
  const label = `${width}×${height} at ${picked}×`;
  if (job?.status !== "done") {
    check(`${label} finishes`, false, `${job?.status ?? "no job"}${job?.code ? ` (${job.code})` : ""}`);
    return null;
  }
  const file = await downloadFile(known);
  check(`${label} finishes`, true, `${(await stat(file)).size} bytes`);
  return file;
}

// The verifier page lives in the temp folder next to the captures, so its fetch is same-origin.
await writeFile(join(OUT, "verify.html"), `<!doctype html><meta charset="utf-8"><title>verify</title>
<script>
window.__check = async (file, dpr, cssHeight) => {
  const blob = await (await fetch(file)).blob();
  const bitmap = await createImageBitmap(blob);
  const W = bitmap.width, H = bitmap.height;
  // One column of pixels at the middle, full height. The labels sit on the left, so the middle is
  // a clean band colour on every row, and a 1 px source keeps the values exact.
  const strip = new OffscreenCanvas(1, H);
  const ctx = strip.getContext("2d", { alpha: false });
  ctx.drawImage(bitmap, Math.floor(W / 2), 0, 1, H, 0, 0, 1, H);
  const data = ctx.getImageData(0, 0, 1, H).data;
  const band = (i) => [i & 255, (i >> 8) & 255, 64];
  let bad = 0, firstBad = null, maxDrift = 0, backwards = 0, prev = -1;
  for (let y = 0; y < H; y++) {
    const p = y * 4;
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const expected = Math.min(cssHeight - 1, Math.floor(y / dpr));
    let match = -1;
    // A row on a band edge may round to the neighbouring band; a real seam is many bands away.
    for (const candidate of [expected, expected - 1, expected + 1]) {
      if (candidate < 0 || candidate > cssHeight - 1) continue;
      const [er, eg, eb] = band(candidate);
      if (Math.abs(r - er) <= 2 && Math.abs(g - eg) <= 2 && Math.abs(b - eb) <= 2) { match = candidate; break; }
    }
    if (match < 0) {
      bad += 1;
      if (!firstBad) firstBad = { y, r, g, b, expected };
    } else {
      maxDrift = Math.max(maxDrift, Math.abs(match - expected));
      if (match < prev - 1) backwards += 1;
      prev = match;
    }
  }
  const small = new OffscreenCanvas(1200, Math.max(1, Math.round((1200 * H) / W)));
  small.getContext("2d").drawImage(bitmap, 0, 0, small.width, small.height);
  const bytes = new Uint8Array(await (await small.convertToBlob({ type: "image/png" })).arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { W, H, bad, firstBad, maxDrift, backwards, small: btoa(binary) };
};
</script>`);

// Ask the same expression the worker uses. In software-GPU mode it must answer 8192, so the tiling
// below is driven by a cap this test sets, not by the card in this computer.
async function probedCap(): Promise<number | null> {
  const id = await createTarget("about:blank");
  const probe = new DevToolsTransport(new Map([[4, await targetSocket(id)]]));
  await probe.attach(4);
  const result = await probe.send<{ result: { value?: number } }>(4, "Runtime.evaluate", {
    expression: MAX_TEXTURE_SIZE_EXPRESSION,
    returnByValue: true,
  });
  await probe.detach(4);
  await socket.send("Target.closeTarget", { targetId: id });
  return typeof result.result.value === "number" ? result.result.value : null;
}

if (softGl) {
  const cap = await probedCap();
  check("the software GPU reports an 8192 px texture cap", cap === 8192, `${cap ?? "no WebGL"} px`);
  if (cap !== 8192) {
    console.log("The software GPU did not report 8192 px; stop here rather than pretend.");
  }
}

const verifyServer = Bun.serve({
  port: 0,
  fetch(request) {
    const name = new URL(request.url).pathname.replace(/^\//, "");
    if (!/^[\w.-]+$/.test(name)) return new Response("bad name", { status: 400 });
    const file = Bun.file(join(OUT, name));
    return file.size > 0 ? new Response(file) : new Response("not found", { status: 404 });
  },
});
const verifyId = await createTarget(`http://127.0.0.1:${verifyServer.port}/verify.html`);
const verifyTransport = new DevToolsTransport(new Map([[3, await targetSocket(verifyId)]]));
await verifyTransport.attach(3);
const verifyEval = evaluator(verifyTransport, 3);

interface Result {
  W: number;
  H: number;
  bad: number;
  firstBad: { y: number; r: number; g: number; b: number; expected: number } | null;
  maxDrift: number;
  backwards: number;
  small: string;
}

/** Checks every row of one capture and writes its downscaled copy for a look. */
async function verify(name: string, file: string, dpr: number, expectedW: number, expectedH: number, cssHeight: number): Promise<void> {
  const size = await pngSize(file);
  check(`${name} size is exact`, size.width === expectedW && size.height === expectedH, `${size.width}×${size.height}`);
  const result = await verifyEval<Result>(`return __check(${JSON.stringify(file.split(/[\\\\/]/).pop())}, ${dpr}, ${cssHeight});`);
  check(`${name} has no repeated or missing band`, result.bad === 0, result.bad === 0
    ? `${result.H} rows checked, drift ≤ ${result.maxDrift} band`
    : `${result.bad} bad rows, first at y=${result.firstBad?.y} (got ${result.firstBad?.r},${result.firstBad?.g},${result.firstBad?.b}, expected band ${result.firstBad?.expected})`);
  check(`${name} never goes backwards`, result.backwards === 0, `${result.backwards} backward steps`);
  const small = join(OUT, `${name.replace(/[^\w]+/g, "-")}-small.png`);
  await writeFile(small, Buffer.from(result.small, "base64"));
  console.log(`  ${name}: ${result.W}×${result.H}, ${result.bad} bad rows, drift ≤ ${result.maxDrift}, small copy ${small}`);
}

const reference = await capture(1366, 768, 1);
if (reference) await verify("reference 1x", reference, 1, 1366, 768, 768);
const six = await capture(1366, 768, 6);
if (six) await verify("6x", six, 6, 8196, 4608, 768);
if (softGl) {
  const logs = await popupEval<Array<{ message: string }>>("return __bands.logs();");
  const matches = logs
    .map((entry) => /captured in (\d+) tiles/.exec(entry.message))
    .filter((match): match is RegExpExecArray => match !== null);
  const tiled = matches[matches.length - 1];
  check("6× at an 8192 px cap is stitched from at least two tiles", tiled !== undefined && Number(tiled[1]) >= 2,
    tiled ? `${tiled[1]} tiles` : "no tile log");
}
if (!softGl) {
  const columns = await capture(3000, 768, 6);
  if (columns) await verify("6x columns", columns, 6, 18000, 4608, 768);
  const rows = await capture(1366, 3000, 6);
  if (rows) await verify("6x rows", rows, 6, 8196, 18000, 3000);
}
const max = await capture(1366, 768, 15.5);
if (max) await verify("max 15.5x", max, 15.5, 21173, 11904, 768);

const failed = checks.filter((c) => !c.pass);
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed.`);
console.log(`Downscaled copies are in ${OUT}`);

await transport.detach(2);
await verifyTransport.detach(3);
await socket.close();
stop();
server.stop();
verifyServer.stop();
await clearProfile(profile);
process.exit(failed.length === 0 ? 0 : 1);
