# Testing (version 0.8.0)

This file records what was run, what passed, and what was **not** run. A test is only called passing when it actually ran.

## 0.8.0 — editor scrub, layer-correct effects and toolbar pass

- **8K DIM scrub measured, then fixed.** A probe seeds a 7680×4320 capture through the real popup
  store, opens the editor, and drives 90 DIM changes with Chromium started with `--disable-gpu` and
  `--disable-accelerated-2d-canvas`. Before the change: p50 41 ms, p95 41.9 ms, max 44.7 ms, 82/90
  frames over 33 ms. With the display-resolution dim preview and one full repaint on commit: p50
  16.6 ms, p95 22.3 ms, max 31.2 ms, 0/90 frames over 33 ms. This is a software-canvas measurement,
  so it is a floor rather than a GPU promise.
- **Layer-correct dim and effects.** The Playwright suite creates a dimmed rectangle and a text layer,
  then samples the text's brightest pixels to prove text above the veil stays bright and the same
  text below it dims. It also checks the dim colour field changes the veil without touching the
  frame, and that a blur placed above the dim samples the dimmed scene rather than the capture.
- **Shared dropdown, tabs and sliders.** Unit rules assert that `ui/dropdown.css` exists, is linked
  by both pages and owns the panel/option/group styles; that the toolbar has Tools/Effects tabs with
  blur and pixelate only in Effects; that no block-size chips or stepper remain; and that the DIM
  preview, system-font scan, font hover preview and middle-button pan hooks are present. The
  annotation Playwright suite switches tools across both tabs and draws with every one.
- **Font menu.** The suite opens FONT, searches a curated system family, asserts a searchable row,
  its in-face preview and the live sample line, hovers it to preview the selected text, and applies
  it; the family is stored
  by name. Installed families come from `chrome.fontSettings.getFontList()` (the manifest declares
  `fontSettings`), with `queryLocalFonts` kept as a fallback. The list therefore depends on the fonts
  installed on the machine. The curated families and hover preview are covered by the suite.
- **Menu highlight and scrolling.** Blend and FONT rows use the shared `.dd-option.is-active` rail on
  hover. Only the family rows scroll; the suite scrolls that list and asserts the search field and
  the sample stay inside the panel, so no row can appear behind them. Font rows are fitted by an
  IntersectionObserver so the first open does not lay out every installed family at once.
- **Live previews leave nothing behind.** The suite scrubs the text size up and back down, hovers
  several font families, and hovers a blend row, then compares the canvas pixel by pixel with a full
  repaint of the same scene; a preview that forgets a frame it painted fails the comparison. It also
  asserts a blend hover actually changes the canvas and that leaving the row restores it.
- **Wheel zoom and middle pan.** Playwright scrolls over the stage and asserts the zoom level changed,
  zooms until the stage overflows, middle-drags and asserts the scroll position moved, then fits again
  and resets scroll so later coordinate-based draws stay accurate.
- **Verification.** Typecheck, unit suite, MV3 build/validation and all six Playwright suites pass.
  Screenshots are regenerated from the built extension; the 8K probe is a temporary measurement and
  is not part of the suite.

## 0.8.0 — editor workflow, effects, layers and page detection

- **One-shot tools.** Line, Arrow, Rect, Ellipse, Blur, Pixelate and Text now finish by selecting the
  new mark and returning to Select. The footer switch turns this off for repeated shapes. The
  Playwright suite checks both states and that Pen, Highlight and Eraser stay active.
- **Text shadow.** Toggle, five presets, X/Y offset, blur, opacity and colour are available for text
  and selected text, previewed in the inline editor, included in hit-test bounds and measured for the
  selection frame. The suite checks the toggle, offset/blur/opacity changes, a preset and the colour
  commit on real pixels.
- **Dim, either direction.** Rect and Ellipse expose DIM with Outside, Inside and Off plus an amount
  slider that is independent of the mark's opacity. The suite reads the canvas corner to prove the
  outside veil follows only the dim amount, that Inside leaves the surround clear, and that Off
  keeps the Overlay frame in place.
- **Display-resolution blur preview.** With canvas acceleration disabled, a browser probe seeds a
  7680 × 4320 capture, drags a blur mark and scrubs `#width-range`: drag frames held at 33 ms and
  the scrub's slowest frame fell from 217 ms to 33 ms, with the exact full-resolution blur still
  painted once on release.
- **Text looks and sizes.** Text starts white over a hard vermilion shadow, sizes reach 2400 px, and
  ten preset combinations (Hero, Poster, Title, Heading, Label, Stamp, Quote, Note, Caption,
  Footnote) differ in family, weight, alignment and shadow.
- **Small marks and menus.** A handle press only becomes a resize after movement, so small text can
  be tapped and double-tapped into its editor; the Blend menu uses the popup dropdown's clip reveal,
  dealt-in options and hover rail, and the painted slider thumb maps the native thumb's travel.
- **Highlight and effects.** Highlights are precisely hit-tested, selectable, and expose colour,
  size, dash, opacity and blend; the default is Difference and it mixes with the screenshot underneath.
  Blur, Pixelate and Eraser gained Opacity (strength / partial restore). Pen and Text gained Blend.
  The suite checks a highlight selection, its Difference default, a Screen change and the effect
  strength slider.
- **Colour picker and sliders.** The colour block opens one shared popover with an SV field, hue
  strip, hex input, 24 swatches, recents and an eyedropper; Done/click-outside commits one undo step,
  Esc cancels, No fill clears a fill. Sliders keep their transparent native range over a painted
  notched rail so pointer mapping and keyboard access are unchanged. The suite opens the shadow
  picker, previews a swatch on real pixels and asserts the committed value.
- **Undo covers style edits.** History snapshots both marks and every tool's remembered options, so
  changing a colour, size, blend or shadow with nothing selected is undoable, as is a selection
  style edit; Ctrl/Cmd+Z also works from the hex and slider fields.
- **Text finishing.** Esc, Ctrl/Cmd+Enter and clicking away all commit the words instead of discarding
  them; Esc keeps the mark selected, and undo/redo remove and restore it.
- **Consistent output receipt.** Area and Element show "Up to W × H px · FORMAT · DPR×" instead of a
  bare format string; the popup suite checks all three receipt shapes.
- **Layers.** Rows have a drag grip, tool kind, colour chip and stable names. Drag-and-drop and
  Alt+Up/Down reorder the visual layer order as one undo step; buttons use the same block move.
  The suite checks two layers, keyboard reorder, status text and undo restoration.
- **Keyboard and zoom.** T and E join the 1–9 tool shortcuts; 0, +/− and Ctrl/Cmd+wheel fit/zoom.
  The guide and footer list the actual keys.
- **Unsupported pages.** `file://` reports LOCAL_FILE, extension pages report the new EXTENSION_PAGE,
  and known browser stores are refused before attach as RESTRICTED_URL. Unit tests cover every
  classification, including store hosts and URL-less tabs. The popup shows the precise reason and
  never leaves CAPTURE stuck.
- **Hover preservation.** `e2e:pw:hover` drives the real Area picker over a CSS-only hover menu,
  moves the pointer away to draw the box, applies the preserved state, samples the actual screenshot
  pixels, checks it survives viewport emulation, and verifies cleanup removes both the force and the
  marker attributes. It repeats the check in Element mode and covers the Visible/Full page path
  (`markCurrentHover`) on a hovered button.
- **Verification.** Typecheck, unit suite, MV3 build/validation and all six Playwright suites pass;
  screenshots are regenerated from the final build. The real OS download dialog remains manual.

## 0.8.0 — editor customisability and dropdown pop

- The popup Playwright suite verifies that a fresh install selects the detected monitor resolution in
  the width/height inputs, and that clicking CAPTURE on a `file://` tab, an extension page or a
  browser-store page refuses immediately with its specific Console message while leaving the button
  enabled (no stuck "Capturing" state).

## Earlier — capture failures, full-page-only lazy images, zoom restore

- A plain browser error no longer becomes `[UNKNOWN]`: `toCaptureError()` maps it to `CAPTURE_FAILED`
  with a sanitised technical detail (URLs stripped). The tiled-capture path now decodes
  raw CDP base64 directly and wraps OffscreenCanvas/encoding failures in `CaptureError`, which was the
  most likely plain throw at the "Capturing" step.
- Capturing while the extension's own Guide page is active now reports `LOCAL_FILE` in the Console and
  leaves CAPTURE enabled; the popup no longer substitutes a different web tab. The worker's
  `LOCAL_FILE` gate remains as defence in depth.
- Lazy-image warm-up now runs only in Full page mode (ignored in Visible/Area/Element), uses
  `document.scrollingElement`, waits up to 2.5 s for pending images, verifies scroll restoration and
  reports it truthfully. Tests cover both the full-page and ignored-mode cases.
- A zoomed tab is normalised to 100% before capture and its original zoom restored in cleanup on
  both success and failure; unit tests assert the exact `setZoom` sequence and the failed-reset path.

## Earlier — local files, zoom and lazy images

- `LOCAL_FILE` is a new stable error code with its own message. Unit tests verify that `file://`,
  `chrome-extension://` and `moz-extension://` are classified separately from `chrome://`, and that a
  local-file tab is refused before any debugger attach.
- The popup passes the active tab (including restricted ones) to the worker instead of substituting a
  different web tab; a Playwright check covers the zoom-warning path with a stubbed 150% zoom, the
  reset button calling `chrome.tabs.setZoom(tabId, 1)`, and the warning clearing afterwards. A unit
  test checks that a zoomed tab logs a Console warning but still captures.
- The lazy-image scroll expression now records and restores the original scroll position and pauses
  300 ms per step; unit assertions check the expression contains `originalY` and the restored message.
- Version identifiers were synchronised across the manifest, package.json, README, INSTALL, guide,
  banner, docs and integration checklist. All screenshots were regenerated.

## 0.8.0 — editor customisability and dropdown pop

- `e2e:pw:annotate` drives the editor end-to-end: every tool, the selection-aware panel
  (pen/text/arrow/rect/blur expose different controls), the Overlay mark style (Rect/Ellipse dim the
  capture outside the mark, the veil pixel is measured, Normal restores fill/dash), the preset chips
  (every drawing tool offers at least three built-in looks, the eraser none, and a look applies to the
  tool options in one undo step), the veil staying put when an overlay mark's opacity changes,
  saving a custom preset and finding it
  in a second editor tab before deleting it, per-mark size labels and painted size sliders,
  zero native number inputs, the geometric creation frame/W×H badge (and no frame for freehand),
  multi-select (all/deselect/invert), live preview with Escape cancel, fill set/clear/set, resize via
  the corner handle, editable stroke/blend/width, arrowheads on Line and Arrow, undo/redo without a
  phantom step from a plain selection click, inline text, text resize and double-click text editing.
  It also picks a 1 px line up to 8 screen px away, drops an eraser stroke that covered no mark
  (no layer, no undo step), merges quick pen strokes into one layer with the toggle on and splits
  them with it off, snaps a rectangle corner to the canvas centre with a visible guide, hides the
  rulers and snapping with the Guides switch, and aligns a text mark with the TYPOGRAPHY row.
  It picks a diagonal line by its ink (8 screen px), then grabs it inside its box away from its
  ink; an unselected line's box leaves an empty-canvas click alone. It also measures that both rulers
  sit outside the capture, and that a centred mark's inline editor opens on the block rather than
  starting at the click and running right.
- Rulers and the snapping guides are extra canvases and a DOM overlay inside `#canvas-wrap`, so the
  Playwright suites address the picture as `#canvas`; a bare `canvas` locator is ambiguous.
  It also covers keyboard shortcuts after a tool click, Fit/zoom, the enabled Save button and its
  download completion, IndexedDB consumption and a 3000 px capture. It checks 16 blend modes, 24
  picker swatches, the picker's live preview/commit, Esc-committed text with undo/redo and undo of a
  tool-option colour change and Shift-squaring a rectangle through the W×H badge.
- A runtime probe confirmed the old bugs before fixing: the resize handle was hit-tested correctly but
  had no `pointerdown` listener (the canvas listener never received its events), and the inspector showed
  "NEW MARK" for every tool. Both are now covered by the Playwright suite.
- The popup test samples the dropdown button's own computed transform on both the opening and closing
  click and asserts comparable travel (~2–3 px), catching the old bug where `:active` was gated on
  `:not([aria-expanded])` so closing produced no geometric motion. A runtime check also confirmed the
  restored look: 2 px border, field fill, hard shadow, chevron, no wrapper element.
- Confirmed capture fixes: the tiled path now applies the large-capture confirmation gate, and the
  editor's resize math, zero-width commit check and download-listener race were corrected.

## Earlier — annotation editor repair

- **Save works.** The editor's Save button was left disabled after the image loaded, so the save path
  could never run. It is enabled on decode and the download listener no longer misses a completion
  that lands before `downloads.download()` resolves.
- **Arrowheads paint.** They inherited the mark's nullable fill, so the default (no fill) drew them
  transparent. Heads now use the stroke colour, Line supports them too, and the geometry is shared.
- **Text metrics match rendering.** Text no longer carries a second, dead size field; bounds, hit
  testing, the selection frame and the resized font all use the rendered `fontSize`, and the inline
  editor is scaled to the fitted canvas.
- **Selection-aware inspector.** Controls come from the selected marks (arrowheads for lines/arrows,
  fill for boxes, typography for text, width only for blur/pixelate/eraser). Size presets follow the
  selected mark's tool rather than the active toolbar tool.
- **Keyboard works after a tool click.** Only real text fields swallow shortcuts; digits, Delete,
  Escape, undo/redo and zoom still work while a button has focus.
- **Undo is granular.** A click without movement adds no history step; visibility and lock changes
  are undoable; aborted gestures restore both the shape list and the redo stack.
- **Rendering stays smooth.** The base image is cached, pointer moves repaint only the dirty region,
  and the layer list is no longer rebuilt on every animation frame. The canvas fits the stage and has
  Fit / zoom controls, and tool defaults scale with the capture so 2×/4K marks are visible.
- **Handoff has no quota ceiling.** `pending-image.ts` now writes one single-use IndexedDB record per
  slot instead of 900,000-character `storage.session` chunks (12 chunks exceeded the 10 MB quota).
- **`e2e:pw:annotate` covers the repaired paths:** every tool, panel gating, multi-select, text
  editing and resizing, arrowheads on Line, keyboard after a tool click, no-op click undo, zoom,
  Save/download completion, IndexedDB consumption, and a 3000 px capture. It is wired into
  `build:dev`. Hairline picking, empty eraser strokes, stroke merging, guides and text alignment
  joined that list in 0.8.0.
- Highlight was a real no-op (styled but never drawn); the browser test catches that class of bug.
- The lazy-image warm-up now uses the capture timeout for its single long `Runtime.evaluate` instead
  of the 20 s command timeout, so long pages no longer abort mid-scroll with the visitor's tab left
  scrolled down.
- Press feedback was reworked: the plate is WAAPI-owned (no CSS `!important` overriding it), an
  immediate attack to a visible 0.28 peak, dropdowns hydrate at creation and editor controls are
  hydrated too. The popup Playwright test now samples real opacity (>0.15) on both a dropdown and a
  tab, not just the existence of an Animation object. The `box-shadow` focus-pulse loop was removed.
- The editor test now asserts that freehand tools show no selection box, that colours apply to every
  tool, and that Clear enables once marks exist. All three were real regressions.

## 0.8.0 — interaction and motion

- Unit rules guard the shared press language: every hydrated control carries a press plate above its
  background, tabs/dropdown triggers/menu options/segmented labels and annotation tools have an
  `:active` state, and the plate is no longer stacked behind opaque buttons (the reason their clicks
  looked dead).
- The popup Playwright suite clicks a dropdown twice and samples the plate's real opacity (above
  0.15) and the **host**'s computed transform on both the opening and the closing click. The host
  check matters: an earlier fix animated only a faint plate blip, which technically fired on every
  click but was visually imperceptible. A browser diagnostic measured the real computed transform and
  opacity across open/close/reopen to confirm the squeeze and fill are visible each time.
- Seal and badge pops are guarded against regression: scale-only keyframes, no rotation bounce, the
  13-stop spring token, and the slower `.58s` / `.68s` durations.
- Sheen rules are checked for both tokens (`--shimmer` on ink-toned hosts, `--shimmer-ink` on cream ones),
  the sheen timing scale (`--t-sheen: 1800ms`), the page-group `deal-in` stagger, and that every
  sheen host is clipped.
- The header is now guarded in the opposite direction: no status plate may creep back, and HELP stays
  right-aligned.
- Popup, guide, picker and message-flow Playwright suites all pass; screenshots were regenerated from
  the final build.

## 0.7.1 — older test folders refreshed

- `development/tests/integration/README.md` was a v0.4.0 manual checklist: it referenced an
  "Advanced" section that no longer exists, skipped step 8, and described a multi-browser
  matrix. It is updated to the current version, Chromium-only, and covers the four capture modes,
  the Monitor preset, all six Settings switches, the picker visuals and the picker-timeout default.
- Fixed a real bug in `development/tests/e2e/ui-snapshots.ts`: the console-open scenario clicked a
  non-existent `#console-toggle`; it now clicks tab 4. The fixture docs use the current "Scroll for
  lazy images" label, and the raw-CDP double matches the `CdpTransport` signature.

## 0.7.1 — active tab highlight

- The popup Playwright suite checks that the selected page-tab card has its own `--tab-active`
  background token (distinct from the generic selection tint), and that the active tab's computed
  background differs from an inactive tab. Earlier seal-shadow edits
  were reverted — the reported problem was the tab card highlight, not the number badge.
- A regression check also confirms no `[data-magnetic]` elements remain; the fractional-pixel
  pointer transform that blurred labels on hover was removed.

## 0.7.1 — security review and code sweep

- A focused, source-first security review found no exploitable trust-boundary violation: no web page
  can send runtime messages (no `externally_connectable`), all CDP expressions interpolate only
  allow-listed booleans, object construction is explicit-field (pollution-safe at the boundary),
  and there are no DOM-injection sinks. Applied its hardening notes anyway: countdown seconds are
  allow-listed at the interpolation point, target tab ids must be non-negative integers, stored
  filenames are re-sanitized before download.
- Code sweep fixes with tests: tile height now derives from density so 2×/3× full pages stay under the
  16k device-pixel cap; Element picks ignore non-primary clicks; inherited/polluted prototype
  properties cannot enter prefs; the saved-size dropdown label refreshes; picker cleanup runs at the
  start of every capture and during worker recovery; and the picker promise is always settled so a
  forced cleanup cannot hang the capture. The unreachable native-picker path and unused strings were
  removed.

## 0.7.1 — continuous overlay motion, fades and picker timeout

- The overlay now runs two infinite, lightweight animations while picking: one smooth opacity pulse
  shared by all four corner brackets (two-keyframe alternate ease, no stepped stops) and a small
  accent square tracing the whole selection perimeter. The picker Playwright suite samples computed
  styles 260 ms apart in a real browser and asserts the runner has moved and the bracket opacity has
  changed — proving the loops are live, not merely registered.
- Overlay and Element highlight fade in (0.22 s / 0.18 s); a successful pick plays a settle and fades
  out before the overlay is removed. The suite asserts the Element box has an `opacity` transition,
  reaches opacity 1 over a target and returns to 0 when the pointer is over empty space.
- `pickTimeout` defaults off: `pickRegion` receives a 24 h CDP ceiling rather than 60 s, and the
  `withTimeout` wrapper uses the same value, so the pick waits for the user. Unit tests cover the
  new `Prefs`/`CaptureOptions` field and its default.
- The Tools screenshot filenames were renamed to `popup-settings*`/`settings-list*`; all guide links,
  the generator and the docs index were updated, and the overlay screenshots were regenerated.

## 0.7.1 — picker performance and soft motion

- Research into the reported stutter pointed at paint-heavy work: a full-viewport `inset 0 0 0 9999px`
  shadow, a continuously animated `box-shadow`, and unthrottled geometry writes on every
  `pointermove`. The veil is now a single translucent background, box-shadows are static, motion is
  `opacity`-only, and both pickers batch pointer work into one `requestAnimationFrame` per frame.
- The picker Playwright suite guards this: it asserts the veil has no inset shadow and a plain
  translucent background, that no animation has a `boxShadow` keyframe, and that only bracket
  opacity pulses run with motion on.
- The element bounce was softened: the 0.28s geometry transition has no overshoot, the scale stretch
  was removed, and the settle is a brief opacity flash on a dedicated layer. The test asserts the
  transition duration, the presence of the opacity flash, and the absence of any `transform`
  keyframe on the highlight box. Research references: Motion's transform/opacity guidance and
  React Bits' magnet/settle patterns (inspiration only — no third-party code used).

## 0.7.1 — animated picker overlays

- Unit tests cover the `CaptureOptions` fields: `overlayMotion` — now derived from the main Motion
  switch rather than a separate pref — defaults on.
- The picker Playwright suite now checks in a real browser that the Area box has the hard offset
  shadow and vermilion/ink palette, that the four corner brackets pulse and the perimeter runner
  moves with motion on, that with motion off there are zero animations but the hard shadow and
  palette remain, and that the Element box carries a `left/width` morph transition.
- It also verifies the **target switch**: moving from a big element to a small one shrinks the box,
  an opacity flash plays with no transform on the frame, and a click still resolves the element
  underneath.
- The tab is now labelled **Settings**; the `ui.tabTools` i18n key was kept so the UI-rules test still
  guards the third tab's wiring.

## 0.7.1 — guide spacing

- The note below the Area/Element screenshots was flush against the image frames because `.shot-grid`
  had only a top margin. Added a matching bottom margin; a real-browser measurement confirmed a 16px
  gap between the screenshot row and the note, and the guide screenshots were regenerated.

## 0.7.1 — picker cleanup / text selection

- **Root cause:** the area picker's capture-phase `pointerdown` handler calls `preventDefault()`.
  On a successful pick it removed only the `pointermove`/`pointerup` listeners, leaving `pointerdown`
  attached for the life of the document — so later clicks (and therefore text selection) were
  suppressed until the page was reloaded. The element picker and CDP emulation were not at fault.
- **Fix:** the picker's `clear()` now removes all four window listeners on both success and Escape,
  and publishes a release hook that `clearPickerArtifacts()` calls so a timed-out pick is cleaned up
  too. No `user-select` stylesheet was ever injected, so none is needed.
- **`bun run e2e:pw:picker`** (new Playwright suite) asserts in a real browser that a synthetic
  `pointerdown` is no longer cancelled after an area or element pick, that the overlay is gone, that
  a text drag selects text on the *same, unrefreshed* page, and that the forced cleanup expression
  removes listeners from a still-active picker.

## 0.7.1 — screenshots in the built extension

- `bun run screenshots:pw` now copies the regenerated images into `dist/screenshots/` as well, so the
  loaded extension's help page shows the current Tools screenshot. Verified by matching file hashes
  between `docs/screenshots/` and `dist/screenshots/`.

## 0.7.1 — save notification toggle

- Unit tests exercise `notifySaved()` directly with a stubbed Chrome API: it creates no notification
  when the stored `notifications` preference is false, creates one when true, and keeps the default
  (on) if the preference read fails. `sanitizePrefs()` defaults the preference to true and honours an
  explicit false.
- A real-browser check confirmed the new Tools checkbox is on by default and that unchecking it
  persists `notifications: false` to `chrome.storage.local`. The popup Playwright suite asserts the
  control exists and starts enabled; screenshots for the Settings tab were regenerated.

## 0.7.1 — monitor resolution preset

- Unit tests cover `monitorPreset()`: common resolutions map to a 1× preset inside the pixel limits,
  out-of-range or non-integer screen sizes return `null` (never silently clamped), and the dynamic
  entry is not part of the static `ALL_PRESETS` set.
- A real-browser check loaded the built popup: a "Display" group with `Monitor · W × H @1×` appeared,
  and selecting it set width/height to the detected `window.screen` size. The popup Playwright suite
  now asserts this on every run.

## 0.7.1 — viewfinder readout

- The Size viewfinder was reported with two long strings overlapping in its 18px readout. Full-page
  mode now shows only the short width in the viewfinder, with the height note in a one-line hint
  below; a cancelled count-up prevents stale values. Verified visually with a real-browser capture
  of the popup in full-page mode.

## 0.7.1 — density persistence and picker docs

- **DPR persistence** was reported: choosing 3× then switching modes lost the choice. Cause:
  `renderDensity()` mutated `prefs` when clamping the displayed density. Fixed by tracking the
  chosen density separately so it is restored whenever the current size/mode allows it. Verified in
  a real browser with a mode-switch diagnostic.
- **Guide screenshots** for Area and Element capture are generated by running the actual overlay
  expressions on a real page during `bun run screenshots:pw`, so they show the genuine picker UI.
- **Playwright popup test** now checks the four modes and the fourth Settings tab.

## 0.7.1 — picker accuracy and UI polish

- **Area selection** was reported as sometimes capturing the wrong region. Root cause: the native
  `Overlay.screenshotRequested.viewport` is already a document-relative clip, but the code added a
  scroll offset, shifting picks on scrolled pages. Now used directly, with a unit-test regression.
- **Highlight/cursor leftovers** were reported: Chrome's native highlight was baked into element
  captures and the crosshair cursor stayed after picking. The picker now clears CDP highlight +
  inspect mode and any injected overlay nodes before capture, restores the page cursor, and waits a
  frame for the compositor.
- **Settings tab** text and spacing were trimmed to match the other tabs; screenshots regenerated.
- **Banner** updated to v0.7.1 with the four-mode tagline.

## 0.7.1 — capture modes and tools

- **New CDP modules** for interactive selection (`region-picker.ts`), page effects (`effects.ts`),
  tiled stitching (`tiled-capture.ts`) and region capture. Tests cover the new option fields,
  delay/region validation, the four-tab popup and the four capture modes.
- **Playwright** verifies the Settings tab, its delay menu and six switches, and the presence of all
  four capture modes; the guide test now checks at least eight framed cards and at least ten screenshot references.
- **Screenshots** regenerated from the real build, including `popup-settings.png`,
  `popup-settings-bottom.png` and `settings-list.png`.
- **Not verified in this environment:** a real Area/Element pick in a browser (the CDP picker path
  is covered by source research and the fixed-expression fallback by code review), the clipboard
  write, and tiled stitching on an actual very tall page. These need a manual pass in Chromium.
  The annotation editor is now covered end-to-end by `bun run e2e:pw:annotate` (see below).

## 0.7.1 — tab detection and size gating

- **`RESTRICTED_URL` on a normal https page** was reproduced by the reporter. Cause: without the
  `tabs` permission, Chrome returns `undefined` for `tab.url` on tabs outside the current
  `activeTab` grant, and the popup cached the tab at open time. Fixed by requesting `tabs`,
  resolving the tab freshly on every capture, and skipping extension pages. Verified in a real
  Chromium run: the job now advances past the URL check to the debugger stage with the shipped
  manifest and no test-only permission grant.
- **Impossible full-page sizes** (e.g. 6K at 2× ≈ 245 MP) could be selected and were only refused
  at capture time. Fixed by checking total pixels against a realistic full-page height estimate in
  `allowedDprs()` and `validateRequest()`, clamping a saved density that is no longer allowed, and
  showing the estimated dimensions in the OUTPUT receipt. Regression tests added.
- **Verified:** typecheck clean; all unit tests pass; build and manifest validation pass; all four
  Playwright suites pass.

## Commands

```sh
bun run build:user     # default user build: build + validation, NO dependencies needed
bun run build          # same build step (alias)
bun install            # developer only: installs TypeScript, types and Playwright
bun run typecheck      # strict TypeScript check, including noUnusedLocals/Parameters
bun test               # unit tests
bun run build          # build plus manifest/CSP validation
bun run check          # typecheck + unit tests + build
bun run verify         # typecheck + unit tests + validated build + all Playwright suites
bun run build:dev      # full developer gate: check + validation + Playwright + screenshots
bun run e2e            # raw-CDP browser tests (needs a local Chromium build)
bun run e2e:pw         # Playwright: real-extension message flow (popup → worker → Console)
bun run e2e:pw:popup   # Playwright: popup UI, font, controls, ARIA, live regions, tabs, zoom warning
bun run e2e:pw:guide   # Playwright: guide images, framed cards, reveal
bun run e2e:pw:picker  # Playwright: picker cleanup, motion and selection
bun run e2e:pw:hover   # Playwright: CSS hover preservation for picks and viewport captures
bun run e2e:pw:annotate # Playwright: one-shot tools, shadow, highlights, layers, zoom, save, handoff
bun run screenshots:pw # regenerates docs/screenshots from the real build
```

## What ran and passed

- **Typecheck:** passed with `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noUnusedLocals` and `noUnusedParameters`.
- **Unit tests:** all pass. They cover validation, dimensions, ratios, filenames, settings, presets, cleanup, image headers, job storage, protocol flow and UI rules.
- **Build:** passed `scripts/validate.ts` for the MV3 output in `dist/`.
- **Playwright popup test:** passed. It loaded the real extension in Chromium, opened the real popup, and verified the font, controls, custom button layer, live regions, tab switching and dropdown ARIA.
- **Playwright message-flow test:** passed. The popup's `START_CAPTURE` (now carrying the resolved target tab) reached the real service worker, a job record was created and reached a terminal state, console entries and the badge were written back, and an assertion guards against a `RESTRICTED_URL` regression.
- **Playwright guide test:** passed. Five quick-start steps, at least eight framed cards and at least ten section screenshots loading successfully, and no in-view element left hidden after scrolling.
- **Raw-CDP browser tests (`bun run e2e`):** passed on 4 December 2026 with `CHROME_PATH` pointing at the locally installed Playwright Chromium. The protocol run passed 17/17 cases at exact sizes (including 7680 × 4320, a 12000 px full page, sticky elements, the lazy-image warm-up and the aspect-ratio re-layout) and refused the over-limit and `chrome://` cases with the right codes; popup-behaviour passed 15/15 checks and dropdown 9/9. `bun run snapshots` rendered its three popup scenarios. `bun run verify` does not run these scripts.
- **Screenshot generation:** passed. Twenty-one images are produced from the real extension: control crops at 3× device resolution with padding, and full popup/guide views at CSS resolution. The guide embeds nineteen of them. The generator syncs `dist/screenshots` before capturing the guide so its embedded images are never from the previous build.
- **Source security audit:** one confirmed medium finding (MV3 worker unload) was fixed; all other reviewed surfaces were explicitly rejected as non-findings. See `SECURITY.md`.
- **Manifest validation:** the project's own `scripts/validate.ts` passes; it enforces the Chromium MV3 manifest shape, permissions, declared-CSP safety and asset references.

## Known tooling constraint

Playwright drives Chromium over CDP, so `chrome.debugger` cannot also attach to a page in the same browser. A real debugger-based screenshot cannot be exercised in that context; the message-flow test verifies the extension wiring instead. The screenshot pipeline itself is covered by `development/tests/e2e/protocol.e2e.ts`, which launches a separate browser with a raw CDP socket and exercises `runCapture()` directly.

## Not run in this work

- The raw-CDP scripts skip with exit 0 unless `CHROME_PATH` is set, so a run without it proves nothing about them; check the printed `SKIPPED` line before claiming coverage.
- An automated accessibility audit (axe/Lighthouse) and any full-palette contrast sweep. The figures in `DESIGN.md` were measured by hand on the built extension: the WCAG ratio of five text pairs, and the box size of every visible target in the popup's four pages at 380 × 600 and the guide at 1440 × 900.
- Captures on real pages at the stated pixel limits. The 16,384 px side and 100 MP total remain provisional until measured on real hardware.
- Screen readers and Windows/macOS text rendering. The Playwright checks are programmatic, not a manual VoiceOver or NVDA pass.

## Font verification

The bundled WOFF2 was decompressed and its name record read directly: `Inter-RegularVersion 4.001`. The Playwright popup test then confirmed the browser actually loads and uses it. The CSS declares a system sans-serif fallback.
