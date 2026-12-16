import { en } from "../i18n/en";
import { el, onResize } from "../shared/dom";
import { chromeKv } from "../shared/kv";
import { PAGE_HEIGHT_KEY, documentUrl, readPageHeight } from "../shared/page-height";
import { JOB_KEY, LOGS_KEY, appendLogEntries, readJob } from "../shared/job-store";
import { createLogger, makeEntry, type Logger } from "../shared/log";
import type { StartRequest, StartResponse, TargetTab } from "../shared/messages";
import { classifyUrl, unsupportedErrorCode } from "../shared/urls";
import { DPR_LADDER, isDelay, isDpr, isFilenameStyle, type CaptureMode, type Dpr, type Delay, type JobState, type LogEntry, type Prefs, type SizePreset } from "../shared/types";
import { capsForDevice, capsForFormat, deviceMemory, needsStreamingPng, type Caps } from "../shared/caps";
import { detectMemoryGb } from "../shared/hardware";
import { DEFAULT_PREFS, PREFS_KEY, loadPrefs, resetPrefs, savePrefs } from "../settings/settings-store";
import { ALL_PRESETS, DEVICE_PRESETS, RESOLUTION_PRESETS, addSavedSize, monitorPreset, removeSavedSize } from "../settings/presets";
import { FREE, RATIOS, heightFor, isRatioId, ratioOfSize, widthFor } from "../validation/ratios";
import { buildFilename } from "../validation/filename";
import { assessOutput, densityHeight, densityMenu, limitReason, LIMITS, toMegapixels, validateCaptureOptions, validateRequest, type FieldKey } from "../validation/dimensions";
import { ConsolePanel } from "./console-panel";
import { createBackdrop, type Backdrop } from "./backdrop";
import { Dropdown } from "./dropdown";
import { attachRipples, cancelCountUp, countUp, placeThumb, pulse, scramble, setMotion } from "./motion";
import { hydrateButtons } from "../ui/button";
import { enrichMotion } from "../ui/motion-extra";

const local = chromeKv(chrome.storage.local);
const session = chromeKv(chrome.storage.session);

const presetSelect = el<HTMLSelectElement>("preset");
const widthInput = el<HTMLInputElement>("width");
const heightInput = el<HTMLInputElement>("height");
const swapButton = el<HTMLButtonElement>("swap");
const ratioSelect = el<HTMLSelectElement>("ratio");
const viewfinder = document.querySelector<HTMLElement>(".viewfinder")!;
const ratioShape = el<HTMLElement>("ratio-shape");
const estPx = el<HTMLElement>("est-px");
const estMp = el<HTMLElement>("est-mp");
const receiptValue = el<HTMLElement>("receipt-v");
const modeGroup = el<HTMLElement>("mode");
const modeInputs = document.querySelectorAll<HTMLInputElement>('input[name="mode"]');
const dprSelect = el<HTMLSelectElement>("dpr");
const dprHint = el<HTMLElement>("dpr-hint");
const formatSelect = el<HTMLSelectElement>("format");
const qualityInput = el<HTMLInputElement>("quality");
const warmUpBox = el<HTMLInputElement>("warm-up");
const motionBox = el<HTMLInputElement>("motion");
const squooshBox = el<HTMLInputElement>("squoosh");
const extremeBox = el<HTMLInputElement>("extreme");
const largeEditorBox = el<HTMLInputElement>("allow-large-editor");
const delaySelect = el<HTMLSelectElement>("delay");
const hideFixedBox = el<HTMLInputElement>("hide-fixed");
const saveAsBox = el<HTMLInputElement>("save-as");
const copyBox = el<HTMLInputElement>("copy-clipboard");
const annotateBox = el<HTMLInputElement>("annotate");
const notificationsBox = el<HTMLInputElement>("notifications");
const pickTimeoutBox = el<HTMLInputElement>("pick-timeout");
const paddingSelect = el<HTMLSelectElement>("padding");
const hideFixedAfterBox = el<HTMLInputElement>("hide-fixed-after");
const copyOnlyBox = el<HTMLInputElement>("copy-only");
const editorFormatBox = el<HTMLInputElement>("editor-format");
const nameStyleSelect = el<HTMLSelectElement>("name-style");
const namePrefixInput = el<HTMLInputElement>("name-prefix");
const folderOnBox = el<HTMLInputElement>("folder-on");
const folderInput = el<HTMLInputElement>("folder");
const namePreview = el<HTMLElement>("name-preview");
const shortcutList = el<HTMLElement>("shortcut-list");
const shortcutsOpenBtn = el<HTMLButtonElement>("shortcuts-open");
const shortcutsNote = el<HTMLElement>("shortcuts-note");
const saveSizeBtn = el<HTMLButtonElement>("save-size");
const deleteSizeBtn = el<HTMLButtonElement>("delete-size");
const resetBtn = el<HTMLButtonElement>("reset");
const captureBtn = el<HTMLButtonElement>("capture");
const captureLabel = el<HTMLElement>("capture-label");
const zoomWarning = el<HTMLElement>("zoom-warning");
const zoomWarningText = el<HTMLElement>("zoom-warning-text");
const captureWarning = el<HTMLElement>("capture-warning");
const captureWarningText = el<HTMLElement>("capture-warning-text");
const zoomResetBtn = el<HTMLButtonElement>("zoom-reset");
const fullPageHint = el<HTMLElement>("fullpage-hint");
const progressCells = Array.from(el("progress").children) as HTMLElement[];
const statusEl = el<HTMLElement>("status");
const statusText = el<HTMLElement>("status-text");
const statusLive = el<HTMLElement>("status-live");
const frame = el<HTMLElement>("frame");
const fieldError = el<HTMLElement>("field-error");
const title = el<HTMLElement>("title");
const helpLink = el<HTMLAnchorElement>("help-link");
const tabBar = document.querySelector<HTMLElement>(".tab-bar")!;
const tabs = [1, 2, 3, 4].map((n) => el<HTMLButtonElement>(`tab-${n}`));
const pages = [1, 2, 3, 4].map((n) => el(`page-${n}`));
// The Settings page is three short groups behind its own tab strip, so the options are found
// by name instead of by scrolling one long page.
const settingsTabs = [1, 2, 3].map((n) => el<HTMLButtonElement>(`set-tab-${n}`));
const settingsPanels = [1, 2, 3].map((n) => el(`set-panel-${n}`));
const settingsTabsGroup = el<HTMLElement>("settings-tabs");

const fieldNodes: Record<FieldKey, HTMLInputElement | HTMLSelectElement | null> = {
  width: widthInput,
  height: heightInput,
  dpr: dprSelect,
  mode: null,
  format: formatSelect,
  quality: qualityInput,
};

let prefs: Prefs = DEFAULT_PREFS;
/** What this machine can capture. Replaced once by the detected profile during init. */
let caps: Caps = capsForDevice(deviceMemory());
/** The dynamic "Monitor" preset, built once from window.screen when the popup opens. */
let monitorEntry: SizePreset | null = null;
/** The density the user actually chose. Kept separate from the displayed value, which may be
 * temporarily clamped to the highest valid one for the current size/mode. */
let desiredDpr: Dpr = DEFAULT_PREFS.dpr;
let job: JobState | null = null;
let swLogs: LogEntry[] = [];
let popupLogs: LogEntry[] = [];
let awaitingConfirm = false;
let confirmDismissed = false;
let currentPage = 1;
let settingsGroup = 1;
let lastStatus: JobState["status"] | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pendingSave = false;
/** The page the name preview is based on, read once on open. Never stored. */
let targetUrl = "";
let targetTitle = "";
/** The Full-page height the worker measured for this tab at this width. Null uses the estimate. */
let pageHeight: number | null = null;
/** The width `pageHeight` belongs to. A height measured at another width must not be used. */
let pageHeightWidth: number | null = null;
/** True while a height read is running, so a burst of changes probes only once. */
let measuringPage = false;
/** The tab whose remembered height the popup is using, so a navigation of that tab can drop it. */
let watchedTabId: number | null = null;
/** That tab's URL when the height was read. It is never stored; a hash change keeps the document. */
let watchedUrl = "";

const backdrop: Backdrop | null = createBackdrop(el<HTMLCanvasElement>("backdrop"));

const log: Logger = createLogger((level, message) => {
  popupLogs = appendLogEntries(popupLogs, makeEntry(level, message, "popup"));
  renderConsole();
});

const consolePanel = new ConsolePanel(el("page-4"), el("console-badge"), {
  onClear: () => {
    popupLogs = [];
    swLogs = [];
    void session.set({ [LOGS_KEY]: [] });
    renderConsole();
  },
  onCopy: (text) => {
    navigator.clipboard
      .writeText(text)
      .then(() => log.info(en.ui.copied))
      .catch(() => log.warn(en.ui.copyBlocked));
  },
});

/** Every select in the form gets the animated dropdown. The selects keep the values. */
const dropdowns = [presetSelect, ratioSelect, dprSelect, formatSelect, delaySelect, paddingSelect, nameStyleSelect]
  .map((select) => new Dropdown(select));
const refreshDropdowns = (): void => dropdowns.forEach((dropdown) => dropdown.refresh());

const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

function renderConsole(): void {
  consolePanel.render([...swLogs, ...popupLogs].sort((a, b) => a.time - b.time).slice(-400));
}

/** A whole number from a text field, or null while the text is not a valid number. */
function toInt(value: string): number | null {
  const text = value.trim();
  return /^\d+$/.test(text) ? Number(text) : null;
}

function currentMode(): CaptureMode {
  const value = [...modeInputs].find((input) => input.checked)?.value;
  return value === "fullpage" || value === "region" || value === "element" ? value : "viewport";
}

function currentDelay(): Delay {
  const value = Number(delaySelect.value);
  return isDelay(value) ? value : 0;
}

function currentDpr(): Dpr {
  const value = Number(dprSelect.value);
  return isDpr(value) ? value : prefs.dpr;
}

/** The raw form values, checked by the same validator the service worker uses. */
function readForm(): Record<string, unknown> {
  return {
    width: widthInput.value,
    height: heightInput.value,
    dpr: dprSelect.value,
    mode: currentMode(),
    format: formatSelect.value,
    quality: formatSelect.value === "jpeg" ? qualityInput.value : DEFAULT_PREFS.quality,
    warmUp: warmUpBox.checked,
    squoosh: squooshBox.checked,
    extreme: extremeBox.checked,
    confirmLarge: awaitingConfirm,
    delay: currentDelay(),
    hideFixed: hideFixedBox.checked,
    saveAs: saveAsBox.checked,
    copyToClipboard: copyBox.checked,
    annotate: annotateBox.checked,
    largeEditor: largeEditorBox.checked,
    // Picker motion is part of the main Motion switch (and reduced motion).
    overlayMotion: motionBox.checked && !reducedMotion(),
    pickTimeout: pickTimeoutBox.checked,
    padding: paddingSelect.value,
    hideFixedAfterFirstScreen: hideFixedBox.checked && hideFixedAfterBox.checked,
    // The two sub-options only mean something with Copy to clipboard on, so an unchecked
    // parent never leaves a half-applied copy or editor setting behind.
    copyOnly: copyBox.checked && copyOnlyBox.checked,
    editorFormatChoice: copyBox.checked && editorFormatBox.checked,
    filenameStyle: nameStyleSelect.value,
    filePrefix: namePrefixInput.value,
    folder: folderOnBox.checked ? folderInput.value : "",
  };
}

/** Preferences from the form. An invalid size keeps the last valid value. */
function snapshotPrefs(): Prefs {
  return {
    ...prefs,
    width: toInt(widthInput.value) ?? prefs.width,
    height: toInt(heightInput.value) ?? prefs.height,
    dpr: desiredDpr,
    mode: currentMode(),
    format: formatSelect.value === "jpeg" ? "jpeg" : "png",
    quality: toInt(qualityInput.value) ?? prefs.quality,
    warmUp: warmUpBox.checked,
    squoosh: squooshBox.checked,
    extreme: extremeBox.checked,
    motion: motionBox.checked,
    delay: currentDelay(),
    hideFixed: hideFixedBox.checked,
    saveAs: saveAsBox.checked,
    copyToClipboard: copyBox.checked,
    annotate: annotateBox.checked,
    largeEditor: largeEditorBox.checked,
    notifications: notificationsBox.checked,
    pickTimeout: pickTimeoutBox.checked,
    copyOnly: copyBox.checked && copyOnlyBox.checked,
    editorFormatChoice: copyBox.checked && editorFormatBox.checked,
    hideFixedAfterFirstScreen: hideFixedBox.checked && hideFixedAfterBox.checked,
    padding: toInt(paddingSelect.value) ?? prefs.padding,
    filenameStyle: isFilenameStyle(nameStyleSelect.value) ? nameStyleSelect.value : prefs.filenameStyle,
    filePrefix: namePrefixInput.value,
    folder: folderInput.value,
    folderOn: folderOnBox.checked,
  };
}

function markInvalid(fields: FieldKey[], message = ""): void {
  for (const [name, node] of Object.entries(fieldNodes) as Array<[FieldKey, HTMLElement | null]>) {
    if (!node) continue;
    const invalid = fields.includes(name);
    node.setAttribute("aria-invalid", String(invalid));
    if (invalid) node.setAttribute("aria-describedby", "field-error");
    else node.removeAttribute("aria-describedby");
  }
  fieldError.textContent = message;
}

/** Saves the form after a short pause. The pending change is also saved when the popup closes. */
function scheduleSave(): void {
  pendingSave = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 300);
}

function flushSave(): void {
  if (!pendingSave) return;
  pendingSave = false;
  clearTimeout(saveTimer);
  if (toInt(widthInput.value) === null || toInt(heightInput.value) === null) return;
  prefs = snapshotPrefs();
  void savePrefs(local, prefs);
}

function option(value: string, text: string): HTMLOptionElement {
  const node = document.createElement("option");
  node.value = value;
  node.textContent = text;
  return node;
}

/** All selectable presets, with the dynamic Monitor entry first so it wins any size collision. */
function allPresets(): SizePreset[] {
  return monitorEntry
    ? [monitorEntry, ...ALL_PRESETS, ...prefs.savedSizes]
    : [...ALL_PRESETS, ...prefs.savedSizes];
}

function renderPresetSelect(): void {
  const groups: Array<[string, readonly SizePreset[]]> = [
    [en.presets.monitorGroup, monitorEntry ? [monitorEntry] : []],
    [en.ui.devices, DEVICE_PRESETS],
    [en.ui.resolutions, RESOLUTION_PRESETS],
    [en.ui.savedSizes, prefs.savedSizes],
  ];
  presetSelect.replaceChildren(option("custom", en.ui.customSize));
  for (const [label, list] of groups) {
    if (list.length === 0) continue;
    const group = document.createElement("optgroup");
    group.label = label;
    for (const p of list) group.append(option(p.id, `${p.label} · ${p.width} × ${p.height} @${p.dpr}×`));
    presetSelect.append(group);
  }
  syncPresetSelect();
  // The native <select> is rebuilt here; refresh the custom dropdown's visible label with it.
  refreshDropdowns();
}

function renderRatioSelect(): void {
  ratioSelect.replaceChildren(option(FREE, en.ui.ratioFree), ...RATIOS.map((r) => option(r.id, r.id)));
}

/** Shows the preset that matches the current size and density, or "Custom size" when none does. */
function syncPresetSelect(): void {
  const w = toInt(widthInput.value);
  const h = toInt(heightInput.value);
  const dpr = currentDpr();
  const match = allPresets().find((p) => p.width === w && p.height === h && p.dpr === dpr);
  presetSelect.value = match?.id ?? "custom";
  deleteSizeBtn.disabled = !prefs.savedSizes.some((p) => p.id === presetSelect.value);
}

function onPresetChange(): void {
  const preset = allPresets().find((p) => p.id === presetSelect.value);
  if (!preset) return;
  widthInput.value = String(preset.width);
  heightInput.value = String(preset.height);
  dprSelect.value = String(preset.dpr);
  if (isDpr(preset.dpr)) desiredDpr = preset.dpr;
  prefs = { ...snapshotPrefs(), ratio: ratioOfSize(preset.width, preset.height) };
  ratioSelect.value = prefs.ratio;
  commit();
}

/** Picks a ratio. When one is set, the height follows the width (or the width follows the height). */
function applyRatio(id: string): void {
  if (id !== FREE && !isRatioId(id)) return;
  prefs = { ...prefs, ratio: id as Prefs["ratio"] };
  ratioSelect.value = id;
  if (id !== FREE) {
    const w = toInt(widthInput.value);
    const h = toInt(heightInput.value);
    if (w !== null) heightInput.value = String(heightFor(w, id));
    else if (h !== null) widthInput.value = String(widthFor(h, id));
  }
  pulse(viewfinder, "flash");
  commit();
}

/** With a ratio locked, typing a width sets the height, and typing a height sets the width. */
function onSizeInput(source: HTMLInputElement): void {
  const ratio = isRatioId(prefs.ratio) ? prefs.ratio : FREE;
  const value = toInt(source.value);
  if (ratio !== FREE && value !== null) {
    if (source === widthInput) heightInput.value = String(heightFor(value, ratio));
    else widthInput.value = String(widthFor(value, ratio));
  }
  renderAll();
}

/** Swaps width and height. A ratio that no longer fits becomes the ratio of the new shape, or Free. */
function onSwap(): void {
  const width = widthInput.value;
  widthInput.value = heightInput.value;
  heightInput.value = width;
  const w = toInt(widthInput.value);
  const h = toInt(heightInput.value);
  if (w !== null && h !== null) prefs = { ...prefs, ratio: ratioOfSize(w, h) };
  ratioSelect.value = prefs.ratio;
  pulse(swapButton, "spin");
  commit();
}

function currentFormat(): "png" | "jpeg" {
  return formatSelect.value === "jpeg" ? "jpeg" : "png";
}

/** Limits for the current format: Max PNG ignores the RAM budget and the canvas area cap. */
function activeCaps(): Caps {
  return capsForFormat(caps, currentFormat(), extremeBox.checked);
}

function renderDensity(): void {
  const w = toInt(widthInput.value);
  const h = toInt(heightInput.value) ?? 0;
  const mode = currentMode();
  const active = activeCaps();
  // The list follows the size: the ladder plus a computed top row such as "13.5× · Max".
  // Area and Element have no picked size yet, so their list uses the viewport as the upper bound.
  const menu = w === null ? null : densityMenu(w, h, mode, active, pageHeight);
  const choices = menu ? menu.choices : [...DPR_LADDER];
  const allowedList = menu ? menu.allowed : choices;
  const allowed = new Set<number>(allowedList);
  const highest = menu && allowedList.length > 0 ? allowedList[allowedList.length - 1]! : 1;
  const markMax = menu !== null && allowedList.length > 0;
  // Rebuild labels when either the ladder or its Max mark changes; a size with no fit has no Max.
  const signature = `${choices.join(",")}|${markMax ? highest : ""}`;
  if (dprSelect.dataset.choices !== signature) {
    dprSelect.dataset.choices = signature;
    dprSelect.replaceChildren(...choices.map((dpr) =>
      option(String(dpr), markMax && dpr === highest ? `${dpr}× · Max` : `${dpr}×`)));
  }
  const checkHeight = w === null ? 0 : densityHeight(h, mode, pageHeight);
  const pngCanLift = currentFormat() === "png" && !extremeBox.checked;
  for (const node of dprSelect.options) {
    const dpr = Number(node.value);
    node.disabled = !allowed.has(dpr);
    const block = node.disabled && w !== null ? assessOutput(w, checkHeight, dpr, active) : null;
    node.title = block && block.verdict === "reject"
      ? `${block.message}${pngCanLift ? ` ${en.ui.maxPngHint}` : ""}`
      : "";
  }
  // Show the user's chosen density whenever this size/mode allows it. If it does not, show the
  // highest valid one — but never overwrite `desiredDpr`, so switching back restores their choice.
  const shown = allowed.size === 0 ? 1 : allowed.has(desiredDpr) ? desiredDpr : highest;
  dprSelect.value = String(shown);
  // An Area or Element pick is bounded by the viewport, so its list and hint use that size.
  if (w === null) {
    dprHint.textContent = "";
    return;
  }
  const cause = limitReason(w, checkHeight, active);
  const causeText = cause === "side"
    ? en.ui.limitSide
    : cause === "area"
      ? en.ui.limitArea
      : en.ui.limitMemory(String(toMegapixels(active.maxPixels)));
  const lift = pngCanLift && cause !== "side" ? ` · ${en.ui.maxPngHint}` : "";
  if (allowed.size === 0) {
    // Not one option fits, so every density is greyed out. Say why instead of naming a highest one.
    dprHint.textContent = `${en.ui.densityNone(causeText)}${lift}`;
    return;
  }
  // Say when the shown value is not the one the user chose: the menu adjusted it to fit.
  dprHint.textContent = `${
    shown !== desiredDpr
      ? en.ui.densityAdjusted(String(desiredDpr), String(shown), causeText)
      : en.ui.maxDensity(String(highest), causeText)
  }${lift}`;
}

/** Draws the shape of the current size inside the viewfinder. */
function renderRatioShape(): void {
  const w = toInt(widthInput.value);
  const h = toInt(heightInput.value);
  if (!w || !h) return;
  const scale = 56 / Math.max(w, h);
  ratioShape.style.width = `${Math.round(w * scale)}px`;
  ratioShape.style.height = `${Math.round(h * scale)}px`;
}

function renderSizeInfo(): void {
  const checked = validateCaptureOptions(readForm());
  if (!checked.ok) {
    cancelCountUp(estMp);
    estPx.textContent = "";
    estMp.textContent = "";
    // Clear the animated value too: re-entering the same megapixel count must count up again
    // instead of being skipped (which would leave the readout blank).
    delete estMp.dataset.value;
    receiptValue.textContent = "";
    fullPageHint.hidden = true;
    return;
  }
  const o = checked.value;
  const format = o.format.toUpperCase();
  const dpr = `${o.dpr}×`;
  if (o.mode === "region" || o.mode === "element") {
    cancelCountUp(estMp);
    estPx.textContent = en.ui.selecting;
    estMp.textContent = "";
    delete estMp.dataset.value;
    fullPageHint.hidden = true;
    // An Area or Element pick is bounded by the current viewport, so show the same receipt shape
    // as Visible with the largest possible output instead of a bare format string.
    receiptValue.textContent = en.ui.receiptRegion(
      Math.round(o.width * o.dpr), Math.round(o.height * o.dpr), format, dpr,
    );
    return;
  }
  const active = activeCaps();
  if (o.mode === "fullpage") {
    const estimate = assessOutput(o.width, densityHeight(o.height, "fullpage", pageHeight), o.dpr, active);
    cancelCountUp(estMp);
    estPx.textContent = en.ui.estimateFull(Math.round(o.width * o.dpr));
    estMp.textContent = "";
    delete estMp.dataset.value;
    fullPageHint.textContent = en.ui.fullPageBudget(
      String(toMegapixels(estimate.pixels)),
      pageHeight === null ? undefined : String(pageHeight),
    );
    fullPageHint.hidden = false;
    receiptValue.textContent = en.ui.receiptFull(Math.round(o.width * o.dpr), format, dpr);
    return;
  }
  fullPageHint.hidden = true;
  const a = assessOutput(o.width, o.height, o.dpr, active);
  estPx.textContent = en.ui.estimateSize(a.outW, a.outH);
  receiptValue.textContent = en.ui.receipt(a.outW, a.outH, format, dpr);
  const mp = toMegapixels(a.pixels);
  if (estMp.dataset.value !== String(mp)) {
    estMp.dataset.value = String(mp);
    countUp(estMp, mp, " MP");
  }
}

/**
 * The time-and-memory warning for a large picture. It is information, not a gate: the capture
 * button still asks for one confirmation, and this line says what the wait can be.
 */
function renderCaptureWarning(): void {
  const checked = validateCaptureOptions(readForm());
  if (!checked.ok) {
    captureWarning.hidden = true;
    return;
  }
  const o = checked.value;
  const estimateHeight = densityHeight(o.height, o.mode, pageHeight);
  const assessment = assessOutput(o.width, estimateHeight, o.dpr, activeCaps());
  if (assessment.verdict !== "confirm") {
    captureWarning.hidden = true;
    return;
  }
  // Streaming PNG is slower than the canvas path and does not need the big memory the old warning
  // names, so it gets its own wording. The rates are deliberately conservative estimates.
  const streaming = o.format === "png" && needsStreamingPng(assessment.outW, assessment.outH, caps);
  const rate = streaming ? 5_000_000 : 10_000_000;
  // Measured on a fast desktop (development/tests/e2e/measure-capture.e2e.ts): about 55 MP/s for a
  // plain page, 10–14 MP/s for a photo-heavy page and about 5 MP/s for random noise, because PNG
  // rewriting, not the screenshot, is the slow part and it grows with the picture's detail. The
  // line gives the 10 MP/s time and twice that as the bound for a detailed page.
  const seconds = Math.max(3, Math.ceil(assessment.pixels / rate));
  const longest = streaming ? seconds * 3 : seconds * 2;
  captureWarningText.textContent = streaming
    ? en.ui.streamWarning(String(toMegapixels(assessment.pixels)), String(seconds), String(longest))
    : en.ui.largeWarning(String(toMegapixels(assessment.pixels)), String(seconds), String(longest));
  captureWarning.hidden = false;
}

/** Runs after any change to a size, density, mode or ratio. */
function renderAll(): void {
  renderDensity();
  renderRatioShape();
  renderSizeInfo();
  renderCaptureWarning();
  syncPresetSelect();
  syncSubOptions();
  renderNamePreview();
  refreshDropdowns();
  scheduleSave();
}

/** Runs when a field is committed (blur or change). Problems are explained in the Console. */
function commit(): void {
  if (job?.status === "needs-confirm") confirmDismissed = true;
  awaitingConfirm = false;
  const checked = validateRequest(readForm(), activeCaps(), pageHeight);
  if (checked.ok) {
    markInvalid([]);
  } else {
    markInvalid(checked.fields, checked.message);
    log.warn(checked.message);
  }
  renderAll();
  renderJob();
  // Full page depends on a height the user cannot type, so the real one is read again.
  void measurePageHeight();
}

function onModeChange(): void {
  placeThumb(modeGroup);
  pulse(modeGroup, "squish");
  commit();
}

function applyPrefs(p: Prefs): void {
  widthInput.value = String(p.width);
  heightInput.value = String(p.height);
  formatSelect.value = p.format;
  qualityInput.value = String(p.quality);
  warmUpBox.checked = p.warmUp;
  squooshBox.checked = p.squoosh;
  extremeBox.checked = p.extreme;
  largeEditorBox.checked = p.largeEditor;
  motionBox.checked = p.motion;
  delaySelect.value = String(isDelay(p.delay) ? p.delay : 0);
  hideFixedBox.checked = p.hideFixed;
  saveAsBox.checked = p.saveAs;
  copyBox.checked = p.copyToClipboard;
  annotateBox.checked = p.annotate;
  notificationsBox.checked = p.notifications;
  pickTimeoutBox.checked = p.pickTimeout;
  paddingSelect.value = String(p.padding);
  hideFixedAfterBox.checked = p.hideFixedAfterFirstScreen;
  copyOnlyBox.checked = p.copyOnly;
  editorFormatBox.checked = p.editorFormatChoice;
  namePrefixInput.value = p.filePrefix;
  folderOnBox.checked = p.folderOn;
  folderInput.value = p.folder;
  for (const input of modeInputs) input.checked = input.value === p.mode;
  ratioSelect.value = isRatioId(p.ratio) ? p.ratio : FREE;
  desiredDpr = isDpr(p.dpr) ? p.dpr : DEFAULT_PREFS.dpr;
  dprSelect.value = String(desiredDpr);
  renderPresetSelect();
  renderNameStyleSelect();
  renderAll();
  markInvalid([]);
  placeThumb(modeGroup);
}

function applyMotion(on: boolean): void {
  const enabled = on && !reducedMotion();
  setMotion(enabled);
  backdrop?.setAnimated(enabled);
}

/** Shows which sub-options are usable: none without its parent option. */
function syncSubOptions(): void {
  hideFixedAfterBox.disabled = !hideFixedBox.checked;
  copyOnlyBox.disabled = !copyBox.checked;
  editorFormatBox.disabled = !copyBox.checked;
  folderInput.disabled = !folderOnBox.checked;
  // Max PNG is a PNG-only option; switching to JPEG leaves the stored choice alone but inactive.
  extremeBox.disabled = currentFormat() !== "png";
  qualityInput.disabled = currentFormat() !== "jpeg";
}

function renderNameStyleSelect(): void {
  const styles: Array<[string, string]> = [
    ["size", en.ui.nameSize],
    ["site", en.ui.nameSite],
    ["date", en.ui.nameDate],
    ["custom", en.ui.nameCustom],
  ];
  nameStyleSelect.replaceChildren(...styles.map(([value, text]) => option(value, text)));
  nameStyleSelect.value = isFilenameStyle(prefs.filenameStyle) ? prefs.filenameStyle : "size";
}

/** A live example of the exact name and folder the next capture will use. */
function renderNamePreview(): void {
  const width = toInt(widthInput.value) ?? prefs.width;
  const height = toInt(heightInput.value) ?? prefs.height;
  const name = buildFilename({
    width,
    height,
    dpr: currentDpr(),
    mode: currentMode(),
    format: formatSelect.value === "jpeg" ? "jpeg" : "png",
    style: isFilenameStyle(nameStyleSelect.value) ? nameStyleSelect.value : "size",
    prefix: namePrefixInput.value,
    folder: folderOnBox.checked ? folderInput.value : "",
    host: targetUrl,
    title: targetTitle,
  }, new Date());
  namePreview.textContent = en.ui.namePreview(name);
}

/** Up/Down ±1 (Shift ±10), PageUp/PageDown ±100, Home/End the limits. */
function onSizeKey(input: HTMLInputElement, event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const step = event.shiftKey ? 10 : 1;
  const max = input === widthInput ? LIMITS.maxCssWidth : LIMITS.maxCssHeight;
  const value = toInt(input.value) ?? LIMITS.minCss;
  let next: number | null = null;
  if (event.key === "ArrowUp") next = value + step;
  else if (event.key === "ArrowDown") next = value - step;
  else if (event.key === "PageUp") next = value + 100;
  else if (event.key === "PageDown") next = value - 100;
  else if (event.key === "Home") next = LIMITS.minCss;
  else if (event.key === "End") next = max;
  if (next === null) return;
  event.preventDefault();
  input.value = String(Math.min(max, Math.max(LIMITS.minCss, next)));
  onSizeInput(input);
  commit();
}

/** Accepts "1920x1080" or "1920×1080@2" pasted into either size field. */
function onSizePaste(event: ClipboardEvent): void {
  const text = (event.clipboardData?.getData("text") ?? "").trim();
  const match = /^(\d{2,5})\s*[x×]\s*(\d{2,5})(?:\s*@\s*(\d{1,2}(?:\.\d)?))?$/.exec(text);
  if (!match) return;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < LIMITS.minCss || width > LIMITS.maxCssWidth) return;
  if (height < LIMITS.minCss || height > LIMITS.maxCssHeight) return;
  event.preventDefault();
  widthInput.value = String(width);
  heightInput.value = String(height);
  const dpr = match[3] ? Number(match[3]) : null;
  if (dpr !== null && isDpr(dpr)) {
    desiredDpr = dpr;
    dprSelect.value = String(dpr);
  }
  prefs = { ...prefs, ratio: ratioOfSize(width, height) };
  ratioSelect.value = prefs.ratio;
  pulse(viewfinder, "flash");
  commit();
}

/**
 * Lists the five commands with their current keys. Chrome cannot rebind a key in code, and it lets
 * an extension suggest only four, so the saved-mode command ships without one and shows Not set.
 */
async function renderShortcuts(): Promise<void> {
  const labels: Record<string, string> = {
    "capture-visible": en.ui.shortcutVisible,
    "capture-fullpage": en.ui.shortcutFull,
    "capture-region": en.ui.shortcutRegion,
    "capture-element": en.ui.shortcutElement,
    "capture-last": en.ui.shortcutLast,
  };
  let rows: Array<{ command: string; shortcut: string }> = [];
  try {
    if (typeof chrome.commands?.getAll !== "function") throw new Error("no commands");
    rows = (await chrome.commands.getAll()).flatMap((command) =>
      typeof command.name === "string" && labels[command.name] !== undefined
        ? [{ command: command.name, shortcut: command.shortcut ?? "" }]
        : []);
  } catch {
    shortcutList.replaceChildren();
    shortcutsNote.hidden = false;
    shortcutsNote.textContent = en.ui.shortcutsBlocked;
    return;
  }
  shortcutList.replaceChildren(...rows.map((row) => {
    const item = document.createElement("li");
    item.className = "shortcut-row";
    const label = document.createElement("span");
    label.textContent = labels[row.command] ?? row.command;
    const key = document.createElement("kbd");
    key.textContent = row.shortcut || en.ui.shortcutsNone;
    if (!row.shortcut) key.className = "unset";
    item.append(label, key);
    return item;
  }));
  const unset = rows.length > 0 && rows.some((row) => !row.shortcut);
  shortcutsNote.hidden = !unset;
  if (unset) shortcutsNote.textContent = en.ui.shortcutsClash;
}

/** Chrome only rebinds a shortcut on its own page; tabs.create is the one allowed way to open it. */
async function openShortcuts(): Promise<void> {
  pendingSave = false;
  clearTimeout(saveTimer);
  prefs = snapshotPrefs();
  await savePrefs(local, prefs).catch(() => undefined);
  try {
    await chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
    window.close();
  } catch {
    shortcutsNote.hidden = false;
    shortcutsNote.textContent = en.ui.shortcutsBlocked;
  }
}

function onMotionChange(): void {
  applyMotion(motionBox.checked);
  prefs = snapshotPrefs();
  void savePrefs(local, prefs);
}

async function onSaveSize(): Promise<void> {
  const checked = validateRequest(readForm(), activeCaps(), pageHeight);
  if (!checked.ok) {
    markInvalid(checked.fields, checked.message);
    log.warn(checked.message);
    return;
  }
  const o = checked.value;
  prefs = { ...snapshotPrefs(), savedSizes: addSavedSize(prefs.savedSizes, o.width, o.height, o.dpr) };
  await savePrefs(local, prefs);
  renderPresetSelect();
  pulse(saveSizeBtn, "bump");
  log.info(en.ui.sizeSaved(o.width, o.height));
}

async function onDeleteSize(): Promise<void> {
  const id = presetSelect.value;
  if (!prefs.savedSizes.some((p) => p.id === id)) return;
  prefs = { ...snapshotPrefs(), savedSizes: removeSavedSize(prefs.savedSizes, id) };
  await savePrefs(local, prefs);
  renderPresetSelect();
  log.info(en.ui.sizeDeleted);
}

async function onReset(): Promise<void> {
  prefs = await resetPrefs(local);
  applyPrefs(prefs);
  applyMotion(prefs.motion);
  log.info(en.ui.settingsReset);
}

/**
 * Finds the page to capture, freshly on every CAPTURE press (never cached at popup open, which
 * could go stale if the user switched tabs). The active tab is always used — even an unsupported
 * one — so the worker can report an explicit LOCAL_FILE or RESTRICTED_URL error instead of silently
 * capturing a different tab. The `tabs` permission ensures `tab.url` is always readable; without it
 * Chrome 153+ returns `undefined`, which would look like a restricted page.
 */
async function resolveTargetTab(): Promise<TargetTab | undefined> {
  const toTarget = async (t?: { id?: number; url?: string; title?: string }): Promise<TargetTab | undefined> => {
    if (!t || typeof t.id !== "number") return undefined;
    let zoom: number | undefined;
    try {
      zoom = await chrome.tabs.getZoom(t.id);
    } catch {
      // Zoom is advisory only; a failure must never block a capture.
    }
    return { id: t.id, url: t.url, title: t.title, zoom };
  };

  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  return toTarget(active);
}

/**
 * Uses the Full-page height the worker measured for this tab at the width in the form. The popup
 * cannot read the page itself, so before the first Full-page capture the fixed estimate is used.
 * Document height depends on width, so a record from another width is ignored and left stale: the
 * estimate is used until a capture at this width measures the page again. A record is never altered
 * here, so switching back to the old width uses it again.
 */
/** Forgets the height in the form, without touching the stored record. */
function clearPageHeight(): void {
  if (pageHeight === null && pageHeightWidth === null) return;
  pageHeight = null;
  pageHeightWidth = null;
  renderSizeInfo();
  renderDensity();
  renderCaptureWarning();
}

async function measurePageHeight(): Promise<void> {
  if (currentMode() !== "fullpage" || measuringPage) return;
  const width = toInt(widthInput.value);
  // No usable width: this form cannot match any record, so the estimate is used.
  if (width === null) {
    clearPageHeight();
    return;
  }
  measuringPage = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (typeof tab?.id !== "number") return;
    watchedTabId = tab.id;
    watchedUrl = tab.url ?? targetUrl;
    const remembered = await readPageHeight(session, tab.id, width, tab.url ?? targetUrl);
    // The width may have changed while the read was in flight; that answer is for the old width.
    if (toInt(widthInput.value) !== width) return;
    if (remembered === pageHeight && pageHeightWidth === width) return;
    pageHeight = remembered;
    pageHeightWidth = remembered === null ? null : width;
    if (remembered !== null) log.info(en.ui.pageHeight(String(remembered)));
    renderSizeInfo();
    renderDensity();
    renderCaptureWarning();
  } catch {
    // A storage failure only means the fixed estimate stays; it never blocks the popup.
  } finally {
    measuringPage = false;
    // A width change during the read was skipped above, so read again for the new width.
    if (toInt(widthInput.value) !== width) void measurePageHeight();
  }
}

/**
 * Drops the remembered height and its record: the page that was measured is no longer the page on
 * screen (a new document, or the same URL loaded again with new content).
 */
function forgetPageHeight(): void {
  watchedTabId = null;
  clearPageHeight();
  void chrome.storage.session.remove(PAGE_HEIGHT_KEY).catch(() => undefined);
}

/**
 * A tab that starts loading a document is no longer the page that was measured, so the remembered
 * height is dropped at once instead of waiting for the next field edit. The URL separates the
 * cases: another document, the same URL loaded again (a reload, which may change the page's height),
 * or the same document scrolled to an anchor, which keeps its height. The stored record goes too, or
 * the next read would offer the old page's height again.
 */
chrome.tabs.onUpdated?.addListener((tabId, changeInfo) => {
  if (tabId !== watchedTabId) return;
  const url = changeInfo.url;
  if (typeof url === "string") {
    // Another document.
    if (documentUrl(url) !== documentUrl(watchedUrl)) forgetPageHeight();
    // The same URL loaded again is a reload; a URL that differs only after the `#` keeps the height.
    else if (url === watchedUrl) forgetPageHeight();
    return;
  }
  // No URL in the event: a reload of the same document (a fragment change sends its URL).
  if (changeInfo.status === "loading") forgetPageHeight();
});

/** Same classification as the worker gate, shared via src/shared/urls.ts. */
function unsupportedReason(url?: string): string | null {
  if (classifyUrl(url) === "none") return en.errors.NO_ACTIVE_TAB;
  const code = unsupportedErrorCode(url);
  return code ? en.errors[code] : null;
}

let zoomTargetId: number | undefined;

/** Browser zoom is separate from emulated viewport/DPR. Warn clearly, but never block a capture. */
function showZoomWarning(target?: TargetTab): void {
  zoomTargetId = target?.id;
  if (!target || typeof target.zoom !== "number" || Math.abs(target.zoom - 1) < 0.001) {
    zoomWarning.hidden = true;
    return;
  }
  zoomWarningText.textContent = en.ui.zoomWarning(String(Math.round(target.zoom * 100)));
  zoomWarning.hidden = false;
}

async function onCapture(): Promise<void> {
  const confirmLarge = awaitingConfirm;
  confirmDismissed = false;
  const checked = validateRequest({ ...readForm(), confirmLarge }, activeCaps(), pageHeight);
  if (!checked.ok) {
    markInvalid(checked.fields, checked.message);
    log.warn(checked.message);
    return;
  }
  markInvalid([]);
  prefs = snapshotPrefs();
  await savePrefs(local, prefs);

  // Refuse unsupported tabs before touching the button, so the popup never sits in "Capturing"
  // while the user is looking at a local file or an extension page.
  const target = await resolveTargetTab();
  showZoomWarning(target);
  const reason = unsupportedReason(target?.url);
  if (reason) {
    markInvalid([], reason);
    log.warn(reason);
    renderJob();
    statusLive.textContent = en.ui.statusStopped;
    scramble(statusText, en.ui.statusStopped, 220);
    return;
  }

  captureBtn.disabled = true;
  captureLabel.textContent = en.ui.starting;

  // If the worker cannot be reached, the button is turned back on. Otherwise it would stay stuck.
  let response: StartResponse | undefined;
  try {
    const request: StartRequest = { type: "START_CAPTURE", options: checked.value, tab: target };
    response = (await chrome.runtime.sendMessage(request)) as StartResponse | undefined;
  } catch {
    response = undefined;
  }
  if (!response?.ok) {
    log.warn(en.logs.startFailed(response && !response.ok ? response.code : "no response"));
    renderJob();
    return;
  }
  // Interactive picking needs the whole page visible and focused. Closing the popup guarantees it
  // cannot overlap the area the user is trying to select.
  if (checked.value.mode === "region" || checked.value.mode === "element") {
    window.close();
  }
}

/** Every visible state comes from the job record, so the popup is right even after it was closed and reopened. */
function renderJob(): void {
  const status = job?.status;
  const running = status === "running";
  captureBtn.disabled = running;
  captureBtn.setAttribute("aria-busy", String(running));
  captureBtn.classList.toggle("is-running", running);

  let label: string;
  let text: string;
  if (running) {
    label = en.ui.capturing;
    text = job?.step ?? "";
  } else if (status === "needs-confirm" && !confirmDismissed) {
    awaitingConfirm = true;
    label = en.ui.confirmLarge;
    text = en.ui.statusLarge(String(toMegapixels(job?.pixels ?? 0)));
  } else {
    awaitingConfirm = false;
    label = status === "done" ? en.ui.captureAgain : en.ui.capture;
    text = status === "done"
      ? (job?.copied ? en.ui.statusCopied : en.ui.statusSaved)
      : status === "failed" ? en.ui.statusStopped : en.ui.statusReady;
  }
  if (captureLabel.textContent !== label) captureLabel.textContent = label;
  // The animated text is decorative; stable text goes to a separate live region so a screen
  // reader announces the final message once instead of every scrambled frame.
  if (statusLive.textContent !== text) statusLive.textContent = text;
  if (statusText.textContent !== text) scramble(statusText, text, 420);
  frame.classList.toggle("is-capturing", running);

  const lit = running || status === "done" || status === "failed" ? (job?.progress ?? 0) : -1;
  progressCells.forEach((cell, i) => {
    cell.dataset.on = String(i <= lit);
  });

  statusEl.classList.toggle("is-done", status === "done");
  if (status !== lastStatus) {
    if (lastStatus === "running" && status === "done") pulse(frame, "shoot");
    if (status === "failed") pulse(captureBtn, "shake");
    lastStatus = status;
  }
}

/** Moves between the four pages. The page you leave slides away, the new one slides in. */
function goToPage(target: number): void {
  if (target === currentPage || target < 1 || target > pages.length) return;
  const entering = pages[target - 1];
  if (!entering) return;
  const enterClass = target > currentPage ? "enter-next" : "enter-prev";
  currentPage = target;
  entering.classList.add(enterClass);
  void entering.getBoundingClientRect();
  pages.forEach((page, i) => page.classList.toggle("is-active", i + 1 === target));
  entering.classList.remove(enterClass);
  tabs.forEach((tab, i) => {
    tab.setAttribute("aria-selected", String(i + 1 === target));
    tab.tabIndex = i + 1 === target ? 0 : -1;
  });
  tabBar.style.setProperty("--i", String(target - 1));
}

/** Moves between the three Settings groups. The group is kept while the popup stays open. */
function goToSettingsGroup(target: number): void {
  if (target === settingsGroup || target < 1 || target > settingsPanels.length) return;
  const entering = settingsPanels[target - 1];
  if (!entering) return;
  settingsGroup = target;
  settingsPanels.forEach((panel, i) => panel.classList.toggle("is-active", i + 1 === target));
  settingsTabs.forEach((tab, i) => {
    tab.setAttribute("aria-selected", String(i + 1 === target));
    tab.tabIndex = i + 1 === target ? 0 : -1;
  });
  settingsTabsGroup.style.setProperty("--set-i", String(target - 1));
  // The new group starts at its top, so it never opens halfway down from an earlier visit.
  entering.scrollTop = 0;
}

function applyTranslations(): void {
  const lookup = (path: string): string | undefined =>
    path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], en) as string | undefined;
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const text = lookup(node.dataset.i18n ?? "");
    if (text !== undefined) node.textContent = text;
  }
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n-title]")) {
    const text = lookup(node.dataset.i18nTitle ?? "");
    if (text !== undefined) node.title = text;
  }
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n-aria]")) {
    const text = lookup(node.dataset.i18nAria ?? "");
    if (text !== undefined) node.setAttribute("aria-label", text);
  }
}

function wire(): void {
  presetSelect.addEventListener("change", onPresetChange);
  ratioSelect.addEventListener("change", () => applyRatio(ratioSelect.value));
  swapButton.addEventListener("click", onSwap);
  for (const input of [widthInput, heightInput]) {
    input.addEventListener("input", () => onSizeInput(input));
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (event) => onSizeKey(input, event));
    input.addEventListener("paste", onSizePaste);
    // Select the whole value on focus, so typing replaces it instead of editing in place.
    input.addEventListener("focus", () => input.select());
  }
  for (const input of modeInputs) input.addEventListener("change", onModeChange);
  dprSelect.addEventListener("change", () => {
    const value = Number(dprSelect.value);
    if (isDpr(value)) desiredDpr = value;
  });
  for (const node of [
    dprSelect, formatSelect, warmUpBox, squooshBox, extremeBox, delaySelect, paddingSelect,
    hideFixedBox, hideFixedAfterBox, saveAsBox, copyBox, copyOnlyBox, editorFormatBox,
    annotateBox, largeEditorBox, notificationsBox, pickTimeoutBox, nameStyleSelect, folderOnBox,
  ]) node.addEventListener("change", commit);
  // Your own start is typed directly. Typing it selects "My own start" instead of the text
  // being ignored, so nobody has to discover a dropdown before the field means anything.
  for (const node of [namePrefixInput, folderInput]) {
    node.addEventListener("input", () => {
      if (node === namePrefixInput && nameStyleSelect.value !== "custom") {
        nameStyleSelect.value = "custom";
        refreshDropdowns();
        syncSubOptions();
      }
      renderNamePreview();
      scheduleSave();
    });
  }
  shortcutsOpenBtn.addEventListener("click", () => void openShortcuts());
  qualityInput.addEventListener("change", commit);
  qualityInput.addEventListener("input", renderAll);
  motionBox.addEventListener("change", onMotionChange);
  captureBtn.addEventListener("click", () => void onCapture());
  // Enter starts a capture from anywhere that is not a field or a control of its own.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, button, a, [contenteditable='true']")) return;
    if (captureBtn.disabled) return;
    event.preventDefault();
    captureBtn.click();
  });
  zoomResetBtn.addEventListener("click", () => void (async () => {
    if (typeof zoomTargetId !== "number") return;
    try {
      await chrome.tabs.setZoom(zoomTargetId, 1);
      zoomWarning.hidden = true;
      log.info(en.logs.zoomDone);
    } catch {
      log.warn(en.logs.zoomFailed);
    }
  })());
  saveSizeBtn.addEventListener("click", () => void onSaveSize());
  deleteSizeBtn.addEventListener("click", () => void onDeleteSize());
  resetBtn.addEventListener("click", () => void onReset());
  helpLink.addEventListener("click", (event) => {
    event.preventDefault();
    void chrome.tabs.create({ url: chrome.runtime.getURL("help.html") });
  });
  tabs.forEach((tab, i) => tab.addEventListener("click", () => goToPage(i + 1)));
  settingsTabs.forEach((tab, i) => tab.addEventListener("click", () => goToSettingsGroup(i + 1)));
  settingsTabsGroup.addEventListener("keydown", (event) => {
    if (event.key === "Home") goToSettingsGroup(1);
    else if (event.key === "End") goToSettingsGroup(settingsTabs.length);
    else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      goToSettingsGroup(Math.min(settingsTabs.length, Math.max(1, settingsGroup + (event.key === "ArrowRight" ? 1 : -1))));
      settingsTabs[settingsGroup - 1]?.focus();
    }
  });
  document.querySelector<HTMLElement>(".tabs")?.addEventListener("keydown", (event) => {
    if (event.key === "Home") goToPage(1);
    else if (event.key === "End") goToPage(tabs.length);
    else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      goToPage(Math.min(tabs.length, Math.max(1, currentPage + (event.key === "ArrowRight" ? 1 : -1))));
      tabs[currentPage - 1]?.focus();
    }
  });
  onResize(() => placeThumb(modeGroup));
  // Save a pending size change before the popup closes, so the last edit is never lost.
  window.addEventListener("pagehide", flushSave);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "session") return;
    if (changes[JOB_KEY]) {
      job = (changes[JOB_KEY].newValue as JobState | undefined) ?? null;
      confirmDismissed = false;
      renderJob();
    }
    if (changes[LOGS_KEY]) {
      const next = changes[LOGS_KEY].newValue;
      swLogs = Array.isArray(next) ? (next as LogEntry[]) : [];
      renderConsole();
    }
  });
}

async function init(): Promise<void> {
  applyTranslations();
  modeGroup.setAttribute("aria-label", en.ui.modeLabel);
  renderRatioSelect();
  const firstRun = (await local.get(PREFS_KEY))[PREFS_KEY] === undefined;
  prefs = await loadPrefs(local);
  // The density budget needs RAM only. Exact system RAM is used when available; the old
  // navigator estimate stays as a fallback, and a failed read never blocks the popup.
  const memoryGb = await detectMemoryGb().catch(() => null);
  if (memoryGb !== null) caps = capsForDevice(memoryGb);
  // Read the display once on open. The result is a normal dynamic preset, so selection, syncing,
  // validation and density gating all work exactly as they do for the built-in resolutions.
  monitorEntry = monitorPreset(window.screen.width, window.screen.height);
  // On a fresh install, start at the user's monitor resolution instead of the generic 1440 × 900.
  // Existing preferences always win, so a user's chosen size is never overwritten on reopen.
  if (firstRun && monitorEntry) {
    prefs = {
      ...prefs,
      width: monitorEntry.width,
      height: monitorEntry.height,
      dpr: monitorEntry.dpr,
      ratio: ratioOfSize(monitorEntry.width, monitorEntry.height),
    };
    void savePrefs(local, prefs);
  }
  applyMotion(prefs.motion);
  void resolveTargetTab().then((tab) => {
    showZoomWarning(tab);
    targetUrl = tab?.url ?? "";
    targetTitle = tab?.title ?? "";
    renderNamePreview();
  });
  void renderShortcuts();
  applyPrefs(prefs);
  // A saved Full-page mode needs its height now; other modes read it when they are chosen.
  void measurePageHeight();
  job = await readJob(session);
  const stored = (await session.get(LOGS_KEY))[LOGS_KEY];
  swLogs = Array.isArray(stored) ? (stored as LogEntry[]) : [];
  renderJob();
  renderConsole();
  hydrateButtons(document);
  enrichMotion(document);
  attachRipples(document);
  scramble(title, en.app.name, 700);
  goToPage(1);
  // Lets browser tests wait for the async prefs and hardware detection to finish.
  document.documentElement.dataset.ready = "true";
}

// Wire listeners first so the popup stays usable even if loading stored state fails. A failed
// storage read used to abort init() before wire(), leaving a fully rendered but inert popup.
wire();
void init().catch((error: unknown) => {
  console.error("Spectra Capture: popup initialisation failed", error);
});
