import { en } from "../i18n/en";
import { chromeTransport, watchTabNavigation } from "../capture/chrome-transport";
import { DEFAULT_TIMEOUTS, type CaptureEnv } from "../capture/capture-controller";
import { saveImage, saveStreamedImage } from "../capture/download";
import { clearPickerArtifacts } from "../capture/effects";
import { clearStaleHoverMarks } from "../capture/hover-state";
import { PROTOCOL_VERSION, type CommandSender } from "../capture/debugger-session";
import { createLogger } from "../shared/log";
import { capsForDevice, capsForFormat, deviceMemory } from "../shared/caps";
import { detectCaps } from "../shared/hardware";
import { createSessionLogSink, readJob, writeJob } from "../shared/job-store";
import { chromeKv } from "../shared/kv";
import { rememberPageHeight } from "../shared/page-height";
import { notifyFailure, notifyLargeStart } from "../shared/notify";
import { LIMITS, assessOutput } from "../validation/dimensions";
import type { CaptureMode, JobState } from "../shared/types";
import { DEFAULT_PREFS, captureOptionsFromPrefs, loadPrefs } from "../settings/settings-store";
import { createBackground } from "./background-core";

const session = chromeKv((chrome.storage.session ?? chrome.storage.local) as chrome.storage.StorageArea);
const local = chromeKv(chrome.storage.local);
const log = createLogger(createSessionLogSink(session));
// One detection per worker start. The fallback keeps captures working if an API is blocked.
const capsReady = detectCaps().catch(() => capsForDevice(deviceMemory()));

const env: CaptureEnv = {
  transport: chromeTransport,
  async getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true, windowType: "normal" });
    return tab ? { id: tab.id, url: tab.url, title: tab.title } : undefined;
  },
  watchNavigation: watchTabNavigation,
  setZoom: (tabId, factor) => chrome.tabs.setZoom(tabId, factor),
  saveImage,
  saveStreamedImage,
  rememberPageHeight: (tabId, width, height, url) => {
    void rememberPageHeight(session, tabId, width, height, url).catch(() => undefined);
  },
  // createBackground replaces this with the function that owns the in-memory job record.
  report: () => undefined,
  log,
  now: () => new Date(),
  timeouts: DEFAULT_TIMEOUTS,
  // The side cap is replaced by the page's GPU answer once the debugger is attached; this RAM
  // and tile budget is what limits the stitched picture.
  caps: capsReady,
};

const controller = createBackground({
  session,
  env,
  keepalive: () => chrome.runtime.getPlatformInfo(),
  recover: async (job) => {
    const tabId = job.tabId;
    if (typeof tabId !== "number") return;
    const targets = await chromeTransport.listTargets().catch(() => []);
    if (targets.some((t) => t.tabId === tabId && t.attached)) {
      await chromeTransport.detach(tabId).catch(() => undefined);
    }
    // Detaching alone leaves an injected picker overlay (and its input-blocking listeners) in the
    // page. Re-attach briefly to run the same cleanup expression, then detach again.
    try {
      await chromeTransport.attach(tabId, PROTOCOL_VERSION);
      const sender: CommandSender = {
        send: (method, params) => chromeTransport.send(tabId, method, params),
      };
      await clearPickerArtifacts(sender);
      // Interrupted picks can also leave hover markers behind; they are inert but must not linger.
      await clearStaleHoverMarks(sender);
    } catch {
      // Best effort: the tab may have navigated or closed.
    }
    await chromeTransport.detach(tabId).catch(() => undefined);
  },
});

/**
 * Keyboard shortcuts capture without opening the popup. The saved options are used, with the mode
 * of the pressed command; a restricted page or a busy worker is reported as a notification, because
 * there is no popup to show it in. Chrome cannot rebind a shortcut in code: the shortcuts page does it.
 */
const COMMAND_MODES: Record<string, CaptureMode | undefined> = {
  "capture-visible": "viewport",
  "capture-fullpage": "fullpage",
  "capture-region": "region",
  "capture-element": "element",
  // The saved mode, so a command with no mode of its own still starts a capture.
  "capture-last": undefined,
};

async function runCommand(command: string): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(COMMAND_MODES, command)) return;
  const mode = COMMAND_MODES[command];
  const prefs = await loadPrefs(local).catch(() => DEFAULT_PREFS);
  // Pressing the shortcut is the user's own confirmation, so a large capture starts instead of
  // asking for a second press: with no popup open the "press the button again" prompt could
  // never be answered, and the job would be left waiting for good.
  const options = captureOptionsFromPrefs(prefs, mode ?? prefs.mode, true);
  // A large capture started by a key would otherwise run with no warning at all, because the
  // popup is not open. One system notification carries the time-and-memory warning.
  const estimateHeight = options.mode === "fullpage" ? LIMITS.fullPageEstimateHeight : options.height;
  // The same budget the capture will use, so the warning and the real gate agree.
  const assessment = assessOutput(options.width, estimateHeight, options.dpr, capsForFormat(await capsReady, options.format, options.extreme));
  if (assessment.verdict === "confirm") await notifyLargeStart(assessment.pixels);
  // A shortcut has no popup, so the browser's modal Save As dialog would open out of nowhere and
  // hold the whole capture, its debugger session and its offscreen helper until it was answered;
  // pressing the key again only piled up more windows. A shortcut saves straight to Downloads
  // instead, and the notification says where the file went.
  options.saveAs = false;
  const active = await env.getActiveTab();
  const tab = typeof active?.id === "number"
    ? { id: active.id, url: active.url, title: active.title }
    : undefined;
  const started = await controller
    .start(options, tab)
    .catch(() => ({ ok: false as const, code: "UNKNOWN" as const }));
  if (started.ok) return;
  log.warn(en.logs.commandFailed(started.code));
  await notifyFailure(started.code);
}

chrome.commands.onCommand.addListener((command) => {
  void runCommand(command);
});

/** The browser detached the debugger. Forget the tab so recovery never acts on a session that is no longer ours. */
chromeTransport.onDetach((tabId, reason) => {
  void (async () => {
    const job = await readJob(session).catch(() => null);
    if (!job || job.tabId !== tabId) return;
    log.warn(en.logs.browserDetached(reason));
    const next: JobState = { ...job, tabId: undefined, updatedAt: Date.now() };
    await writeJob(session, next).catch(() => undefined);
  })();
});
