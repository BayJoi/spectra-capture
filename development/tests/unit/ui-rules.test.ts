import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { en } from "../../../src/i18n/en";

const root = join(import.meta.dir, "../../..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const filesUnder = (dir: string): string[] =>
  readdirSync(join(root, dir), { recursive: true })
    .map(String)
    .filter((f) => /\.(ts|html|css|json)$/.test(f))
    .map((f) => join(dir, f));
const lookup = (key: string): unknown => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en);
const styleFiles = ["src/shared/tokens.css", "src/ui/button.css", "src/ui/dropdown.css", "src/ui/motion.css", "src/popup/popup.css", "src/help/help.css"];

/**
 * The unicode ranges of the Google Fonts "latin" subset of Inter 4.001, the bundled font
 * (see assets/fonts/README.md). Anything outside these ranges is drawn as SVG, never by a
 * system fallback font.
 */
const LATIN_SUBSET: Array<[number, number]> = [
  [0x0000, 0x00ff], [0x0131, 0x0131], [0x0152, 0x0153], [0x02bb, 0x02bc], [0x02c6, 0x02c6], [0x02da, 0x02da],
  [0x02dc, 0x02dc], [0x0304, 0x0304], [0x0308, 0x0308], [0x0329, 0x0329], [0x2000, 0x206f],
  [0x20ac, 0x20ac], [0x2122, 0x2122], [0x2191, 0x2191], [0x2193, 0x2193], [0x2212, 0x2212],
  [0x2215, 0x2215], [0xfeff, 0xfeff], [0xfffd, 0xfffd],
];

describe("English only", () => {
  test("no Japanese, Chinese or Korean characters anywhere in the source or public files", () => {
    const cjk = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/;
    for (const file of [...filesUnder("src"), ...filesUnder("public")]) {
      expect({ file, hit: cjk.test(read(file)) }).toEqual({ file, hit: false });
    }
  });

  test("every data-i18n key in the popup exists in the English file", () => {
    const html = read("src/popup/popup.html");
    const keys = [...html.matchAll(/data-i18n(?:-title|-aria)?="([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) expect({ key, found: typeof lookup(key) === "string" }).toEqual({ key, found: true });
  });
});

describe("one bundled typeface: Inter", () => {
  test("every font-family is the Inter-first token, with system fallbacks", () => {
    for (const file of [...styleFiles, "src/help/help.html", "src/popup/popup.html"]) {
      const text = read(file);
      for (const m of text.matchAll(/font-family:\s*([^;}]+)/g)) {
        const value = (m[1] ?? "").trim();
        expect({ file, value }).toEqual({
          file,
          value: expect.stringMatching(/^("Inter"|var\(--font\)|"Inter", -apple-system.*)$/),
        });
      }
    }
    const tokens = read("src/shared/tokens.css");
    expect(tokens).toMatch(/--font:\s*"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto/);
    for (const fallback of ["Noto Sans", "Liberation Sans", "sans-serif"]) expect(tokens).toContain(fallback);
    // No element may silently fall back to a monospace system font.
    expect(tokens).toMatch(/html, body, button, input, select, textarea, code, kbd, samp, pre \{ font-family: var\(--font\); \}/);
    for (const file of styleFiles) expect(read(file)).not.toMatch(/font-family:\s*monospace/);
  });

  test("the only bundled font file is the Inter variable woff2", () => {
    expect(read("scripts/build.ts")).toContain("inter-latin-variable.woff2");
    expect(read("src/shared/tokens.css")).not.toMatch(/src:\s*url\("(?!fonts\/inter-latin-variable\.woff2")/);
  });

  test("font-weight values are 300, 500, 700, the variable range, or inherit", () => {
    const css = styleFiles.map(read).join("\n");
    for (const m of css.matchAll(/font-weight:\s*([^;}\n]+)/g)) {
      const value = (m[1] ?? "").trim();
      expect(["300", "500", "700", "100 900", "inherit"]).toContain(value);
    }
  });

  test("every non-ASCII character in the visible text is one the font contains", () => {
    const covered = (code: number): boolean => LATIN_SUBSET.some(([a, b]) => code >= a && code <= b);
    const texts = [read("src/popup/popup.html"), read("src/help/help.html"), read("src/i18n/en.ts")];
    for (const text of texts) {
      for (const ch of new Set(text)) {
        const code = ch.codePointAt(0) ?? 0;
        if (code < 128) continue;
        expect({ ch, code: code.toString(16), covered: covered(code) }).toEqual({ ch, code: code.toString(16), covered: true });
      }
    }
  });
});

describe("sharp design", () => {
  test("no CSS rule uses a rounded corner (every border-radius is 0)", () => {
    for (const file of styleFiles) {
      const radii = [...read(file).matchAll(/border-radius:\s*([^;}]+)/g)].map((m) => m[1]?.trim());
      for (const value of radii) expect({ file, value }).toEqual({ file, value: expect.stringMatching(/^0( !important)?$/) });
    }
  });

  test("fonts are loaded from the extension itself, never from the internet", () => {
    expect(read("src/shared/tokens.css")).not.toMatch(/url\("https?:/);
  });
});

describe("four pages and no ratio preview", () => {
  test("the popup has four pages, each with a tab", () => {
    const html = read("src/popup/popup.html");
    for (const n of [1, 2, 3, 4]) {
      expect(html).toContain(`id="page-${n}"`);
      expect(html).toContain(`id="tab-${n}"`);
    }
    expect(html).not.toContain('id="page-5"');
    expect(html).not.toContain('id="tab-5"');
  });

  test("the Settings page is third and the Console is fourth", () => {
    const html = read("src/popup/popup.html");
    expect(html).toMatch(/id="tab-3"[^>]*>[\s\S]*?data-i18n="ui\.tabTools"/);
    expect(html).toMatch(/id="tab-4"[^>]*>[\s\S]*?data-i18n="ui\.tabConsole"/);
  });

  test("the Settings page is split into short groups and the start field is editable", () => {
    const html = read("src/popup/popup.html");
    const ts = read("src/popup/popup.ts");
    const css = read("src/popup/popup.css");
    for (const n of [1, 2, 3]) {
      expect(html).toContain(`id="set-tab-${n}"`);
      expect(html).toContain(`id="set-panel-${n}"`);
    }
    expect(ts).toContain("function goToSettingsGroup(");
    expect(css).toContain(".sub-page.is-active");
    // A sub-option folds away with its parent switch instead of always taking space.
    expect(html).toContain('class="tool-group"');
    expect(html).toContain('class="tool-sub"');
    expect(css).toContain(".tool-group:has(> .tool-row input:not(:checked)) > .tool-sub");
    // Typing a start selects My own start; the field is never disabled.
    expect(ts).not.toContain("namePrefixInput.disabled");
    expect(ts).toContain('nameStyleSelect.value = "custom"');
    // The Console log layout belongs to the Console page, never to the Settings page.
    expect(css).toContain("#page-4 .log");
    expect(css).not.toContain("#page-3 .log");
    // A repeated console line is counted instead of repeated.
    expect(css).toContain(".log-count");
    expect(read("src/shared/job-store.ts")).toContain("LOG_REPEAT_WINDOW_MS");
  });

  test("no code, message, element or style for the ratio preview or the live stage is left", () => {
    const banned = /runPreview|START_PREVIEW|PREVIEW_RESULT|captureScaled|ratio-grid|preview-run|preview-live|class="tile|\.tile\b|screencast|LivePreview|live-view|live-transport/;
    for (const file of filesUnder("src")) expect({ file, hit: banned.test(read(file)) }).toEqual({ file, hit: false });
    expect(existsSync(join(root, "src/capture/preview.ts"))).toBe(false);
  });

  test("the guide page uses the shared tokens and motion helpers", () => {
    expect(read("src/help/help.html")).toContain('href="tokens.css"');
    expect(read("src/help/help.ts")).toContain('from "../popup/motion"');
    expect(read("src/help/help.html")).toContain('id="reading-bar"');
  });

  test("the header stays quiet: only the wordmark and a right-aligned HELP action", () => {
    const html = read("src/popup/popup.html");
    const ts = read("src/popup/popup.ts");
    const css = read("src/popup/popup.css");
    expect(html).not.toContain("head-status");
    expect(ts).not.toContain("headStatus");
    expect(css).not.toContain("head-status");
    expect(css).toMatch(/\.tools\s*\{[^}]*margin-left:\s*auto/);
  });
});

describe("shared interaction and motion language", () => {
  test("every upgraded control gets a visible plate and a press that replays on every click", () => {
    const button = read("src/ui/button.css");
    const hydrate = read("src/ui/button.ts");
    // WAAPI is the SOLE owner of plate opacity: no author CSS rule (especially `!important`)
    // may set it, or it sits above the animation cascade level and silently kills the press.
    expect(button).not.toMatch(/\.ui-btn[^{]*\.ui-btn__press\s*\{[^}]*opacity/);
    expect(button).not.toMatch(/[^a-z]!important\s*;/); // no declaration uses !important
    expect(button).toMatch(/\.ui-btn__press\s*\{[^}]*z-index:\s*1/);
    // WAAPI restarts on pointerdown/keydown; a CSS :active keyframe would not replay on re-click.
    expect(hydrate).toContain('addEventListener("pointerdown"');
    expect(hydrate).toContain('addEventListener("keydown"');
    expect(hydrate).toContain("animation.cancel()");
    expect(read("src/popup/dropdown.ts")).toContain("hydrateButton(this.button)"); // dropdowns hydrate at creation
    expect(hydrate).toContain("WeakSet");
    // Per-keyframe easing, immediate attack, no host scaling or additive composite.
    expect(hydrate).toContain("opacity: 0.28");
    expect(hydrate).toContain('composite: "replace"');
    expect(hydrate).not.toContain('"add"');
    expect(hydrate).not.toContain("scale(.955)");
    expect(hydrate).not.toContain("pointerleave");
    expect(hydrate).not.toContain("offsetWidth");
    for (const cls of [
      "button.tool", "button.swatch", "button.dd-button", "button.swap", "button.tab", "a.help-link", "a.cta",
    ]) expect(hydrate).toContain(cls);
  });

  test("controls without a native pressed state still sink on click", () => {
    const css = read("src/popup/popup.css");
    const dropdown = read("src/ui/dropdown.css");
    for (const rule of [
      ".tab:not(:disabled):active",
      ".segmented label:active",
    ]) expect(css).toContain(rule);
    expect(dropdown).toContain(".dd-option:not([aria-disabled=\"true\"]):active");
    // Dropdown keeps its original direct-button look. The press comes from :hover -> :active only,
    // so it replays on both open and close; aria-expanded must not own the transform.
    expect(css).toContain(".dd-button:not(:disabled):active");
    expect(css).toContain(".dd-button[aria-expanded=\"true\"] { border-color: var(--indigo); }");
    expect(css).not.toContain(':active:not([aria-expanded="true"])');
    expect(css).not.toContain(".dd-face");
    expect(read("src/popup/dropdown.ts")).not.toContain("replayPressPop");
    expect(read("src/pages/annotate.css")).toContain(".tool:active");
  });

  test("badge and seal pops are gentle and unhurried, not a fast rotation bounce", () => {
    const motion = read("src/ui/motion.css");
    const popup = read("src/popup/popup.css");
    expect(motion).toMatch(/@keyframes seal-pop\s*\{[^}]*scale\(\.94\)/);
    expect(motion).not.toMatch(/@keyframes seal-pop[\s\S]{0,220}rotate/);
    expect(motion).toMatch(/\.tab\[aria-selected="true"\] \.seal \{ animation: seal-pop \.58s/);
    expect(motion).toMatch(/\.guide\[data-reveal\]\.is-in \.seal \{ animation: seal-pop \.68s/);
    expect(popup).toContain("animation: bump .6s");
    expect(popup).toContain("animation: spin .7s");
  });

  test("sheens are visible on ink-toned and cream surfaces, and the spring is sampled in CSS", () => {
    const tokens = read("src/shared/tokens.css");
    const motion = read("src/ui/motion.css");
    expect(tokens).toMatch(/--shimmer:\s*rgba\(255, 255, 255, \.\d+\)/);
    expect(tokens).toMatch(/--shimmer-ink:\s*rgba\(194, 64, 43, \.\d+\)/);
    expect(motion).toContain("var(--shimmer-ink)");
    expect(motion).toContain("@keyframes deal-in");
    // A 13-stop sampled spring with a small overshoot replaces the old 6-stop robotic pop.
    expect(tokens).toContain("1.08 41.7%");
    expect(motion).toContain("var(--t-sheen)");
    expect(tokens).toContain("--t-sheen: 1800ms");
    // No shimmer host may be left without a clipping ancestor.
    for (const host of [".primary", ".cta", "#save-size", ".help-link", ".swap", ".ghost", ".dd-button"]) {
      expect(motion).toContain(host);
    }
  });

  test("the annotation editor uses editable styles, layers and isolated blend modes", () => {
    const ts = read("src/pages/annotate.ts");
    const html = read("src/pages/annotate.html");
    const css = read("src/pages/annotate.css");
    // Shared Style object editing existing marks.
    expect(ts).toContain("interface Style");
    expect(ts).toContain("applyStyleField");
    expect(ts).toContain("multiply");
    expect(ts).toContain("luminosity");
    // Layers with visibility/lock/reorder.
    expect(ts).toContain("layerOp(");
    expect(ts).toContain("shape.locked");
    expect(ts).toContain("shape.visible");
    // Configurable arrowheads including their math.
    expect(ts).toContain('type ArrowHead');
    expect(ts).toContain('case "diamond"');
    expect(ts).toContain('case "circle"');
    // Isolated blending via a cropped offscreen buffer; highlights blend in place so multiply
    // still sees the screenshot underneath instead of a transparent buffer.
    expect(ts).toContain("layerBuffer");
    expect(ts).toContain("globalCompositeOperation = mode");
    expect(ts).toContain('const isolatedBlend = shape.tool !== "eraser"');
    expect(ts).toContain('shape.tool === "highlight"');
    // Text has full shadow controls and previews them in the inline editor.
    expect(ts).toContain("shadowOffsetX");
    expect(ts).toContain("shadowOn");
    expect(html).toContain('id="shadow-on"');
    expect(html).toContain('id="shadow-x"');
    expect(html).toContain('id="shadow-blur"');
    expect(html).toContain('id="shadow-opacity"');
    expect(html).toContain('id="shadow-preset"');
    expect(ts).toContain("SHADOW_PRESETS");
    expect(ts).toContain("applyStylePatch");
    // Rect and Ellipse can wear the Area/Element picker overlay as a per-mark style.
    expect(html).toContain('id="look-seg"');
    expect(ts).toContain('type Look = "normal" | "overlay"');
    expect(ts).toContain("OVERLAY_VEIL");
    expect(ts).toContain("paintOverlayFrame(");
    // Named presets: built-in Spectra looks, and user presets that persist in local storage.
    expect(html).toContain('id="preset-row"');
    expect(html).toContain('id="preset-save"');
    expect(ts).toContain("BUILT_IN_PRESETS");
    expect(ts).toContain("annotatePresets");
    expect(ts).toContain("sanitizeStyle");
    // Every drawing tool carries Spectra looks; the eraser is a plain erase tool and gets none.
    expect(ts).not.toMatch(/tools: \[[^\]]*"eraser"/);
    for (const id of ["sumi", "sketch", "shu-wash", "frame", "tint", "heading", "redact"]) {
      expect(ts).toContain(`id: "${id}"`);
    }
    expect(ts).toContain('tools: ["blur", "pixelate"]');
    // Blur results are cached per mark so repaints and drags do not re-blur the whole capture.
    expect(ts).toContain("paintBlur(");
    expect(ts).toContain("BLUR_CACHE_BYTES");
    expect(ts).toContain("BLUR_CACHE_ENTRIES");
    expect(ts).toContain("BLUR_FULL_MAX_BYTES");
    expect(ts).toContain("BLUR_TARGET_PIXELS");
    expect(ts).toContain("function forgetBlur(");
    expect(ts).toContain("function releaseCanvas(");
    expect(ts).toContain("blurScaleFor(");
    expect(ts).toContain("clearBlurCache()");
    // An effect samples exactly the visible part of its mark, so an edge never stretches it.
    expect(ts).toContain("clipToCapture(");
    // A selected line, arrow or pen stroke is grabbable inside its box, not only near its ink;
    // an unselected stroke's box is not a target at all.
    expect(ts).toContain('shape.kind !== "path" && shape.kind !== "line"');
    expect(ts).toContain("selected.has(shape.id)");
    // Rulers sit in the margin outside the capture, never over its pixels.
    expect(css).toContain("top: -18px");
    expect(css).toContain("left: -18px");
    // Tools and Effects share the popup's segmented plate: one dark highlight slides under
    // the selected tab, instead of the old vermilion underline on a pale label.
    expect(html).toContain('<div class="tool-tabs" id="tool-tabs"');
    expect(html).toContain('<span class="thumb" aria-hidden="true"></span>');
    expect(css).toContain(".tool-tabs .thumb");
    expect(css).toContain("translateX(var(--thumb-x, 0px))");
    expect(css).toContain("transition: transform .6s var(--ease-spring), width .6s var(--ease-spring)");
    expect(css).toContain("animation: squish-x .55s var(--ease)");
    expect(css).toContain('.tool-tab[aria-selected="true"] { color: var(--on-btn); }');
    expect(css).not.toContain(".tool-tab::after");
    expect(ts).toContain('import { pulse } from "../popup/motion";');
    expect(ts).toContain("placeToolThumb(");
    expect(ts).toContain('toolTabsGroup.style.setProperty("--thumb-x"');
    // Text alignment moves the lines inside the block, and the inline editor starts on it.
    expect(ts).toContain("function lineStart(");
    // The canvas and the inline editor place a line through that one helper.
    expect(ts).toContain("lineStart(s, layout.widths[i]!)");
    expect(ts).toContain("lineStart(style, width)");
    expect(ts).not.toContain("blockLeft");
    expect(ts).toContain("textEntryAt");
    // One-shot tools hand control back to Select; layers can be reordered by drag or keyboard.
    expect(html).toContain('id="one-shot"');
    expect(ts).toContain("ONE_SHOT");
    expect(ts).toContain("reorderLayer");
    expect(ts).toContain("row.draggable = true");
    // Custom inspector with no native colour UI.
    expect(html).toContain('id="stroke-hex"');
    expect(html).toContain('id="eyedrop"');
    expect(html).toContain('id="blend-btn"');
    expect(html).toContain('id="layer-list"');
    expect(css).toContain(".sc-range::-webkit-slider-thumb");
    expect(css).not.toContain("accent-color");
    // The painted slider maps the native thumb's travel and never transitions its fill.
    expect(css).toContain("calc(8px + (100% - 16px) * var(--pct))");
    // Dim is its own amount and direction, and works with either mark look.
    expect(ts).toContain('dimTarget: "outside" | "inside"');
    expect(ts).toContain("DEFAULT_DIM");
    expect(ts).toContain("isDimmed(");
    expect(html).toContain('id="dim-seg"');
    expect(html).toContain('id="dim"');
    // Text starts in the Spectra signature and reaches headline sizes.
    expect(ts).toContain("MAX_FONT_SIZE");
    expect(ts).toContain('id: "hero"');
    expect(ts).toContain("toolDefaults.text.shadowColor = OVERLAY_ACCENT");
    // A handle press becomes a resize only after movement, so small marks stay clickable.
    expect(ts).toContain("PendingHandle");
    expect(ts).toContain("HANDLE_SLOP");
    // The three menus share one open/close helper, so their reveal and stagger cannot drift.
    expect(ts).toContain('menu.panel.classList.add("is-open")');
    expect(ts).toContain("dropdowns.push(blendMenu, fontMenu, previewMenu)");
    expect(html).toContain('href="dropdown.css"');
    expect(read("src/popup/popup.html")).toContain('href="dropdown.css"');
    expect(html).toContain('class="dd-panel" id="blend-list"');
    expect(read("src/ui/dropdown.css")).toContain(".dd-panel.is-open .dd-option");
    // Tools and redaction effects live in separate tabs.
    expect(html).toContain('id="tab-tools"');
    expect(html).toContain('id="tab-effects"');
    expect(html).toContain('data-pane-panel="effects"');
    expect(ts).toContain("showToolPane(");
    expect(ts).toContain("syncToolTab(");
    // Sizes are sliders, and the dim colour is editable.
    expect(html).toContain('id="width-range"');
    expect(html).not.toContain('id="width-stepper"');
    expect(html).toContain('id="dim-well"');
    expect(html).toContain('id="dim-hex"');
    expect(ts).toContain("dimColor");
    // Installed fonts can be enumerated and previewed live.
    expect(html).toContain('id="font-btn"');
    expect(html).toContain('id="font-panel"');
    expect(ts).toContain("queryLocalFonts");
    expect(ts).toContain("chrome.fontSettings");
    expect(ts).toContain("getFontList()");
    expect(JSON.parse(read("public/manifest.json")).permissions).toContain("fontSettings");
    expect(ts).toContain("document.body.append(blendList, fontPanel)");
    expect(ts).toContain("renderFontOptions");
    expect(ts).toContain("previewFont");
    expect(ts).toContain("fittedFontSize");
    expect(html).toContain('min="8" max="2400"');
    // The 8K dim scrub composites a display-resolution preview instead of repainting the capture.
    expect(ts).toContain("startDimPreview");
    expect(ts).toContain("renderDimPreview");
    expect(css).toContain(".dim-preview");
    // Wheel zooms at the pointer and the middle button pans.
    expect(ts).toContain('stage.addEventListener("wheel"');
    expect(ts).toContain('event.button !== 1');
    expect(ts).toContain("is-panning");
  });

  test("the inspector is tool-context-sensitive with multi-select and cancellable live preview", () => {
    const ts = read("src/pages/annotate.ts");
    const html = read("src/pages/annotate.html");
    // Two-mode panel: per-tool options and selection properties.
    expect(ts).toContain("TOOL_CONTROLS");
    expect(ts).toContain("ctrl-");
    expect(ts).toContain("toolDefaults");
    expect(html).toContain('id="ctrl-font"');
    expect(html).toContain('id="ctrl-fill"');
    // Multi-selection model with all/deselect/invert.
    expect(ts).toContain("const selected = new Set<number>()");
    expect(ts).toContain("function selectAll");
    expect(ts).toContain("function deselectAll");
    expect(ts).toContain("function invertSelection");
    // Mixed values never lie about a selection.
    expect(ts).toContain("const MIXED = Symbol");
    expect(ts).toContain('=== MIXED ? "Mixed"');
    // Live preview transaction and explicit NULL fill.
    expect(ts).toContain("beginTx(");
    expect(ts).toContain("previewValue(");
    expect(ts).toContain("cancelTx(");
    expect(ts).toContain("fill: string | null");
    expect(html).toContain('id="fill-clear"');
    // Resize handles are actually wired.
    expect(ts).toContain('overlay.addEventListener("pointerdown", onHandleDown)');
  });
});

describe("brand files are safe to embed", () => {
  test("the mascot and mark SVGs have no scripts, no event handlers, and no remote links", () => {
    for (const file of ["brand/spectra-mascot.svg", "brand/spectra-mark.svg"]) {
      const svg = read(file);
      expect(svg).not.toMatch(/<script/i);
      expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
      expect(svg).not.toMatch(/(href|src)="https?:/i);
    }
  });
});

describe("bundled font and manifest keyboard commands", () => {
  test("the Inter variable font and its OFL licence are present (see assets/fonts/README.md)", () => {
    const font = join(root, "assets/fonts/inter-latin-variable.woff2");
    expect(existsSync(font)).toBe(true);
    expect(readFileSync(font).length).toBeGreaterThan(20000);
    expect(existsSync(join(root, "licenses/INTER_OFL-1.1.txt"))).toBe(true);
    expect(read("assets/fonts/README.md")).toContain("4.001");
  });

  test("the build copies the font from assets/fonts, not from the npm package", () => {
    const build = read("scripts/build.ts");
    expect(build).toContain("assets/fonts");
    expect(build).toContain("INTER_OFL-1.1.txt");
    expect(build).not.toContain("@fontsource");
  });

  test("source assets required by the preflight are present", () => {
    expect(readdirSync(join(root, "docs/screenshots")).filter((f) => f.endsWith(".png")).length).toBeGreaterThan(0);
    expect(existsSync(join(root, "licenses/THIRD_PARTY_LICENSES.txt"))).toBe(true);
    expect(existsSync(join(root, "licenses/INTER_OFL-1.1.txt"))).toBe(true);
    expect(existsSync(join(root, "assets/fonts/inter-latin-variable.woff2"))).toBe(true);
  });

  test("only the Inter font is bundled, with all licence texts grouped in licenses/", () => {
    expect(readdirSync(join(root, "assets/fonts")).filter((f) => f.endsWith(".woff2"))).toEqual([
      "inter-latin-variable.woff2",
    ]);
    expect(readdirSync(join(root, "licenses")).filter((f) => f.endsWith(".txt")).sort()).toEqual([
      "INTER_OFL-1.1.txt",
      "THIRD_PARTY_LICENSES.txt",
    ]);
  });

  test("shortcuts are declared once, with at most four suggested keys, and no context-menu permission", () => {
    const manifest = JSON.parse(read("public/manifest.json"));
    const commands = manifest.commands as Record<string, { suggested_key?: Record<string, string>; description?: string }>;
    expect(Object.keys(commands).sort()).toEqual([
      "capture-element", "capture-fullpage", "capture-last", "capture-region", "capture-visible",
    ]);
    let suggested = 0;
    for (const [name, command] of Object.entries(commands)) {
      expect(command.description, `${name} needs a description`).toBeTruthy();
      if (command.suggested_key) suggested += 1;
      for (const [platform, key] of Object.entries(command.suggested_key ?? {})) {
        expect(["default", "windows", "mac", "linux", "chromeos"]).toContain(platform);
        expect(key, `${name} on ${platform}`).toMatch(/^(Ctrl|Alt|Command|MacCtrl|Shift)\+/);
      }
    }
    // Chrome refuses to load an extension that suggests a key for more than four commands, so the
    // fifth command (the saved mode) ships unbound and is bound on the browser's own page.
    expect(suggested).toBe(4);
    expect(commands["capture-last"]?.suggested_key).toBeUndefined();
    expect(commands["capture-visible"]?.suggested_key?.["default"]).toBe("Alt+Shift+V");
    expect(commands["capture-region"]?.suggested_key?.["default"]).toBe("Alt+Shift+A");
    // Windows itself claims Alt+Shift+A, and Chrome then drops the suggestion without a word
    // (measured: getAll returns an empty shortcut), so the area pick has its own Windows key.
    expect(commands["capture-region"]?.suggested_key?.["windows"]).toBe("Alt+Shift+D");
    expect(manifest.permissions).not.toContain("contextMenus");
    // Chrome cannot rebind a shortcut in code, so the popup opens the browser's own page for it.
    expect(read("src/popup/popup.ts")).toContain("chrome://extensions/shortcuts");
    // The shortcuts themselves are handled by the service worker, not by a popup key handler.
    expect(read("src/background/service-worker.ts")).toContain("chrome.commands.onCommand.addListener");
    // A shortcut press is its own confirmation, so a large capture from the keyboard starts
    // instead of waiting for a second press that no popup is there to receive.
    expect(read("src/background/service-worker.ts")).toContain("captureOptionsFromPrefs(prefs, mode ?? prefs.mode, true)");
  });
});

describe("the MV3 validator stays typed", () => {
  test("scripts/validate.ts keeps the narrow Manifest interface and never falls back to any", () => {
    const validate = read("scripts/validate.ts");
    expect(validate).toContain("interface Manifest {");
    expect(validate).toContain("as Manifest;");
    // The interface must keep listing the fields the validator reads, not widen to an index type.
    for (const field of [
      "manifest_version?: number;",
      "permissions?: string[];",
      "background?: { service_worker?: string; scripts?: string[] };",
      "action?: { default_popup?: string; default_icon?: Record<string, string> };",
      "icons?: Record<string, string>;",
      "content_security_policy?: { extension_pages?: string };",
    ]) {
      expect(validate).toContain(field);
    }
    expect(validate).not.toContain("Record<string, any>");
    expect(validate).not.toMatch(/\bany\b/);
  });
});

