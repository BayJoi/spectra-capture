/**
 * REAL-BROWSER TEST for the two large-file paths:
 *  - Squoosh compression uses the bundled OxiPNG and MozJPEG codecs (smaller PNG/JPEG).
 *  - Max PNG writes a 32,767 × 8,193 picture (268.46 MP, past Chromium's 268.43 MP canvas area)
 *    through the streaming PNG writer to OPFS and saves it with chrome.downloads.
 *
 *   CHROME_PATH="/path/to/chromium" bun development/tests/e2e/streaming-squoosh.e2e.ts
 */
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS } from "../../../src/settings/settings-store";
import { DevToolsTransport, clearProfile, createChecks, launchBrowser, serveFolder, tempProfile } from "./devtools";
import { registerFolder } from "../browser-cleanup";

const binary = process.env.CHROME_PATH;
if (!binary) {
  console.log("SKIPPED: set CHROME_PATH to a Chromium-based browser binary.");
  process.exit(0);
}

const DIST = (process.env.SPECTRA_DIST ?? join(import.meta.dir, "../../../dist")).replace(/\\/g, "/");
const FIXTURES = join(import.meta.dir, "../fixtures");
const OUT = join(tmpdir(), `spectra-streaming-${process.pid}`);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
registerFolder(OUT);
const server = serveFolder(FIXTURES, "/normal-page.html");
const base = `http://127.0.0.1:${server.port}`;
const { checks, check } = createChecks();
const profile = tempProfile("streaming");
const port = 9600 + Math.floor(Math.random() * 200);
const { browser: socket, stop } = await launchBrowser(binary, port, profile, [
  `--disable-extensions-except=${DIST}`,
  `--load-extension=${DIST}`,
]);

async function targetSocket(targetId: string): Promise<string> {
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>;
  const found = list.find((t) => t.id === targetId);
  if (!found) throw new Error(`no socket for ${targetId}`);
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
if (!extensionId) throw new Error("the extension service worker did not start");
await socket.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: OUT });
const pageId = await createTarget(`${base}/normal-page.html`);
const popupId = await createTarget(`chrome-extension://${extensionId}/popup.html`);
const transport = new DevToolsTransport(new Map([[1, await targetSocket(pageId)], [2, await targetSocket(popupId)]]));
await transport.attach(2);
const send = <T>(method: string, params: Record<string, unknown> = {}) => transport.send<T>(2, method, params);
await send("Page.enable");
await send("Runtime.enable");
const popupEval = <T>(body: string): Promise<T> => transport.send<{ result: { value?: string; description?: string } }>(2, "Runtime.evaluate", {
  expression: `Promise.resolve((() => { ${body} })()).then((value) => JSON.stringify(value))`,
  returnByValue: true,
  awaitPromise: true,
}).then((r) => {
  if (r.result.value === undefined) throw new Error(`script failed: ${r.result.description ?? body.trim().slice(0, 80)}`);
  return JSON.parse(r.result.value) as T;
});
async function waitPopup(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await popupEval<boolean>("return document.documentElement?.dataset.ready === 'true' && !!document.getElementById('capture');")) return;
    await Bun.sleep(100);
  }
  throw new Error("the popup did not load");
}
await waitPopup();
const setPrefs = async (patch: Record<string, unknown>): Promise<void> => {
  // Let the popup's own 300 ms preferences save finish first; otherwise its pagehide flush can
  // overwrite the values written here during the reload.
  await Bun.sleep(450);
  await popupEval(`return chrome.storage.local.set({ prefs: ${JSON.stringify({ ...DEFAULT_PREFS, saveAs: false, folderOn: false, notifications: false, ...patch })} }).then(() => null);`);
  await send("Page.reload");
  const wantSquoosh = Boolean(patch.squoosh);
  const wantExtreme = Boolean(patch.extreme);
  let applied = false;
  for (let i = 0; i < 100; i++) {
    try {
      const state = await popupEval<{ ready: boolean; squoosh: boolean; extreme: boolean }>(
        "return { ready: document.documentElement?.dataset.ready === 'true', squoosh: document.getElementById('squoosh')?.checked === true, extreme: document.getElementById('extreme')?.checked === true };");
      if (state.ready && state.squoosh === wantSquoosh && state.extreme === wantExtreme) { applied = true; break; }
    } catch { /* the old document is going away */ }
    await Bun.sleep(100);
  }
  if (!applied) throw new Error("the popup did not reload the new preferences");
  await send("Target.activateTarget", { targetId: pageId });
};
const setForm = async (width: number, height: number, format: string, quality: number): Promise<void> => {
  await popupEval(`return (() => {
    const put = (id, value) => { const node = document.getElementById(id); node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })); };
    const radio = document.querySelector('#mode input[value="viewport"]'); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true }));
    put('ratio', 'free'); put('width', '${width}'); put('height', '${height}'); put('dpr', '1'); put('format', '${format}'); put('quality', '${quality}');
    return null;
  })();`);
  await Bun.sleep(200);
};
async function capture(label: string, allowConfirm: boolean): Promise<{ file: string | null; confirmSeen: boolean; logs: Array<{ level: string; message: string }> }> {
  const before = new Set(await readdir(OUT));
  const previous = (await popupEval<{ jobId?: string } | null>("return chrome.storage.session.get('job').then((s) => s.job ?? null);"))?.jobId ?? null;
  await popupEval("document.getElementById('capture').click(); return null;");
  const wait = async (after: string | null) => {
    for (let i = 0; i < 1800; i++) {
      const job = await popupEval<{ status?: string; jobId?: string; code?: string } | null>("return chrome.storage.session.get('job').then((s) => s.job ?? null);");
      if (job && job.jobId !== after && (job.status === "needs-confirm" || job.status === "failed" || job.status === "done")) return job;
      await Bun.sleep(100);
    }
    return null;
  };
  let job = await wait(previous);
  let confirmSeen = false;
  if (allowConfirm && job?.status === "needs-confirm") {
    confirmSeen = true;
    for (let i = 0; i < 60; i++) {
      const text = await popupEval<string>("return document.getElementById('capture-label').textContent;");
      if (text === "Confirm large capture") break;
      await Bun.sleep(100);
    }
    await popupEval("document.getElementById('capture').click(); return null;");
    job = await wait(job.jobId ?? null);
  }
  const logs = await popupEval<Array<{ level: string; message: string }>>("return chrome.storage.session.get('logs').then((s) => Array.isArray(s.logs) ? s.logs : []);");
  check(`${label} finishes`, job?.status === "done", `${label}: ${job?.status ?? "no job"} ${job?.code ?? ""}`);
  let file: string | null = null;
  if (job?.status === "done") {
    for (let i = 0; i < 100; i++) {
      const name = (await readdir(OUT)).find((n) => !before.has(n));
      if (name) { file = join(OUT, name); break; }
      await Bun.sleep(100);
    }
    check(`${label} writes a file`, file !== null, file ?? "no new file");
  }
  return { file, confirmSeen, logs };
}

try {
  await setPrefs({ squoosh: false, extreme: false });
  await setForm(800, 600, "png", 92);
  const plainPng = await capture("plain PNG", false);
  await setPrefs({ squoosh: false, extreme: false });
  await setForm(800, 600, "jpeg", 80);
  const plainJpeg = await capture("plain JPEG", false);

  await setPrefs({ squoosh: true, extreme: false });
  await setForm(800, 600, "png", 92);
  const squooshPng = await capture("Squoosh PNG", false);
  await setPrefs({ squoosh: true, extreme: false });
  await setForm(800, 600, "jpeg", 80);
  const squooshJpeg = await capture("Squoosh JPEG", false);

  if (plainPng.file && squooshPng.file) {
    const before = (await readFile(plainPng.file)).length;
    const afterBytes = await readFile(squooshPng.file);
    const after = afterBytes.length;
    check("Squoosh OxiPNG makes the PNG smaller", after < before && afterBytes.subarray(0, 4).toString("hex") === "89504e47", `${before} → ${after} bytes`);
    check("Squoosh PNG is logged", squooshPng.logs.some((l) => /Squoosh OxiPNG reduced/.test(l.message)), squooshPng.logs.map((l) => l.message).join(" | "));
  }
  if (plainJpeg.file && squooshJpeg.file) {
    const before = (await readFile(plainJpeg.file)).length;
    const afterBytes = await readFile(squooshJpeg.file);
    const after = afterBytes.length;
    let progressive = false;
    for (let i = 2; i + 1 < afterBytes.length; i++) {
      if (afterBytes[i] === 0xff && afterBytes[i + 1] === 0xc2) progressive = true;
    }
    check("Squoosh MozJPEG makes a smaller progressive JPEG", after < before && progressive && afterBytes[0] === 0xff && afterBytes[1] === 0xd8, `${before} → ${after} bytes, progressive=${progressive}`);
  }

  await setPrefs({ squoosh: false, extreme: true });
  await setForm(32_767, 8_193, "png", 92);
  const streamed = await capture("Max PNG 32,767 × 8,193", true);
  check("Max PNG asks for confirmation before the huge capture", streamed.confirmSeen, `confirmSeen=${streamed.confirmSeen}`);
  if (streamed.file) {
    const bytes = await readFile(streamed.file);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    check("Max PNG saves 32,767 × 8,193 (268.46 MP, past the canvas area cap)",
      width === 32_767 && height === 8_193 && width * height > 268_435_456, `${width} × ${height} = ${width * height} px, ${bytes.length} bytes`);
    check("streaming PNG is logged", streamed.logs.some((l) => /streaming file/.test(l.message)),
      streamed.logs.filter((l) => /streaming|captured/i.test(l.message)).map((l) => l.message).join(" | "));
  }
  const allLogs = await popupEval<Array<{ level: string; message: string }>>("return chrome.storage.session.get('logs').then((s) => Array.isArray(s.logs) ? s.logs : []);");
  check("no capture error was logged", allLogs.every((l) => l.level !== "error"), allLogs.filter((l) => l.level === "error").map((l) => l.message).join("; ") || "none");
} finally {
  await transport.detach(2).catch(() => undefined);
  try { await socket.close(); } catch { /* already gone */ }
  stop();
  server.stop();
  await clearProfile(profile);
  await clearProfile(OUT);
}

const failed = checks.filter((c) => !c.pass);
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed.`);
process.exit(failed.length === 0 ? 0 : 1);
