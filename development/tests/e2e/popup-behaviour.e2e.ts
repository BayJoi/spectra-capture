/**
 * REAL-BROWSER TEST of the popup's behaviour. It clicks and types in the real popup page, using
 * a stand-in for chrome.storage and chrome.runtime. It checks presets, locked aspect ratios,
 * density limits, validation, motion, and what would be sent to the worker.
 *
 *   CHROME_PATH="/path/to/chromium" bun run e2e
 */
import { join } from "node:path";
import { DEFAULT_PREFS } from "../../../src/settings/settings-store";
import { clearProfile, createChecks, openBrowserPage, popupStub, serveFolder, tempProfile } from "./devtools";

const binary = process.env.CHROME_PATH;
if (!binary) {
  console.log("SKIPPED: set CHROME_PATH to a Chromium-based browser binary to run the popup test.");
  process.exit(0);
}

const DIST = process.env.SPECTRA_DIST ?? join(import.meta.dir, "../../../dist");
const server = serveFolder(DIST);
const stub = popupStub(DEFAULT_PREFS);

const port = 9750 + Math.floor(Math.random() * 100);
const profile = tempProfile("popup");
const { browser, transport, send } = await openBrowserPage(binary, port, profile);

await send("Page.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: stub });
await send("Emulation.setDeviceMetricsOverride", { width: 380, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/popup.html` });
await Bun.sleep(1200);

/** Runs a script in the popup page and returns its JSON result. */
async function page<T>(script: string): Promise<T> {
  const r = await send<{ result: { value: string } }>("Runtime.evaluate", {
    expression: `JSON.stringify((() => { ${script} })())`,
    returnByValue: true,
  });
  return JSON.parse(r.result.value) as T;
}
const pause = (ms = 650): Promise<void> => Bun.sleep(ms);

const { checks, check } = createChecks();

// 1. Presets fill the size, density, and ratio.
await page(`const s = document.getElementById('preset'); s.value = 'uhd6k'; s.dispatchEvent(new Event('change')); return {};`);
await pause();
const sixK = await page<{ w: string; h: string; dpr: string; ratio: string; estPx: string; disabled3x: boolean; disabled2x: boolean; mp: string }>(`
  return {
    w: document.getElementById('width').value, h: document.getElementById('height').value,
    dpr: document.getElementById('dpr').value, ratio: document.getElementById('ratio').value,
    estPx: document.getElementById('est-px').textContent, mp: document.getElementById('est-mp').textContent,
    disabled3x: [...document.getElementById('dpr').options].find(o => o.value === '3').disabled,
    disabled2x: [...document.getElementById('dpr').options].find(o => o.value === '2').disabled,
  };`);
check("6K preset fills 6144 × 3456 at 1×", sixK.w === "6144" && sixK.h === "3456" && sixK.dpr === "1", `${sixK.w} × ${sixK.h} @${sixK.dpr}×`);
check("6K preset selects the ratio it matches exactly (16:9)", sixK.ratio === "16:9", `ratio ${sixK.ratio}`);
check("6K shows the output size and megapixels", sixK.estPx.includes("6144 × 3456 px") && sixK.mp.includes("21.2"), `${sixK.estPx}${sixK.mp}`);
// 6K at 3× is 18 432 × 10 368 (191 MP): inside the canvas, so it is tiled, not refused.
check("at 6K, 3× stays available because the picture is tiled", sixK.disabled3x === false, `3× disabled=${sixK.disabled3x}`);
check("at 6K, 2× stays available (it needs confirmation, not refusal)", sixK.disabled2x === false, `2× disabled=${sixK.disabled2x}`);
// 8K at 3× is 23 040 × 12 960 (298 MP), past the 268 MP canvas, so it must be greyed out.
await page(`const w = document.getElementById('width'); w.value = '7680'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '4320'; h.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const eightK = await page<{ disabled3x: boolean; disabled2x: boolean }>(`
  return {
    disabled3x: [...document.getElementById('dpr').options].find(o => o.value === '3').disabled,
    disabled2x: [...document.getElementById('dpr').options].find(o => o.value === '2').disabled,
  };`);
check("at 8K, 3× is greyed out (298 MP is past the canvas)", eightK.disabled3x === true, `3× disabled=${eightK.disabled3x}`);
check("at 8K, 2× stays available (133 MP)", eightK.disabled2x === false, `2× disabled=${eightK.disabled2x}`);

// 1920 × 1080 at 12× is 298.6 MP and at 16× is 530.8 MP: past Chromium's 268.4 MP canvas area.
await page(`const w = document.getElementById('width'); w.value = '1920'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '1080'; h.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const hd = await page<{ enabled: number[]; hint: string; title16: string; qualityDisabled: boolean }>(`
  const select = document.getElementById('dpr');
  const options = [...select.options];
  const quality = document.getElementById('quality');
  return {
    enabled: options.filter(o => !o.disabled).map(o => Number(o.value)),
    hint: document.getElementById('dpr-hint').textContent ?? '',
    title16: options.find(o => o.value === '16')?.title ?? '',
    qualityDisabled: quality.disabled,
  };`);
check("1920 × 1080 stops at 11×", Math.max(...hd.enabled) === 11 && !hd.enabled.includes(12) && !hd.enabled.includes(16), `enabled up to ${Math.max(...hd.enabled)}×`);
check("the hint names the browser canvas area, not the machine", hd.hint.includes("268.4 MP") && hd.hint.includes("canvas") && !hd.hint.includes("machine"), hd.hint);
check("the blocked 16× row explains why", hd.title16.includes("browser canvas") && hd.title16.includes("530.8 MP"), hd.title16);
check("JPEG quality is disabled while PNG is selected", hd.qualityDisabled === true, `disabled=${hd.qualityDisabled}`);
await page(`const box = document.getElementById('extreme'); box.checked = true; box.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const hdMax = await page<{ enabled: number[]; hint: string; title16: string }>(`
  const select = document.getElementById('dpr');
  const options = [...select.options];
  return {
    enabled: options.filter(o => !o.disabled).map(o => Number(o.value)),
    hint: document.getElementById('dpr-hint').textContent ?? '',
    title16: options.find(o => o.value === '16')?.title ?? '',
  };`);
check("Max PNG unlocks 16× for this PNG", hdMax.enabled.includes(16) && hdMax.enabled.includes(34), `enabled up to ${Math.max(...hdMax.enabled)}×`);
check("with Max PNG the hint names the side limit", hdMax.hint.includes("65 535 px") && hdMax.title16 === "", hdMax.hint);
await page(`const box = document.getElementById('extreme'); box.checked = false; box.dispatchEvent(new Event('change')); return {};`);
await pause(300);

// A small viewport is limited by the machine, not by a fixed 16× ceiling.
await page(`const r = document.getElementById('ratio'); r.value = 'free'; r.dispatchEvent(new Event('change')); return {};`);
await page(`const w = document.getElementById('width'); w.value = '390'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '844'; h.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const small = await page<{ highest: number; hint: string; maxText: string; labelFits: boolean; labelClipped: boolean }>(`
  const options = [...document.getElementById('dpr').options].filter(o => !o.disabled).map(o => Number(o.value));
  const highest = Math.max(...options);
  const select = document.getElementById('dpr');
  const before = select.value;
  select.value = String(highest);
  select.dispatchEvent(new Event('change', { bubbles: true }));
  const value = document.querySelector('#dpr + .dd-button .dd-value');
  const maxText = value.textContent;
  const labelFits = value.scrollWidth <= value.clientWidth + 1;
  select.value = before;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  const labelClipped = [...document.querySelectorAll('.row-3 .flabel')]
    .some((label) => label.scrollWidth > label.clientWidth + 1);
  return { highest, hint: document.getElementById('dpr-hint').textContent, maxText, labelFits, labelClipped };`);
check("a phone viewport reaches past 16×", small.highest > 16, `highest ${small.highest}×`);
check("the hint names the machine's limit", /machine|canvas/.test(small.hint), small.hint);
check("the top density is labelled Max and fits the closed control",
  small.maxText === `${small.highest}× · Max` && small.labelFits, `${small.maxText} fits=${small.labelFits}`);
check("the density, format and quality labels stay on one line", small.labelClipped === false, `clipped=${small.labelClipped}`);

// Area and Element have no size until the pick. The viewport is the upper bound, so the same high
// densities must be selectable in those modes too.
async function pickMode(mode: string): Promise<{ highest: number; hint: string }> {
  await page(`const m = document.querySelector('input[name="mode"][value="${mode}"]'); m.checked = true; m.dispatchEvent(new Event('change')); return {};`);
  await pause(300);
  return page<{ highest: number; hint: string }>(`
    const options = [...document.getElementById('dpr').options].filter(o => !o.disabled).map(o => Number(o.value));
    return { highest: Math.max(...options), hint: document.getElementById('dpr-hint').textContent };`);
}
for (const mode of ["region", "element"]) {
  const picked = await pickMode(mode);
  check(`${mode} mode offers the viewport's high densities`, picked.highest > 16, `highest ${picked.highest}×`);
  check(`${mode} mode still explains the limit`, /machine|canvas/.test(picked.hint), picked.hint);
}
await pickMode("viewport");

// A large picture warns about time and memory before the user starts it.
// The warning follows the density, not the size alone: 1× at this size is small, 28.5× is not.
await page(`const d = document.getElementById('dpr'); d.value = '28.5'; d.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const largeWarn = await page<{ shown: boolean; text: string }>(`
  const box = document.getElementById('capture-warning');
  return { shown: !box.hidden, text: document.getElementById('capture-warning-text').textContent };`);
check("a large picture shows a time-and-memory warning",
  largeWarn.shown && /MP/.test(largeWarn.text) && /memory/.test(largeWarn.text), largeWarn.text);
// 267.4 MP at 10 MP/s is 27 s, so the bound for a detailed page is 54 s.
check("the warning gives a time and a longer time for a detailed page",
  /about 27 s/.test(largeWarn.text) && /up to 54 s/.test(largeWarn.text) && /detailed page/.test(largeWarn.text),
  largeWarn.text);
await page(`const w = document.getElementById('width'); w.value = '800'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '600'; h.dispatchEvent(new Event('change')); const d = document.getElementById('dpr'); d.value = '1'; d.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const smallWarn = await page<boolean>(`return document.getElementById('capture-warning').hidden;`);
check("a normal picture shows no such warning", smallWarn === true, `hidden=${smallWarn}`);
await page(`const w = document.getElementById('width'); w.value = '390'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '844'; h.dispatchEvent(new Event('change')); return {};`);
await pause(300);

// A density that no longer fits is adjusted by the menu, and the hint says so.
await page(`const d = document.getElementById('dpr'); d.value = '1.5'; d.dispatchEvent(new Event('change')); return {};`);
await page(`const w = document.getElementById('width'); w.value = '16384'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '16384'; h.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const adjusted = await page<{ value: string; hint: string }>(`
  return { value: document.getElementById('dpr').value, hint: document.getElementById('dpr-hint').textContent };`);
check("a density that no longer fits is adjusted to one that does", adjusted.value === "1", `shows ${adjusted.value}×`);
check("the adjustment is explained in the hint", adjusted.hint.includes("does not fit"), adjusted.hint);

// 65,535 × 4,097 is just past the 2^28 canvas area, so no density fits and no row says Max.
await page(`const w = document.getElementById('width'); w.value = '65535'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '4097'; h.dispatchEvent(new Event('change')); return {};`);
await pause(300);
const noFit = await page<{ allDisabled: boolean; maxLabels: string[]; hint: string }>(`
  const options = [...document.getElementById('dpr').options];
  return {
    allDisabled: options.every(o => o.disabled),
    maxLabels: options.filter(o => (o.textContent || '').includes('Max')).map(o => o.textContent),
    hint: document.getElementById('dpr-hint').textContent,
  };`);
check("a size that fits no density has no Max label", noFit.allDisabled && noFit.maxLabels.length === 0,
  `disabled=${noFit.allDisabled}, labels=${noFit.maxLabels.join(", ") || "none"}`);
check("the no-fit hint says every density is too large", /too large at every density/.test(noFit.hint), noFit.hint);

// Every mode × size: the density list is ascending, has no gap, and the hint names its top.
type Menu = { values: number[]; enabled: number[]; shown: string; hint: string };
async function densityMenu(mode: string, width: number, height: number): Promise<Menu> {
  await page(`const put=(id,v)=>{const n=document.getElementById(id);n.value=v;n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));};
    const r=document.getElementById('ratio'); r.value='free'; r.dispatchEvent(new Event('change',{bubbles:true}));
    const m=document.querySelector('#mode input[value="${mode}"]'); m.checked=true; m.dispatchEvent(new Event('change',{bubbles:true}));
    put('width','${width}'); put('height','${height}'); return {};`);
  await pause(350);
  return page<Menu>(`const s=document.getElementById('dpr');
    const options=[...s.options];
    return { values: options.map(o=>Number(o.value)),
      enabled: options.filter(o=>!o.disabled).map(o=>Number(o.value)),
      shown: s.value, hint: document.getElementById('dpr-hint').textContent };`);
}

const densityProblems: string[] = [];
const menuSizes = [[800, 600], [1366, 768], [1920, 1080], [3840, 2160]] as const;
const viewportTop: Record<string, number> = {};
for (const mode of ["viewport", "fullpage", "region", "element"] as const) {
  for (const [w, h] of menuSizes) {
    const menu = await densityMenu(mode, w, h);
    const last = menu.enabled.length > 0 ? menu.enabled[menu.enabled.length - 1] : undefined;
    const top = typeof last === "number" ? last : 0;
    const label = `${mode} ${w}×${h}`;
    if (!menu.values.every((v, i) => i === 0 || v > (menu.values[i - 1] ?? -1))) {
      densityProblems.push(`${label}: not ascending (${menu.values.join(", ")})`);
    }
    // Enabled options are a prefix: a greyed one never sits below an enabled one.
    if (!menu.values.every((v) => (v <= top) === menu.enabled.includes(v))) {
      densityProblems.push(`${label}: gap in the list (enabled ${menu.enabled.join(", ")})`);
    }
    if (top === 0) densityProblems.push(`${label}: no density offered`);
    if (Number(menu.shown) > top) densityProblems.push(`${label}: shows ${menu.shown}×, top is ${top}×`);
    if (!menu.hint.includes(`${top}×`)) densityProblems.push(`${label}: hint does not name ${top}× (${menu.hint})`);
    if (mode === "viewport") viewportTop[`${w}x${h}`] = top;
    if (mode === "fullpage" && top > (viewportTop[`${w}x${h}`] ?? 0)) {
      densityProblems.push(`${label}: full page offers more than the visible area`);
    }
    if ((mode === "region" || mode === "element") && top !== viewportTop[`${w}x${h}`]) {
      densityProblems.push(`${label}: ${top}× but the viewport allows ${viewportTop[`${w}x${h}`]}×`);
    }
  }
}
check("every mode offers an unbroken, ascending density list that the hint explains",
  densityProblems.length === 0, densityProblems.join("; ") || "4 modes × 4 sizes");

// 2. Every built-in preset is accepted by the popup (no pixel-limit error).
const presetIds = await page<string[]>(`return [...document.getElementById('preset').options].map(o => o.value).filter(v => v !== 'custom');`);
let presetFailures: string[] = [];
for (const id of presetIds) {
  await page(`const s = document.getElementById('preset'); s.value = '${id}'; s.dispatchEvent(new Event('change')); return {};`);
  const invalid = await page<boolean>(`return ['width','height','dpr'].some(id => (document.getElementById(id)).getAttribute('aria-invalid') === 'true');`);
  if (invalid) presetFailures.push(id);
}
check(`all ${presetIds.length} presets are accepted without a limit error`, presetFailures.length === 0, presetFailures.length ? `failed: ${presetFailures.join(", ")}` : "none flagged");

// 3. Locked aspect ratio: typing a width changes the height.
await page(`const r = document.getElementById('ratio'); r.value = '16:9'; r.dispatchEvent(new Event('change')); return {};`);
await page(`const w = document.getElementById('width'); w.value = '1920'; w.dispatchEvent(new Event('input')); w.dispatchEvent(new Event('change')); return {};`);
await pause();
const locked = await page<{ h: string }>(`return { h: document.getElementById('height').value };`);
check("16:9 locked: typing width 1920 sets height 1080", locked.h === "1080", `height ${locked.h}`);

await page(`const h = document.getElementById('height'); h.value = '1000'; h.dispatchEvent(new Event('input')); return {};`);
const widthFromHeight = await page<{ w: string }>(`return { w: document.getElementById('width').value };`);
check("16:9 locked: typing height 1000 sets width 1778", widthFromHeight.w === "1778", `width ${widthFromHeight.w}`);

// 4. Validation: a zero width is flagged and never sent to the worker.
await page(`const r = document.getElementById('ratio'); r.value = 'free'; r.dispatchEvent(new Event('change')); return {};`);
await page(`const w = document.getElementById('width'); w.value = '0'; w.dispatchEvent(new Event('input')); w.dispatchEvent(new Event('change')); return {};`);
await page(`document.getElementById('capture').click(); return {};`);
await pause(300);
const rejected = await page<{ flagged: boolean; sent: number; warned: boolean }>(`
  return {
    flagged: document.getElementById('width').getAttribute('aria-invalid') === 'true',
    sent: window.__sent.length,
    warned: document.querySelector('.log') ? [...document.querySelectorAll('.log-row')].some(r => r.className.includes('level-warn') && r.textContent.includes('Width')) : false,
  };`);
check("zero width is flagged in red", rejected.flagged, `aria-invalid=${rejected.flagged}`);
check("zero width is NOT sent to the worker", rejected.sent === 0, `messages sent: ${rejected.sent}`);
check("zero width explains why in the Console", rejected.warned, `console warning present=${rejected.warned}`);

// 5. A valid capture is sent with the right options.
await page(`const w = document.getElementById('width'); w.value = '1440'; w.dispatchEvent(new Event('change')); const h = document.getElementById('height'); h.value = '900'; h.dispatchEvent(new Event('change')); const d = document.getElementById('dpr'); d.value = '2'; d.dispatchEvent(new Event('change')); return {};`);
await page(`document.getElementById('capture').click(); return {};`);
await pause(300);
const sent = await page<{ options: Record<string, unknown> } | null>(`return window.__sent[0] ? { options: window.__sent[0].options } : null;`);
check("a valid capture sends 1440 × 900 at 2× to the worker", sent?.options.width === 1440 && sent?.options.height === 900 && sent?.options.dpr === 2, JSON.stringify(sent?.options ?? null));

// 6. Motion switch.
await page(`const m = document.getElementById('motion'); m.checked = false; m.dispatchEvent(new Event('change')); return {};`);
const motion = await page<string>(`return document.documentElement.dataset.motion;`);
check("turning motion off in Options sets data-motion=off", motion === "off", `data-motion=${motion}`);

// 7. Saved sizes: save, then the list grows.
await page(`const w = document.getElementById('width'); w.value = '1111'; w.dispatchEvent(new Event('change')); return {};`);
await page(`document.getElementById('save-size').click(); return {};`);
await pause(300);
const saved = await page<number>(`return [...document.getElementById('preset').options].filter(o => o.value.startsWith('saved-')).length;`);
check("Save size adds an entry to Saved sizes", saved === 1, `saved entries: ${saved}`);

// 8. Mobile width: the page is still narrow enough to fit the popup.
const width = await page<number>(`return document.body.getBoundingClientRect().width;`);
check("the popup is 380 px wide", width === 380, `width ${width}`);

// Report
console.log("\nSpectra Capture · popup behaviour test (real browser)");
console.log("─".repeat(96));
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name.padEnd(70)} ${c.detail}`);
const failed = checks.filter((c) => !c.pass).length;
console.log("─".repeat(96));
console.log(`${checks.length - failed} passed, ${failed} failed.`);

transport.detach(1);
browser.browser.close();
browser.stop();
server.stop();
await clearProfile(profile);
process.exit(failed === 0 ? 0 : 1);
