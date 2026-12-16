/**
 * MEASUREMENT: how large a picture the real extension can actually make on this machine.
 *
 * It loads the built extension into a real Chromium, drives the real popup, and reads each saved
 * PNG's exact size and byte count. Four cases: the agreed 6× baseline, the computed maximum on this
 * machine, a page wider than one screenshot (columns), and a tall page at a density above 1×.
 *
 *   CHROME_PATH="/path/to/chromium" bun development/tests/e2e/density.e2e.ts
 *
 * The files go to the system temp folder and are removed at the end. Set DENSITY_CASES=max to run
 * only the computed maximum, or a comma list such as "6x,wide" to pick cases. The "fourgb" case
 * captures the top density a 4 GB machine is offered (390 × 844 at 12×).
 */
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS } from "../../../src/settings/settings-store";
import { capsForDevice } from "../../../src/shared/caps";
import { allowedDprs } from "../../../src/validation/dimensions";
import { DevToolsTransport, clearProfile, createChecks, launchBrowser, serveFolder, tempProfile } from "./devtools";
import { registerFolder } from "../browser-cleanup";

const binary = process.env.CHROME_PATH;
if (!binary) {
  console.log("SKIPPED: set CHROME_PATH to a Chromium-based browser binary.");
  process.exit(0);
}

const DIST = (process.env.SPECTRA_DIST ?? join(import.meta.dir, "../../../dist")).replace(/\\/g, "/");
const FIXTURES = join(import.meta.dir, "../fixtures");
const OUT = join(process.env.TMPDIR ?? process.env.TEMP ?? tmpdir(), `spectra-density-${process.pid}`);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
// A failed or interrupted run must not leave its downloads and profile behind.
registerFolder(OUT);

const server = serveFolder(FIXTURES, "/normal-page.html");
const base = `http://127.0.0.1:${server.port}`;
const { checks, check } = createChecks();
const profile = tempProfile("density");
const port = 9400 + Math.floor(Math.random() * 200);
const gpu = process.env.SPECTRA_GPU === "1";
const { browser: socket, stop } = await launchBrowser(binary, port, profile, [
  `--disable-extensions-except=${DIST}`,
  `--load-extension=${DIST}`,
], { gpu });
console.log(`rasterisation: ${gpu ? "GPU" : "software (--disable-gpu)"}`);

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

const pageId = await createTarget(`${base}/normal-page.html`);
const longId = await createTarget(`${base}/long-page.html`);
const popupId = await createTarget(`chrome-extension://${extensionId}/popup.html`);
const transport = new DevToolsTransport(new Map([
  [1, await targetSocket(pageId)],
  [2, await targetSocket(popupId)],
  [3, await targetSocket(longId)],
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
      expression: "document.readyState === 'complete' && document.documentElement?.dataset.ready === 'true' && !!document.getElementById('capture')",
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
// readyState is still "complete" for the old document for a moment, so give the reload time.
await Bun.sleep(800);
await waitForPopup();
// A large capture needs its confirmation press; the job record says when.
const helper = await popupEval<string>(`window.__density = {
  set: (mode, width, height) => {
    const put = (id, value) => {
      const node = document.getElementById(id);
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    // A locked ratio would rewrite the other field, so the size is set independently.
    const ratio = document.getElementById('ratio');
    ratio.value = 'free';
    ratio.dispatchEvent(new Event('change', { bubbles: true }));
    const radio = document.querySelector('#mode input[value="' + mode + '"]');
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    put('width', String(width));
    put('height', String(height));
    return null;
  },
  densities: () => Array.from(document.getElementById('dpr').options)
    .filter((option) => !option.disabled).map((option) => Number(option.value)).sort((a, b) => a - b),
  pick: (want) => {
    const select = document.getElementById('dpr');
    select.value = String(want);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return select.value;
  },
  go: () => { document.getElementById('capture').click(); return null; },
  job: () => chrome.storage.session.get('job').then((s) => s.job ?? null),
}; return typeof __density;`);
check("the measurement helpers are installed in the popup", helper === "object", String(helper));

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

interface Row {
  name: string;
  expected: string;
  actual: string;
  pngBytes: number;
  base64Bytes: number;
  ms: number;
  tiles: number | null;
}

const rows: Row[] = [];

/** One capture: sets size and mode, picks a density, presses until the job stops. `expectCssHeight`
 * is the page height a Full-page capture must really save (the form height is only the screen). */
async function run(name: string, page: number, mode: string, width: number, height: number, want: number | "max", expectCssHeight?: number): Promise<void> {
  await socket.send("Target.activateTarget", { targetId: page === 3 ? longId : pageId });
  await popupEval(`return __density.set('${mode}', ${width}, ${height});`);
  await Bun.sleep(250);
  const allowed = await popupEval<number[]>(`return __density.densities();`);
  const dpr = want === "max"
    ? allowed[allowed.length - 1] ?? 1
    : allowed.includes(want)
      ? want
      : [...allowed].reverse().find((value) => value <= want) ?? allowed[allowed.length - 1] ?? 1;
  const picked = await popupEval<string>(`return __density.pick(${dpr});`);
  console.log(`  ${name}: density ${picked} (allowed ${allowed.join(", ")})`);

  const known = new Set(await readdir(OUT));
  // Start each case with an empty console, so its tile count comes from its own job.
  await popupEval("return chrome.storage.session.set({ logs: [] }).then(() => null);");
  // The previous job stays "done" until the next one starts, so wait for a new job id.
  const previous = (await popupEval<{ jobId?: string } | null>("return __density.job();"))?.jobId;
  const started = Date.now();
  await popupEval(`return __density.go();`);
  let job = await waitForStop(previous);
  if (!job) {
    const problem = await popupEval<string>("return document.getElementById('field-error').textContent || 'no message';").catch(() => "eval failed");
    console.log(`  ${name}: no job started — popup says: ${problem}`);
  }
  console.log(`  ${name}: first press -> ${job?.status ?? "no job"}`);
  if (job?.status === "needs-confirm") {
    // The popup flips the button to "Confirm large capture" from its own storage listener; pressing
    // before that lands means the second request is not confirmed either.
    for (let wait = 0; wait < 40; wait++) {
      const label = await popupEval<string>("return document.getElementById('capture-label').textContent;");
      if (label === "Confirm large capture") break;
      await Bun.sleep(100);
    }
    console.log(`  ${name}: button says "${await popupEval<string>("return document.getElementById('capture-label').textContent;")}"`);
    await popupEval(`return __density.go();`);
    job = await waitForStop(job.jobId);
    console.log(`  ${name}: second press -> ${job?.status ?? "no job"}`);
  }
  const ms = Date.now() - started;
  check(`${name} finishes`, job?.status === "done", `${job?.status ?? "no job"}${job?.code ? ` (${job.code})` : ""} in ${ms} ms`);
  if (job?.status !== "done") {
    rows.push({ name, expected: "—", actual: `failed: ${job?.code ?? "unknown"}`, pngBytes: 0, base64Bytes: 0, ms, tiles: null });
    return;
  }
  const file = await downloadFile(known);
  const size = await pngSize(file);
  const bytes = (await stat(file)).size;
  const expectedW = Math.round(width * dpr);
  const expectedH = expectCssHeight !== undefined
    ? Math.round(expectCssHeight * dpr)
    : mode === "fullpage" ? null : Math.round(height * dpr);
  check(`${name} width is exact`, size.width === expectedW, `${size.width} vs ${expectedW}`);
  if (expectedH !== null) check(`${name} height is exact`, size.height === expectedH, `${size.height} vs ${expectedH}`);
  const logs = await popupEval<Array<{ message: string; level: string }>>(
    "return chrome.storage.session.get('logs').then((s) => Array.isArray(s.logs) ? s.logs : []);");
  const tiled = logs.map((entry) => /captured in (\d+) tiles/.exec(entry.message)).filter(Boolean).pop();
  const errors = logs.filter((entry) => entry.level === "error");
  check(`${name} logged no error`, errors.length === 0, errors.map((e) => e.message).join("; ") || "none");
  rows.push({
    name: `${width}×${height}@${dpr} ${mode}`,
    expected: expectedH ? `${expectedW}×${expectedH}` : `${expectedW} wide`,
    actual: `${size.width}×${size.height}`,
    pngBytes: bytes,
    base64Bytes: Math.ceil(bytes / 3) * 4,
    ms,
    tiles: tiled ? Number(tiled[1]) : expectedW * (expectedH ?? 0) > 64_000_000 ? 1 : null,
  });
  console.log(`  ${name}: ${size.width}×${size.height}, ${(bytes / 1e6).toFixed(1)} MB PNG, ${ms} ms`);
}

async function waitForStop(previousJobId?: string): Promise<{ status: string; code?: string; jobId?: string } | null> {
  const deadline = Date.now() + 300_000;
  let job: { status: string; code?: string; jobId?: string } | null = null;
  let sawJob = false;
  while (Date.now() < deadline) {
    if (!sawJob && Date.now() > deadline - 285_000) return null;
    job = await popupEval<{ status: string; code?: string; jobId?: string } | null>("return __density.job();");
    if (previousJobId !== undefined && job?.jobId === previousJobId) {
      await Bun.sleep(100);
      continue;
    }
    if (job) sawJob = true;
    if (job && job.status !== "running" && job.status !== "needs-confirm") break;
    if (job?.status === "needs-confirm") break;
    await Bun.sleep(300);
  }
  return job;
}

const only = (process.env.DENSITY_CASES ?? "").split(",").filter(Boolean);
const wants = (name: string) => only.length === 0 || only.includes(name);

// Case 1: the agreed baseline — 6× at 1366 × 768, one screenshot.
if (wants("6x")) await run("case 1: 6×", 1, "viewport", 1366, 768, 6);
// Case 6: wider than one screenshot at its density, so the grid needs columns.
if (wants("wide")) await run("case 6: wide", 1, "viewport", 3000, 200, 6);
// Case 7: a 12000 px page at 2×.
if (wants("full")) await run("case 7: full page", 3, "fullpage", 1440, 900, 2);
// Case 4: the computed maximum for this machine at 1366 × 768.
if (wants("max")) {
  const width = Number(process.env.CASE_W ?? 1366);
  const height = Number(process.env.CASE_H ?? 768);
  const dpr = process.env.CASE_DPR ? Number(process.env.CASE_DPR) : "max";
  await run("case 4: max", 1, "viewport", width, height, dpr);
}
// A phone viewport is limited by the machine, so its maximum is far past 16×.
if (wants("small")) await run("case 10: small", 1, "viewport", 390, 844, "max");
// A wide picture at the old 16K step, tiled now that the CSS size limit is 65 535 px.
if (wants("16k")) await run("case 11: 16K", 1, "viewport", 16384, 200, 1);
// The old 32,767 px side, kept as a tiled capture case.
if (wants("32k")) await run("case 12: 32K", 1, "viewport", 32767, 200, 1);
// Chromium's actual largest canvas side at 1×: 65 535 px wide.
if (wants("65k")) await run("case 13: 65K", 1, "viewport", 65535, 200, 1);
// A full page at 3× is 1 200 × 36 000 px: past the old 32,767 side, inside the 65,535 side.
if (wants("tall")) await run("case 14: tall 36K", 3, "fullpage", 400, 6000, 3, 12_000);
// Every density the menu offers at a small size is applied exactly, step by step.
if (wants("steps")) {
  await popupEval(`return __density.set('viewport', 800, 600);`);
  await Bun.sleep(350);
  const allowed = await popupEval<number[]>(`return __density.densities();`);
  for (const dpr of allowed.filter((value) => value <= 6)) {
    await run(`step ${dpr}×`, 1, "viewport", 800, 600, dpr);
  }
}
// The top density a 4 GB machine is offered must be a real capture too, not a menu-only promise.
if (wants("fourgb")) await run("4 GB top", 1, "viewport", 390, 844, 12);
// Full page at each low step: the saved height must be the page's own 12 000 px.
if (wants("stepsfull")) {
  for (const dpr of [1, 1.5, 2]) await run(`full step ${dpr}×`, 3, "fullpage", 1200, 900, dpr, 12_000);
}
// The menu matches what the popup knows: the estimate before a capture measures the page.
if (wants("menu")) {
  // Start from the estimate, even when an earlier case already measured this tab.
  await popupEval(`return chrome.storage.session.remove('pageHeight').then(() => null);`);
  await popupEval(`return __density.set('fullpage', 1200, 900);`);
  await Bun.sleep(600);
  const memory = await popupEval<number | undefined>(`return navigator.deviceMemory;`);
  const caps = capsForDevice(memory);
  const expected = allowedDprs(1200, 900, "fullpage", caps);
  const shown = await popupEval<number[]>(`return __density.densities();`);
  check("full page offers exactly the densities that fit its height estimate",
    shown.join(",") === expected.join(","),
    `showed ${shown.join(", ")}×; expected ${expected.join(", ")}×`);
}

// After one Full-page capture the popup uses the measured 12 000 px instead of the estimate.
if (wants("remembered")) {
  await run("memory 1×", 3, "fullpage", 1200, 900, 1, 12_000);
  await popupEval(`return __density.set('fullpage', 1200, 900);`);
  await Bun.sleep(1200);
  const memory = await popupEval<number | undefined>(`return navigator.deviceMemory;`);
  const caps = capsForDevice(memory);
  const measured = allowedDprs(1200, 900, "fullpage", caps, 12_000);
  const guessed = allowedDprs(1200, 900, "fullpage", caps, null);
  const shown = await popupEval<number[]>(`return __density.densities();`);
  check("the popup remembers the measured height after a Full-page capture",
    shown.join(",") === measured.join(",") && measured.join(",") !== guessed.join(","),
    `showed ${shown.join(", ")}×; measured ${measured.join(", ")}×; estimate ${guessed.join(", ")}×`);
  // Document height follows the width, so the 1200 px record must not answer for a 390 px page.
  await popupEval(`return __density.set('fullpage', 390, 844);`);
  await Bun.sleep(1200);
  const phone = await popupEval<number[]>(`return __density.densities();`);
  const phoneEstimate = allowedDprs(390, 844, "fullpage", caps, null);
  const phoneMeasured = allowedDprs(390, 844, "fullpage", caps, 12_000);
  check("a 390 px full page ignores the height measured at 1200 px",
    phone.join(",") === phoneEstimate.join(",") && phoneEstimate.join(",") !== phoneMeasured.join(","),
    `showed ${phone.join(", ")}×; estimate ${phoneEstimate.join(", ")}×; stale 1200 px height would allow ${phoneMeasured.join(", ")}×`);
}

const failed = checks.filter((c) => !c.pass);
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
console.log("\ncase                                   expected        actual          PNG MB   ms      tiles");
for (const row of rows) {
  console.log(`${row.name.replace(/^case \\d+: /, "").padEnd(38)} ${row.expected.padEnd(15)} ${row.actual.padEnd(15)} ${(row.pngBytes / 1e6).toFixed(1).padStart(6)}   ${String(row.ms).padStart(6)}  ${row.tiles ?? "?"}`);
}
const csv = ["case,expected,actual,png_bytes,base64_bytes,ms,tiles",
  ...rows.map((r) => `"${r.name}","${r.expected}","${r.actual}",${r.pngBytes},${r.base64Bytes},${r.ms},${r.tiles ?? ""}`)].join("\n");
await writeFile(join(OUT, "density.csv"), csv);

await transport.detach(2);
await socket.close();
stop();
server.stop();
// The measurement files are deleted after the numbers are printed, so nothing is left in temp.
await clearProfile(OUT);
await clearProfile(profile);
console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed.`);
process.exit(failed.length === 0 ? 0 : 1);
