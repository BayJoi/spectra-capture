# Changelog

All notable changes to Spectra Capture are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [1.0.0] — 2026-12-16

Version 1.0.0 is the polish and large-capture release. It keeps the extension local-only:
no network requests, no remote code and no new permissions.

### Added
- **Large screenshots and the annotation editor.** Screenshots with either side above 16,384 px no
  longer open the heavy editor by default; they are saved normally and the Console explains why.
  A new off-by-default **Allow large editor images** setting turns the editor on for those sizes.
  When it is on, the editor reads only the image header and shows a two-step warning before it
  decodes anything; Cancel closes the tab without decoding. The gate is covered by unit tests and
  the new `e2e:large-gate` Playwright test.
- **Max PNG size (slow).** Opt-in PNG streaming past Chromium's 268 MP canvas area, up to
  65,535 × 65,535 px, using bounded bands, an OPFS temporary file and a native `CompressionStream`
  PNG writer. No full-size canvas is made. Streaming PNG stays file-only: Annotate and Copy are
  refused early, before any tile is captured.
- **Squoosh compression (optional).** Bundled local OxiPNG and MozJPEG WebAssembly codecs make PNG
  smaller losslessly and encode progressive JPEG at the chosen quality. Limited to 64 MP, skipped
  for streaming PNG, and any failure falls back to the standard encoder.
- **Hardware-aware budgets.** Detected RAM and CPU threads set the pixel and tile budget (4, 12, 16
  or 24 MP tiles; 8, 16 or 32 MP streaming bands). A 2 GB machine uses 4 MP tiles and 8 MP bands.
- **Feature-to-test map and test record** in `docs/TESTING.md`, plus new screenshots for the large
  editor gate, large editor setting, compression options, editor footer and guide sections.

### Changed
- **Streaming PNG speed and memory.** Rows are Up-filtered in up-to-1-MB batches with fresh buffers,
  IDAT output is grouped into 1-MB chunks, the blank-band sample canvas is reused, and the band and
  column layout is a pure `planStream()` helper with unit tests. This cuts stream writes and promise
  round trips without changing PNG output.
- **Earlier refusal for tools that need the whole image.** Annotate and clipboard copy are refused
  before browser work for a streaming PNG instead of after capturing it.
- **Cleaner docs.** Removed stale claims from `RESEARCH.md`, `SECURITY.md`, `TESTING.md` and the
guide; added a documented feature-to-test map and refreshed visual references.
- **Version** moved to 1.0.0 in the package, manifest, README badge, install guides, `help.html`,
  `SECURITY.md`, `TESTING.md`, banner and integration guide.
- **Screenshots and guide.** Regenerated every screenshot from the built extension and added
  screenshots for Squoosh/Max PNG options, the large-editor opt-in, the blocked state, both warning
  steps, the editor footer and guide sections.

### Fixed
- **Clear density limits:** the menu now says when the browser canvas area or side limit stops it,
  instead of calling the 268.4 MP canvas area a machine limit. Each disabled row shows its exact
  rejection reason as a tooltip, and PNG hints mention that **Max PNG size (slow)** lifts the limit.
- **PNG quality field:** JPEG quality is disabled and dimmed while PNG is selected.
- **Large-image editor protection:** the editor can no longer be opened by accident for an image
  above 16,384 px per side, and the blocked message resolves cleanly instead of leaving the page
  waiting.
- **Streaming planner edge case:** a zero first-screen height no longer splits the first band.
- **Early tool checks:** Annotate/Copy with a streaming PNG fails before attaching or capturing.
- **Documentation accuracy:** removed claims that streaming PNG did not exist, that real blob
  downloads were only stubbed, and that the editor download dialog was the only untested part.

### Licensing
- Added explicit modification notices to the vendored `vendor/jsquash/mozjpeg_enc.js` and
  `squoosh_oxipng.js` wrappers (only the localhost URL string became `about:blank`).
- Added the IJG README (`licenses/squoosh/README.ijg`) and the required Independent JPEG Group
  attribution to `NOTICE` and `licenses/THIRD_PARTY_LICENSES.txt`; the build preflight now requires
  the IJG file.

### Tests
- Unit suite: **295 tests, 23 files, 0 failures, 35,147 expectations** (`bun test`).
- Full e2e run: **19 commands, all exit 0** (`build:user`, six raw-CDP suites, two tile-seam density
  suites and ten Playwright suites).
- Playwright: message flow, popup (23 custom buttons; 267.4 MP warning wraps in 3 lines and CAPTURE
  ends at 544 of 600 px), guide (5 steps, 13 framed cards, 29 screenshots), picker, hover, annotate,
  copy, fixtures (7 local pages), large editor (7000 × 5000) and large editor gate all pass.
- Raw-CDP e2e with the real extension: **245 checks, 0 failures** — protocol 20/20, popup behaviour
  39/39, dropdown 15/15, full capture 33/33, density 87/87, streaming/Squoosh 17/17, tile-seam
  density 20/20 and the software-GPU 8192 px cap run 14/14.

## [0.10.0] — 2026-12-10

### Added
- **The limit is almost your own hardware.** The size fields accept up to 16 384 px per side, and the
  density ceiling is computed per size instead of stopping at 16×: 390 × 844 reaches 28.5×
  (11 115 × 24 054 px) and a 200 × 200 viewport computes 81.5×. The fixed 100 MP / 16 384 px
  statements are gone; the budget follows the RAM the browser reports, up to the 268 MP canvas.
- **The menu adjusts and warns.** When the chosen density no longer fits, the list shows the highest
  one that does and the hint says which limit applied (the canvas or the machine's budget). A
  refused capture names the limit and the density that fits.

### Changed
- The full-page budget hint says "on this machine" instead of "on a tall page".

## [0.9.0] — 2026-12-10

### Added
- **High pixel density, up to the machine's real limit.** The density menu is a ladder from 1× to
  16× plus a computed **Max** row for the current size: 1366 × 768 reaches 6× on any GPU and about
  15.5× (21 173 × 11 904 px) on a desktop with 32 GB. The budget follows `navigator.deviceMemory`
  (`min(268 M, max(25 M, deviceMemory × 12.5 M))`), so a small laptop refuses what a large desktop
  accepts. Above 3× the page is rendered as a real high-density screen, so `srcset` and
  `min-resolution` rules may pick different images.
- **A grid tiler for every mode.** A rectangle is split into tiles that fit the probed GPU texture
  cap and a 24 MP tile budget, then stitched on an `OffscreenCanvas` in the worker. Visible, Area,
  Element and Full page all use it; Visible scrolls to the top first and restores the scroll
  position. The GPU now only sizes the tiles, never the result.
- **Per-tile progress and a measured timeout.** The status line says `tile 3 of 18`, the capture
  timeout grows with the pixel count up to 240 s, and a 20 s `getPlatformInfo` call keeps the worker
  alive while a job runs.
- **Paste accepts any density**, for example `1920x1080@13.5`.

### Changed
- The canvas limits (32 767 px per side, 268 435 456 px) are checked before the canvas is created,
  the stitched canvas is sampled for a blank result, and an empty encode is refused as
  `IMAGE_INVALID`.
- The pending image is stored in IndexedDB as a Blob and used directly by the copy page and the
  annotation editor. A large capture is no longer inflated by a third on the way to the editor, and
  it is decoded once in the worker instead of again in each page.
- The dimension check allows 0.05% (at least 2 px) for tile-edge rounding, down from 0.2%.
- A refused size now names the real cause (canvas side or the machine's pixel budget) instead of a
  fixed 16384 px / 100 MP pair.

## [0.8.2] — 2026-12-10

### Added
- **Preview resolution in the annotation editor.** A **Preview** control in the footer paints the
  editor at **Full**, **1/2**, **1/3**, **1/4** or a **custom percentage** (20–100%) of the capture,
  the way a video editor plays back at a lower resolution, so a 4K or 8K capture stays smooth on
  older hardware. The on-screen canvas is rebuilt at that size and every repaint costs that much
  less; the capture, the marks and the undo history are untouched. **Save and Copy always render the
  full-resolution image**, and the footer shows the reduction next to the capture size. The choice is
  stored under its own key (`editorPreview`) and restored in the next editor tab, so the popup's
  prefs are unchanged. Blur, pixelate and eraser marks sample the reduced canvas and are rebuilt at
  full size on export.
- **A real-tab test of the copy page's countdown.** `bun run e2e:pw:copy` opens the built copy page,
  seeds the image through the same single-use handoff the worker uses, and checks that the countdown
  is shown and runs down (8→7→6 s), that a click in the page keeps the tab open long past the
  deadline, and that an untouched tab really closes at 8.0 s in a real tab. It is part of `verify`.
- **A Visible capture cannot become a Full page capture.** Two real-browser cases in
  `development/tests/e2e/protocol.e2e.ts` run the production controller on a 12000 px page: the
  Visible mode at 8K returns exactly 7680 × 4320 and at Full HD exactly 1920 × 1080, never the page
  height. An 8K viewport is taller than most pages, so its "visible area" is the whole page — that
  is expected, and it is now pinned by a test.

- **Every dropdown and menu works from the keyboard.** The editor's Blend, Font and Preview menus,
  the popup's seven lists and the colour picker all answer Arrow Up/Down, Home/End, Enter and Escape,
  name the highlighted row through `aria-activedescendant`, and put focus back on the trigger when
  they close. One `menuKey()` helper drives the editor menus and one `Dropdown` class drives the
  popup lists, so the three editor menus and the seven popup lists cannot drift apart.
- **The colour picker speaks the colour.** The saturation/brightness field carries a polite live
  region, used as its `aria-describedby`, that reads "Saturation 45 percent, brightness 80 percent,
  colour #7a3f10" and follows the arrow keys while the field has focus. The text is set only while
  the field is focused, so a mouse drag does not fire an update on every frame.
- **Each swatch grid is one Tab stop.** Left and Right move one swatch, Up and Down a row, Home and
  End go to the ends, and the Tab stop follows the focused swatch. The recents row uses the same
  code. The editor and the guide describe the keys and the spoken value.
- **The Area and Element pickers are in the end-to-end test.** Area drags 300 × 200 CSS pixels on the
  fixture page at 2× and the saved file is 600 × 400. Element hovers and clicks the first paragraph
  and the saved file is 1440 × 102, the size of its 720 × 51 CSS box at 2×. The test cannot send the
  drag or the click itself, because its own CDP session on the tab makes `chrome.debugger.attach`
  fail with `DEBUGGER_BUSY`, so it installs a `MutationObserver` that waits for the overlay and sends
  the pointer events a mouse would send. A pick closes the popup tab that starts it, so each pick
  opens its own tab.
- **A compatibility unit test.** It checks that every id a page script looks up exists in its own
  page (167 lookups across popup, annotate, copy, guide and offscreen), that no page repeats an id,
  that every file a page loads exists or is a bundle entry, that every guide link lands on a section,
  that the build ships every page, and that one version appears in every document that names it.
- **Visible-area shortcut.** Alt+Shift+V captures the visible area at the saved size without
  opening the popup, beside Alt+Shift+F (full page), Alt+Shift+A (a dragged area) and Alt+Shift+E
  (an element). Chrome suggests a key for only four commands and refuses to load an extension that
  suggests more, so **Capture with the chosen mode** now ships unbound: the Keys group lists all
  five commands, shows that one as **Not set**, and the browser's shortcut page binds it. Every
  existing key is unchanged.

### Changed
- **All seven popup dropdowns are keyboard-covered.** The suite drove only the preset list; it now
  opens each list from its trigger with a key, moves the highlight, lands End on a row that can be
  chosen, takes that row with Enter and closes with Escape. Density has disabled rows, and End used
  to land on one (Enter then did nothing): Home and End now jump to the first and last rows that can
  be chosen. The real-Chrome dropdown test now drives one list with keys too (open, move, End,
  Enter, Escape), so the keyboard is checked against the browser and not only in the page test.
- **The colour field now says its colour.** The saturation/brightness field answered the arrow keys
  but gave a screen reader no value. It now speaks a polite live region, "Saturation 45 percent,
  brightness 80 percent, colour #7a3f10", and the words change as the keys move. The text is set only
  while the field has focus, so a mouse drag does not flood the live region, and it clears on blur.
- **The swatch grids are one Tab stop each.** The picker's 24 swatches used to be 24 Tab stops, and
the recents row one per colour. Tab now enters each grid once; the arrows move by one, Up/Down by a
row of eight, Home/End to the ends, and the focused swatch keeps the Tab stop, so leaving and
returning lands where you were.
- **The colour picker works with keys alone.** Enter or Space on a colour well opens it with focus in
  the colour field; Tab moves through the hue strip, hex field, eyedropper, swatches, recents and
  buttons and now wraps at the ends instead of leaving the open popover. Enter used to be caught by
  the popover before the focused button saw it, so Enter on Close saved the colour and Enter on a
  swatch closed the picker: it now accepts only from the two colour fields. The dialog is named by
  its title ("Shadow colour") instead of a fixed "Colour picker" label, and its controls show a focus
  outline.
- **Every dropdown is keyboard-only usable and says what it is.** The popup's seven dropdowns already
  answered arrows, Home/End, Enter/Space, Escape and Tab, but nothing checked it: the popup suite now
  drives the preset list with keys alone (open, move, jump, choose, close without choosing) and
  proves the hidden `<select>`, the button label and the focus follow. Each open list now carries the
  trigger's `aria-labelledby`, and its group titles are `presentation`, so a screen reader hears the
  list's name instead of an unnamed listbox.
- **One dropdown helper for the editor's three menus.** Blend, Font and Preview each carried its own
  open flag and its own copy of "close the others, unhide, place, flag, animate, hide later", and the
  click-away, scroll and Escape handlers named each menu by hand. That sequence is now `Dropdown` +
  `openDropdown()` / `closeDropdown()`, with a registry the handlers loop over; each menu keeps only
  its own part (the blend and font hover previews, the font list and search, the preview highlight).
  Space no longer commits from the Preview list: it reaches the button's own click, which toggles the
  menu.
- **Source audit: less duplicated code, same behaviour.** The copy page and the editor each kept
  their own blob-download sequence (object URL, `chrome.downloads.download`, wait, revoke); both now
  call `saveBlob()` in `src/shared/download-wait.ts`. Both also kept their own copy of the motion
  rule; that is now `applyMotionPreference()` in `src/shared/motion-pref.ts`. The copy page's
  `toPng()` lost its `Image` fallback, because `createImageBitmap` is in every Chromium this
  extension can load, and the unused `PREVIEW_LABELS` map is gone. The copy suite gained a Save
  check so the shared download path is covered on that page too.
- **Dead-code sweep of the strings and stylesheets.** Five custom properties nothing read
  (`--on-indigo`, `--t-press`, `--t-state`, `--t-page`, `--t-loop`) are gone from `tokens.css`, and
  so is the unused `id="preview-inner"` in `copy.html`. No i18n string is unused: the 27 that a
  first pass flagged are all reached through `en.errors[code]` in `CaptureError` or through the
  `const r = en.reasons` alias. No CSS class is unused either — the three `level-*` rules in
  `popup.css` are built by `level-${entry.level}` in the console panel.
- **The Preview control is the editor's own dropdown.** The footer no longer uses a native `<select>`:
  Preview is a `.select-ctl` button and a `.dd-panel` list, built from `PREVIEW_CHOICES`, so it opens,
  highlights and animates exactly like the Blend and Font menus (placeMenu placement, hover rail,
  Escape and outside-click close, one menu open at a time). The button shows the chosen value, the
  list marks it `aria-selected`, and the custom percentage field appears only for Custom.
- **All three editor menus work from the keyboard.** Blend, Font and Preview share one key handler,
  `menuKey()`. **Up/Down** move the highlight while a menu is open and open a closed Blend or Font
  trigger; on Preview they step the applied choice, the way the select it replaced did. **Home/End**
  jump to the first and last option, **Enter** applies the highlighted one, and **Escape** closes
  without applying and returns focus to the trigger. The highlight is reported through
  `aria-activedescendant` on the trigger, which keeps the focus, and moving it also previews the
  mode or family the way hover does. The font menu focuses its search field instead, and answers the
  same keys there. Choosing **Custom** in Preview moves the caret into the percentage field with its
  value selected, because that field is the only thing left to set.
- **Review of the audit changes.** `saveBlob()` now revokes the object URL at once when the download
  never started, instead of holding the blob for a minute. `watchDownload()` lost a redundant
  "the search answered after the timeout" branch: the timer settles first and `finish()` only
  settles once. `applyMotionPreference()` reads the preference in one line. The copy-page test was
  rewritten with helpers and now checks every Save and error state: complete, interrupted, refused
  to start, and a blocked clipboard that keeps the page open with no countdown.

- **`build:dev` is one command.** It listed the same eight Playwright suites that `verify` already
  runs and it built twice; it is now `bun run verify && bun run screenshots:pw`.
- **Duplicate helpers folded.** The editor's undo and redo share `stepHistory()`, the popup and the
  editor share `onResize()`, and the real-browser tests share `serveFolder()`, `createChecks()` and
  `openBrowserPage()`; the Playwright suites share `seedPendingImage()`. A dead-code and duplicate
  scan reports no unused name and no repeated function body.
- **Every browser suite now tidies up after itself.** The protocol suite used one fixed temp folder
  that collected old captures and a whole browser profile across runs; it now uses its own folder
  per run and deletes it, like the other suites.
- **Test browser profiles stay in the temp folder.** The dropdown and popup suites wrote their
  Chromium profile into the project root and never removed it; both now use `tempProfile()` and
  `clearProfile()`, and the two stale folders are deleted.
- **Settings is three short groups.** Capture, Files and Keys are sub-tabs in a 32 px strip (arrow
  keys work), so options are found by name instead of through a long scroll; a group scrolls only on
  its own, and only when it is genuinely long.
- **Sub-options fold.** An indented switch collapses to zero height while its parent is off and
  unfolds when it is switched on — 0.42 s, and instant with motion off or reduced motion — so the
  list stays short. A folded group leaves no gap behind.
- **Start with always works.** The field is never disabled: typing in it selects **My own start** and
  the live preview follows, instead of the text being stored but silently ignored.
- **Spacing.** Groups are a 14 px stack in a 22 px rhythm, a label sits 12 px above its control and
  rows are 44 px tall, so no label crowds a button, a field or a switch.
- **Console lines fold.** An identical line within 3 s becomes one row with a ×N chip (Copy writes
  `(×N)`), so a step that repeats cannot bury the line that explains a problem.

### Removed
- `bun run snapshots` and `development/tests/e2e/ui-snapshots.ts`. No gate ran it and no document
  used its images; the guide's images come from `bun run screenshots:pw`.
- **`CHANGELOG.md` and `bun.lock` are git-ignored.** Both stay on the developer machine. A fresh
  clone has no changelog and no lock file; `bun install` writes the lock file, and the compatibility
  test no longer reads the changelog.

### Fixed
- **A saved blur or pixelate read the wrong area at a reduced preview.** The effects sampled the
  canvas with the preview divisor instead of the scale they were painting at, so with **Preview** at
  1/2, 1/3 or 1/4 the export (Save and Copy always render 1:1) filtered a quarter-positioned window
  and stretched it into the mark. `paintRegion` now publishes the scale it paints at as
  `paintScale`, the blur, pixelate and eraser sampling use it, and a cached blur records the scale
  it was filtered at so a full-size export never reuses a preview's pixels. New Playwright checks
  draw blur, pixelate and eraser marks at 1/4, prove each changes only its own rect, and prove Save
  writes 400 × 300 with the marked pixels carried into the file.
- **Pen and highlight strokes were joined across words.** With **Merge strokes** on, the second
  stroke was appended to the first layer's point list with no break, so the painted path ran a line
  from the end of the first stroke to the start of the next. A merged layer now records where each
  stroke starts, and both the paint and the click test honour that break.
- **Freehand strokes showed a corner at every sample.** A pen, highlight or eraser stroke was a raw
  polyline through the pointer samples. It is now traced as quadratic curves through the midpoints,
  so a fast stroke bends instead of reading as short straight pieces.
- **The compatibility test missed bare and direct lookups.** It only matched `el<T>("id")`, so
  `el("progress")` and the copy and offscreen pages were never checked. It now matches every `el()`
  call and every `getElementById()` call, and requires all five pages to be covered.
- **The full end-to-end test stopped at visible and full page.** It now drags an area and clicks an
  element, checks the saved 600 × 400 and 1440 × 102 files, and reports 13 of 13 checks.
- **The test profile was left behind on Windows.** `clearProfile()` gave up after five quick
  retries, so every browser test left a 5 MB folder in the temp directory. Windows holds a few
  profile files for a moment after the browser exits; the delete is now retried for 3 s, and a run
  leaves the temp folder empty.
- **The download count was read too early.** The end-to-end test asked `chrome.downloads` how many
  files finished as soon as the last file was on disk, so a slow status update could report four of
  five complete downloads in a good run. It now waits up to 15 s for the count.
- **One download watcher instead of three.** The worker, the copy page and the editor each kept
  their own listener, initial state check and timeout for "did the file finish writing". They now
  share `src/shared/download-wait.ts`, which is ~60 lines less code and one rule to keep correct.
- **Area capture had no key on Windows.** Windows itself claims Alt+Shift+A, and Chrome drops a
  suggestion it cannot claim without a word, so the Keys group had shown **Not set** for the area
  pick since 0.8.1 and the key did nothing. `capture-region` now suggests Alt+Shift+A on macOS and
  Linux and Alt+Shift+D on Windows. Measured with `chrome.commands.getAll()` on this Windows
  Chromium: A, C, N, R, U, W, X and Z are claimed; D, E, F, G, H, J, K, L, M, S and V assign.
- **A large capture from the keyboard no longer dead-ends.** Alt+Shift+F on a tall page stopped at
  "Large capture (about 82.8 MP). Press the button again to confirm." — there is no button when the
  popup never opened, so the job waited for a press that could never arrive. Pressing the shortcut is
  the confirmation now; the hard 100 MP limit still applies, and the popup's CAPTURE button still asks
  for a second press.
- **The Console log layout belonged to the Settings page.** `#page-4 .log` was styled as `#page-3`,
  so the log could not take the height its own toolbar left, and the typo `.layer-progress` never
  matched `.level-progress`.
- **An open Settings group could cover every other page.** Forcing `visibility: visible` on the
  open group let it paint and catch clicks above page 1, so no dropdown could open; the raw-CDP
  dropdown suite caught it. An open group now inherits its page's visibility.
- **Indented sub-options were hard to reach.** The nested rows sat on a marker that overlapped them,
  and the **Start with** field was disabled unless the style already was My own start.
- **Helper tabs no longer vanish.** The copy page closed itself 2.5 s after it opened and the
  annotation editor 2 s after a copy or a save, so **Keep this tab open** / **Keep editor open**
  could not be reached. Both now count down 8 s in plain sight, any click or key in the page stops
  the countdown for good, and the box is read once more at zero, so a tick just in time always
  wins. The countdown is wall-clock time, so a helper tab left in the background still closes at
  its deadline instead of waiting for good (a hidden tab's timers are throttled, a frozen tab's fire
  not at all), and a frozen tab closes the moment it is looked at again.
- **A shortcut no longer opens the Save As dialog.** With no popup open there was nothing to answer
  it: the modal window appeared out of nowhere and held the capture, its debugger session and its
  offscreen helper until it was dismissed, so each press left another window near the taskbar. A
  shortcut now saves straight to Downloads and its notification says where; the popup still asks,
  as **Ask where to save** decides.

### Testing
- 232 unit tests (1279 expectations) pass, typecheck and the MV3 build/validation pass, the popup,
  guide and annotation-editor Playwright suites pass (23 custom buttons; 5 guide steps and 21
  screenshots), `bun run e2e` passes 19/19, 15/15, 15/15 and 13/13, and `bun run e2e:pw:fixtures`
  checks all seven local fixture pages. Screenshots were
  regenerated from the built extension and the Settings crops were inspected: the Keys group was cut
  mid-row before, and the Files crop was cut mid-field, so both now render their whole group. `docs/TESTING.md` records what was not run: a real shortcut
  press, a tab actually closing at the end of the countdown, and the console fold during a stuck
  live job.

### Docs
- The guide, README, INSTALL, DESIGN, SECURITY, TESTING and the fixtures README document the new
  groups, the folding, the editable start, the shortcut confirmation and the console fold; new
  Settings screenshots replace the old crops everywhere they were referenced.

## [0.8.1] — 2026-12-06

### Added
- **Capture from the keyboard.** Four shortcuts capture without opening the popup:
  Alt+Shift+S uses the saved options and mode, Alt+Shift+F the full page, Alt+Shift+A a
  dragged area and Alt+Shift+E an element. Chrome cannot rebind a key in code, so the
  Settings tab lists each command with its current key and a Change shortcuts button that
  opens the browser's own shortcut page; a key another extension already uses shows as
  Not set. No context-menu permission is declared or requested.
- **Copy only.** A nested switch of Copy to clipboard: the picture is copied and no file
  is written, and the popup says Copied. With Annotate before saving on, the editor's
  main button becomes Copy instead and no second copy tab opens. It only applies while
  copy to clipboard is on, so a capture can never be silently thrown away.
- **Editor export choice.** A nested switch of Copy to clipboard: the annotation editor
  shows a PNG/JPEG select and a JPEG quality slider, and saves the annotated picture in
  that format. Copying always re-encodes to PNG, the only type the clipboard accepts.
- **File names and a download folder.** Name the file after offers Size and time (the
  generic default), Site and page title, Time first or My own start with a custom prefix.
  Save in a folder writes under Downloads, for example into Spectra/, and a line under the
  fields previews the exact name of the next capture. Every part is sanitised again before
  a download starts, and the generic default still never uses the page.
- **Element padding and precise picking.** Element padding adds 0–32 CSS pixels around a
  picked element, clipped at the page edge. The Area and Element overlays show a live
  W × H tag; while an area is dragged, arrow keys move the corner by one pixel (Shift by
  ten), Enter captures and Escape still cancels, and the frame snaps to whole pixels so it
  matches the saved image.
- **Sticky elements after the first screen.** A nested switch of Hide sticky elements: a
  full page keeps headers and footers in the first screen and hides only their repeats, by
  capturing one screen, hiding them and capturing the rest. A page that fits in one picture
  is captured as it is; Visible, Area and Element keep hiding them as before.
- **Friendlier size fields.** Up/Down step by 1 px (Shift by 10), PageUp/PageDown by 100,
  Home/End jump to the limits, focusing a field selects its value, and pasting
  `1920x1080` or `1920x1080@2` fills both fields and the density at once.

### Changed
- The manifest declares four commands and no `contextMenus` permission. A shortcut reads
  the saved preferences in the worker, so it captures exactly what the popup would.
- A preference below a switched-off parent is kept but not applied, and the control is
  disabled with an explanation, rather than being silently ignored.

## [0.8.0] — 2026-11-27

### Added
- **Dim in either direction.** Rect and Ellipse gained a DIM row: **Outside** dims the capture
  around the shape, **Inside** dims only the area it covers, **Off** clears it, and an amount slider
  sets the strength on its own — the veil no longer follows the mark's opacity. The frame look and
  the dim are independent, so a plain Normal box can spotlight its interior. One veil is painted per
  direction per frame, and the new Inset dim preset shows the inside mode.
- **Text that looks designed out of the box.** Text starts as paper-white words over a hard
  vermilion shadow, type can be set up to 2400 px, and ten looks — Hero, Poster, Title, Heading,
  Label, Stamp, Quote, Note, Caption and Footnote — mix family, weight, alignment and shadow.
- **Small marks stay clickable.** A handle press becomes a resize only after a few pixels, so a
  small text mark can be tapped to select it and double-tapped to open its editor instead of being
  swallowed by its own grips.
- **One menu language.** The annotation editor's Blend menu now uses the popup dropdown's clip
  reveal, dealt-in options, hover rail, active row and turning chevron, and the inspector's sliders
  paint from the native thumb's travel with no fill transition, so the painted thumb keeps up with
  the pointer.
- **One-shot tools and faster navigation.** Line, Arrow, Rect, Ellipse, Blur, Pixelate and Text now
  select the finished mark and return to Select by default, with a footer switch for repeated
  shapes. T and E join the 1–9 tool shortcuts; Pen, Highlight and Eraser stay active for repeated
  strokes.
- **Text drop shadow.** A toggle and five presets (Off, Hard, Soft, Lift, Glow), X/Y offset, blur,
  opacity and colour are exposed for text and selected text, previewed in the inline editor and
  included in selection bounds. A preset is one undo step; defaults and presets scale with
  high-density captures.
- **Named presets, built in and your own.** Every drawing tool has a PRESETS row with looks in the
  Spectra palette (Ink, Shu, Aizome, Dotted, Spotlight, Outline, Card, Stamp, Blueprint, Marker,
  Wide wash, Title, Caption, Label, Poster, Note, Soft/Heavy blur and Light/Strong pixel). The field
  under the chips saves the current style as a named preset — stored in the extension, shared by
  every editor tab, deletable from its chip and applied to the selection or the tool options as one
  undo step. Preset sizes scale with capture density, and stored presets are validated field by
  field.
- **Spectra looks, in every tool.** The built-in roster holds 40 presets: Sumi wash, Sketch and
  Link for ink work, Frame and Tint box for boxes, Shu wash and Focus bar for highlights, Heading,
  Quote and Footnote for text, and Coarse pixel and Redact for redaction, alongside the Inset dim
  below. Every drawing tool has at least three looks; the eraser deliberately has none because it
  only restores pixels. Presets apply to a selection or to the tool options as one undo step, and
  user presets are unchanged.
- **Faster presets and style edits.** A style change now repaints only the marks it touched instead
  of the whole capture, and the layer list is rebuilt only when a row really changes. Overlay marks
  share one veil per frame, so several spotlights no longer stack their dimming or refill the
  capture once per mark. Large captures stay responsive while applying presets, scrubbing sliders
  and dragging.
- **A deeper editor pass.** A hairline is selected by clicking within 8 screen pixels of it; the
  tolerance is a screen distance, so it works on a fitted 4K/8K capture instead of the previous 7
  image pixels (a third of a screen pixel). New marks start in the vermilion accent, not the dark
  ink, and the active tool wears the accent instead of the indigo selection colour. **Merge
  strokes** (on by default, in the footer) keeps quick pen, highlight and erase strokes on one
  layer; turn it off for one layer per stroke. An eraser stroke that covers no mark is dropped
  instead of adding an empty layer, and every layer is still the user's choice. **Guides** (on by
  default) draws rulers along the capture edges and snaps a dragged corner, edge or centre to the
  capture centre and to the edges and centres of the other marks, with a vermilion guide line.
  The Guides switch keeps its footer label below 820 px, where the roomier toggles hide, so the
  rulers never stay on without a reachable switch.
  Blur and Pixelate no longer copy the marked area into a full-size scratch canvas every frame:
  they sample the canvas they paint on, which already holds the scene below. A blur drag or radius
  scrub also runs on a display-resolution preview: the scene below is copied once at screen size,
  the mark is filtered on a small surface, the marks above are composited at that size, and the
  capture is hidden until the gesture commits one exact full-resolution repaint. Arrow keys on a
  slider commit once after the last press instead of on every key. A browser probe with canvas
  acceleration off on a 7680 × 4320 capture measured drag frames at 33 ms and a slowest scrub
  frame of 217 ms before the preview, 33 ms after it. Tests cover the hairline pick, empty eraser,
  merging, guides, snapping and text alignment.
- **Marks grab inside their box, and rulers leave the capture.** A line, arrow or pen stroke used
  to need a click within a few pixels of the ink; its whole box is now a target too, like a
  highlight's, once it is selected and after every precise hit, so it never takes a click from
  another mark — and an unselected diagonal stroke's box no longer swallows clicks on empty
  canvas. Rulers
  moved out of the picture: the 18 px strips now sit in the margin just outside the capture edges
  instead of covering the first 18 px of its pixels.
- **Tools and Effects wear the popup's segmented plate.** The editor's tool tabs no longer mark the
  active group with a vermilion underline over a pale label. One dark plate now slides under the
  selected tab with the popup's capture-mode control — the same spring slide, width change and
  squish — and the selected label is paper on ink, with an indigo hover on the other tab. A resize
  or a keyboard switch re-places the plate, and motion-off preferences still stop its transition.
- **Text alignment works inside the block.** The point you clicked anchors the block — left
  starts there, centre is centred on it and right ends there — and several lines now align within
  the block instead of each line around the point. The inline editor starts on the same block
  (its border and padding are compensated), so the words no longer jump between typing and
  painting and centre or right text edits in place.
- **Effects stay under the frame at the capture edge.** A blur or pixelate dragged or resized past
  an edge used to be sampled from the clipped area but painted into the unclipped one, which
  stretched and shifted its pixels along that edge. The visible part is now both the sample and the
  destination, so a redaction over an edge keeps the same grid and position; the blur sample margin
  is clipped the same way. A blur also previews at display resolution only once it actually moves:
  selecting a redaction used to replace the whole capture with the softer preview frame.
- **The picker overlay as a shape preset.** Rect and Ellipse now default to an **Overlay** mark
  style that reproduces the Area/Element overlay on the canvas: a dimmed surround, a vermilion frame
  with four corner brackets, a tinted interior and a hard ink shadow, scaled with capture density.
  The new MARK STYLE row switches a mark to **Normal** for a plain stroke, fill, dash and blend; the
  look is per mark, remembered per tool and covered by undo/redo.
- **Better highlights and effects.** Highlights are precisely selectable and expose colour, size,
  dash, opacity and blend; Difference is the default and blends in place with the screenshot. Blur,
  Pixelate and Eraser gained Opacity for partial strength / restore, and Pen and Text gained Blend.
- **Layer workflow.** Rows now have a drag grip, tool kind, colour chip and stable numbered names.
  Drag-and-drop or Alt+Up/Down reorders the selected block, up/down buttons use the same
  visual-order move, and every reorder is a single undo step.
- **Precise unsupported-page handling.** `file://` reports `LOCAL_FILE` with localhost-server
  instructions, extension pages report the new `EXTENSION_PAGE`, and Chromium/Edge extension-store
  hosts are refused as `RESTRICTED_URL` before attaching. The popup and worker share one classifier.
- **Developer verification.** `bun run verify` runs typecheck, unit tests, validated build and every
  Playwright suite. Capture logs now include elapsed time; the editor logs readiness once.
- **Fully customisable annotation editor.** A context-sensitive inspector shows tool options while
  drawing and selected-mark properties when selecting, with tool-specific size labels (Pen size,
  Blur radius, Block size, Font size) and a custom square stepper (drag-scrub, keyboard, ± buttons)
  replacing all native number inputs. Geometric tools show a picker-style creation frame with a live
  W×H badge; freehand strokes show no box. Multi-select layers, live preview with Escape cancel,
  one-undo-step commits and per-tool remembered settings. Editable stroke/fill/width/dash/opacity/
  blend/arrowheads with sixteen blend modes, six arrowhead styles, 24 swatches and an
  eyedropper. Text has font family/weight/alignment and can be re-edited by double-clicking it.
- **A real colour picker everywhere.** Every colour well opens one shared popover with a
  saturation/brightness field, hue strip, hex entry, 24 swatches, eight persisted recent colours, an
  eyedropper and a No-fill action. Selected swatches use an inset double ring and check instead of
  the old outer outline around the colour grid.
- **Undo/redo covers editing, not only marks.** History snapshots both the marks and every tool's
  remembered options, so changing a colour, width, dash, blend, arrowhead, font or shadow is
  undoable and redoable with or without a selection. Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z also work while
  a hex field or slider has focus.
- **Smoother freehand and Shift constraints.** Pen, Highlight and Eraser keep Chromium's coalesced
  pointer samples, so fast strokes no longer show corners. Shift snaps a line or arrow to 45° and a
  rectangle or ellipse to a square or circle.
- **Text finishes instead of vanishing.** Esc, Ctrl/Cmd+Enter or clicking anywhere now commits the
  words and keeps the mark selected; undo removes it and Delete clears it. Empty entries add
  nothing.
- **A dedicated guide section and screenshots** for the editor, plus a Playwright suite
  (`e2e:pw:annotate`) covering tools, styles, blend modes, layers, arrowheads, undo/redo, the colour
  picker, Esc text commit and the session handoff.
- **Quiet motion additions.** Popup groups deal in when a tab opens and a one-shot ink rule sweeps
  the frame when a capture starts.

### Editor performance
- **The 8K DIM scrub no longer repaints the capture.** The amount slider used to repaint the full
  7680×4320 canvas on every input. While the thumb is down it now composites a display-resolution
  preview — layers below, veil, layers above — and repaints the capture once on release. In a
  software-canvas Chromium run the same 90-step scrub went from p50 41 ms / p95 41.9 ms / max 44.7
  ms with 82 of 90 frames over 33 ms to p50 16.6 ms / p95 22.3 ms / max 31.2 ms with no frame over
  33 ms.
- **Tools and Effects are separate tabs.** Select, pen, line, arrow, boxes, highlight, text and
  eraser sit under **Tools**; blur and pixelate sit under **Effects**. A shortcut or an existing
  mark selects the right tab automatically.
- **Every size is a slider.** The block-size chips and the square stepper were removed; one painted
  slider with a live value now covers pen/stroke width, blur radius, pixel block, highlight width,
  eraser and text size, so the same control looks and behaves the same in every inspector.
- **The size controls, dim colour and layer rows use the shared elevation language.** Sliders,
  colour fields, switches, tabs, presets and layer rows now lift, tint and focus with the same hard
  shadow and eased transitions as the rest of the interface; the layer row hover shadow and selected
  edge were filled in.
- **One dropdown stylesheet.** The panel, option, group and dealt-in reveal rules moved out of the
  popup and annotation page into `src/ui/dropdown.css`, loaded by both, so a menu cannot drift.
- **Eased motion everywhere in the editor.** Remaining linear transitions were replaced with the
  shared `--ease` curve; no interactive transition uses a bare `linear`.

### Editor additions
- **System fonts in the editor.** The FONT menu searches the bundled stack, common desktop families
  and the fonts installed on the computer. Each row keeps a readable name plus a fitted in-face
  "Aa" sample, and a larger sticky sample line shows the hovered family; oversized display and
  script faces are scaled down instead of clipping. Installed families come from Chrome's
  `fontSettings` API, with the Local Font Access API as a fallback, and the selected text is
  hover-previewed without committing.
- **Wheel zoom and middle-drag pan.** Scrolling over the stage zooms at the pointer, and the middle
  mouse button drags a zoomed capture without drawing, selecting or panning a mark.
- **Editable dim colour.** The veil has its own colour block and hex field, independent of the
  shape's frame colour, and works for both Outside and Inside.

### Editor fixes
- **Dim respects layer order.** Each veil used to be painted over the whole composite, so a text
  layer above a dimmed box was dimmed too. Marks are now painted bottom-to-top and each veil is
  painted at its own layer: marks above stay bright, marks below are dimmed, and the dim colour is
  part of the repaint key.
- **Blur, pixelate and eraser read the scene below them.** They used to sample the bare capture, so
  a blur above a dimmed shape ignored its veil and frame, and an eraser punched a hole back to the
  original screenshot. All three now capture the composited pixels beneath their layer, including
  dims and earlier marks.
- **The save prompt is on by default.** "Ask where to save" now starts on, so a first capture asks
  for a location instead of silently dropping into Downloads. A stored choice always wins: only an
  explicit off turns it off, and settings saved before the field existed pick up the new default.
- **Version 0.8.0.** The manifest, package, README, INSTALL, guide, banner and current docs are in
  sync. The guide now describes one-shot tools, text shadow, selectable highlights, layer dragging,
  zoom and the exact unsupported-page behaviour instead of the old storage handoff.
- **Area and Element show their output size.** The receipt now reads
  `Up to W × H px · FORMAT · DPR×` (the current viewport at the chosen density) instead of a bare
  `FORMAT · DPR×`, matching Visible.
- **The footer shortcut legend is accurate.** It lists `1–9/T/E tools`, zoom, undo and redo, delete,
  Esc and save instead of implying every tool has a number key and omitting redo.
- **HELP sits right, the rest of the masthead stays quiet.** A status plate briefly filled the gap;
  it was removed as clutter in a tool this small.
- **One timing scale.** `--t-press`, `--t-state`, `--t-sheen`, `--t-page` and `--t-loop` in
  `src/shared/tokens.css` tune the whole interface together. Everything is deliberately slower: a
  1.8 s sheen, 45 ms stagger, longer hover and page transitions, and 4–8.5 s ambient loops.
- **Smooth, gentle seal pop.** The old 6-stop spring with a rotation bounce stepped robotically on
  small number seals; it is now a 13-stop sampled `linear()` curve with ~8% overshoot and scale-only
  keyframes over .58–.68 s.
- **Visible sheens on both surfaces.** Ink-toned buttons use a white band, cream buttons a vermilion
  ink band; the old white-on-cream sweep was invisible. Bands are narrower, brighter, clipped and
  animated by `transform` only.
- **Press plate stacking fixed.** It was `z-index:-1`, behind opaque button backgrounds, which is
  why most controls had hover motion but no visible click reaction.

### Removed
- **The light/dark UI theme system.** Removed the `Theme` type, theme preference, `data-theme` token
  block, theme-switch controls in the popup/guide/editor, brand artwork swapping and both dark SVG
  variants. The product is single-theme (light) everywhere.
- **"Dark mode for capture."** Removed the Settings checkbox, `darkMode` option, the CDP
  `prefers-color-scheme: dark` emulation and its restore step, and the dark countdown and picker
  palettes. Captures no longer change the page's own colour scheme.

### Fixed
- **Editor menus stay inside the window.** The Blend and FONT menus are portalled to the page body
  and placed in viewport coordinates, so the scrolling inspector cannot clip a long menu and a later
  control cannot paint over it. The FONT panel's search, sample line and rows also keep their full
  height instead of being flex-shrunk into a sliver.
- **Editor menus open at once.** Only the font rows near the visible list measure and paint their
  family, so a library of hundreds of installed faces no longer stalls the first open; the large
  sample stays pinned under the search while the list scrolls. Blend and FONT rows now use the same
  hover rail and easing as every other dropdown.
- **Font previews stay readable.** Family names now use the UI face, and each row's in-face `Aa` is
  measured and scaled to fit its preview box, so display and script faces no longer clip or tower
  over the list. The sample line is larger and fits oversized faces the same way, and the text size
  slider now reaches 2400 px for headline-sized type on high-resolution captures.
- **Dragged text repaints its whole glyph.** Dirty regions now use the measured ink box, including
  display-face overhangs and shadow spread, so moving or re-fonting text leaves no striped remnants
  of the previous frame.
- **Text frames follow the letters.** The selection frame, its handles, the hit area and the size
  badge now use the measured glyph ink instead of the font's advance box, so installed display faces
  whose ascenders rise above the em box no longer paint outside their own selection frame.
- **Text resize tracks the pointer.** A corner drag now scales from the ink box measured when the
  drag starts and keeps the opposite corner fixed. Re-deriving the size from the box on every move
  fed the new size into the next measurement, so north and west drags grew faster than the pointer;
  the SIZE control also shows the new value when the drag ends.
- **Nothing shows behind the font search.** Only the family rows scroll inside the FONT menu, with
  the search field and the large sample as their fixed siblings, so a scrolled row can no longer
  appear behind or under the search field.
- **Live previews no longer leave the previous frame behind.** A preview only knows the committed
  style and the value under the pointer, so repaints now remember every box a preview has painted
  since the last full repaint. Scrubbing the text size up and back down, or hovering through font
  families of different widths, can no longer leave the wider or taller frame on the capture — the
  striped text remnants after a resize came from exactly that.
- **Blend modes preview on hover.** Pointing at a row in the BLEND menu now paints the mode on the
  selected marks — pen, line, arrow, rect, ellipse, highlight or text — and leaving the menu
  restores the previous mode. Before, a row only moved the hover rail and the mode applied on click.
- **Installed fonts are listed reliably.** The editor now asks Chrome's `fontSettings` API for the
  fonts installed on the computer (the manifest declares the permission), with the Local Font Access
  API as a fallback, so the FONT menu and its search include the real system families.
- **Blur marks no longer re-blur the capture.** Every repaint of a blur mark used to filter the
  whole screenshot, and each mark left the filter running over the full canvas.
  - The filter now covers only the marked area plus its padding, and large areas are filtered at a
    reduced resolution (1/2–1/4, chosen from area and radius) because a blur carries no fine detail.
  - The result is cached per mark, keyed by box and radius, along with a full-resolution copy for
    plain 1:1 repaints; while a mark is drawn, dragged or resized the cached pixels are offset or
    scaled so the gesture keeps its frame rate.
  - **Bounded memory.** The cache holds at most two entries and 80 MB of pixels (a full-resolution
    copy is skipped above 40 MB, the reduced copy still serves). Entries are evicted least recently
    drawn, and a mark's pixels are released immediately when it is deleted, cleared, undone or
    replaced — the canvas is resized to zero rather than waiting for collection.
  - Measured at 8K (8000 × 4000) with canvas acceleration disabled, one ~3100 × 2100 px mark: a
    first Soft blur preset click fell from ~249 ms to ~23 ms and Heavy blur from ~366 ms to ~29 ms.
    Repeats on a mark whose full copy fits stay at ~10–27 ms; a mark too large for the full copy
    repaints in ~42–59 ms instead of ~250–370 ms, and drag frames peak at ~49 ms instead of ~255 ms.
- **The overlay veil follows opacity.** Dimming outside a Spotlight mark used to keep its old
  opacity until the next full repaint, so moving the slider left the surround stale — and a look
  change could repaint the whole capture even when no mark wore the overlay. The veil is now
  compared exactly (a mark joining or leaving the overlay, or a different strongest opacity) and
  repaints once; presets that never touch it no longer repaint it at all.
- **The copy page claimed a save before it happened.** Save now waits for the download to report
  completion, and says so honestly when the transfer is interrupted or still running instead of
  announcing "Saved to Downloads" the moment the API call returned.
- **The colour picker accepts every CSS hex form.** Four-digit `#RGBA` shorthand was rejected
  although the canvas and text-shadow code already accept it; the picker now expands it like `#RGB`.
- **Shadow opacity ignored colours with their own alpha.** An 8-digit shadow hex (or 4-digit) was
  passed to the canvas untouched, so the opacity slider did nothing. The colour's alpha is now
  scaled by the slider, in both the painted shadow and the inline text preview.
- **Hover states vanished from Area and Element captures.** Picking an area moves the pointer away,
  so the menu or highlight that was hovered at the start closed before the screenshot. The picker
  now records the hovered chain (including a chain held just before the drag), and the capture
  re-applies it with `CSS.forcePseudoState` until the image is taken. Visible and Full page do the
  same for a hover that is present when capture starts, so the 3/5/10 s delay works with hover
  menus. Markers and forced state are always cleaned up; JavaScript-only menus still need the delay.
- **Resize handles were completely dead.** They were DOM siblings of the canvas with their own
  `pointer-events:auto`, so their `pointerdown` never reached the canvas listener. They now have
  their own gesture handlers, and dragging resizes rects, lines, freehand strokes and text.
- **Fill transparency was broken.** Fill is now nullable (`null` = no fill), so clearing and
  re-applying a colour keeps the chosen colour instead of resetting it to beige.
- **Colour wells were inert.** Clicking the stroke/fill/shadow block only focused its hex field, so
  the shadow colour could not be changed from the well at all. The well now opens the picker
  anchored to it, and clicking it again closes the picker. The old thin slider chrome was rebuilt as
  a painted notched rail with a square thumb over a transparent native range, so it looks consistent
  and still maps clicks and keys correctly.
- **Highlight corrupted the selected mark** when switching tools; per-tool defaults are now
  separate. Enter on a focused button no longer also triggered Save; the eyedropper's ARIA state
  resets on Escape; the blend list closes correctly and the slider has a proper square thumb and
  visible focus.
- **Dropdown pop-down replays on close too.** The geometric press was gated on
  `:active:not([aria-expanded="true"])`, so clicking to close produced no motion. The original
  direct button look was restored (border, fill, hard shadow, chevron — no extra wrapper), and the
  transform now comes only from `:hover` → `:active`. `aria-expanded` keeps its border colour and
  chevron rotation but no longer owns the transform, so opening and closing both sink and lift
  identically.
- **Tiled captures respect the large-capture gate.** The tiled path returned before the confirmation
  check, silently capturing 40–100 MP tall pages with the option enabled.
- **Editor correctness.** Freehand path resize now scales uniformly from the opposite corner (west/
  north handles work), zero-size shapes are discarded, and the download listener is attached before
  the download so a fast completion cannot leave Save permanently disabled.
- **Press feedback is visible and smooth on EVERY control.** Three independent causes were fixed: an
  author `!important` on `.tab .ui-btn__press` sat above the animation cascade level and killed
  those presses entirely; `pointerleave` cancelled the animation mid-flight; and an ease-in curve
  left opacity at ~0.007 for the first 40 ms. The plate is now WAAPI-owned with no CSS opacity
  rules, an immediate attack to a 0.28 peak, same-id reduced-motion flash, dropdown buttons hydrate
  at creation, and editor tools/swatches hydrate too.
- **Editor tools behave correctly.** Highlight no longer paints a misleading selection box around a
  live freehand stroke (only committed geometric shapes show brackets and handles), every tool now
  honours the chosen colour, the arrow head has correct math and a filled apex, pixelate samples the
  selected region, blur/eraser re-render from a pristine source, and Clear is enabled once marks
  exist.
- **Fully custom controls.** The editor's width slider is a square, hard-shadowed range input with a
  live filled track; the keep-open checkbox is custom too — no default browser UI anywhere.
- **Large captures can be annotated or copied.** The handoff was a single base64 string in
  `storage.session`, which exceeds its 10 MB quota for a few-megapixel PNG. It is now one single-use
  record per slot in the extension-origin IndexedDB database, so large captures work and Annotate +
  Copy together no longer silently drop one.
- **Lazy-image warm-up no longer aborts long pages.** Its single ~27 s evaluate used the 20 s
  command timeout, failing mid-scroll and leaving the visitor's tab scrolled down; it now uses the
  capture budget.
- **Save waits for download completion** in the editor before closing the tab, and tall captures no
  longer scroll to an unreachable top.
- **Guide shimmer leaking across the page.** `.cta` lacked `position: relative`, so its absolute
  shimmer pseudo-element was anchored to the viewport and was not clipped by `overflow: hidden`.
  It is now the containing block and the sweep stays inside the button.
- **Guide layout polish.** The table of contents no longer shifts (and rewraps) its active label,
  two-line items align their number badges, screenshot cards auto-fit their columns and clip their
  hover scale, and the reading bar and active-section tracking do less work per scroll.
- **Inspector layering.** The Blend menu could open behind later inspector sections once the shadow
  controls made the rail taller. The section entrance animation no longer creates a stacking
  context, and the menu wrapper has an explicit layer.
- **Text and highlight selection.** Text hit-testing now has an 8 px target, highlights and lines
  use segment-distance hit-testing instead of loose bounding boxes, and saving guards a missing
  downloads API or a synchronous download failure.
- **Editor feedback and layout.** Property commits now use readable labels ("Shadow colour
  applied"), refresh the affected layer chips and blend names, and report the actual tool ("Blur
  added · Select"). The footer keeps its single-line layout by hiding the shortcut legend below 1400
  px, while the inspector scroll position and layer-list position survive edits.
- **The guide's tap targets stay at 24 px.** The footer's “Back to top” link measured 20 px tall
  and now measures 24 px, raised by padding with a matching negative margin so the footer itself
  does not move. The table-of-contents rows were measured in the two-column layout at and below
  820 px too: 30.8 px for a one-line label and 47.6 px for a two-line one, the same heights as
  the single-column guide, so the documented target-size claim covers both layouts.
- **Text layers read like every other layer.** A text mark committed from the inline editor used
  to be named `text`; it now takes the same per-tool number as a mark created by dragging
  ("Text 1", "Text 2"), from the one naming helper both paths share.

### Updated
- Regenerated all screenshots and rebuilt `dist` without theme or dark-capture assets; refreshed the
  README, INSTALL, guide and all `docs/` pages, with the guide's tap-target sizes and contrast pairs
  now measured rather than asserted; updated and pruned tests accordingly. Added popup coverage for
  extension and store pages plus attach-error classification; the unit suite is at 192.

## [0.7.2] — 2026-11-20

### Added
- **Monitor resolution is the first-run default.** A fresh install selects the detected monitor size
  instead of the generic 1440 × 900; saved preferences are never overwritten on reopen.
- **Browser zoom warning.** The popup detects the target tab's zoom with `chrome.tabs.getZoom` and
  shows a non-blocking warning near CAPTURE when it is not 100%, with a **Reset zoom** button that
  only changes the tab on an explicit click. The Console also records the zoom factor. No new
  permission: `tabs` was already declared.
- **Explicit local-file error.** `file://` and extension pages now return a dedicated `LOCAL_FILE`
  error with a clear message instead of the generic restricted-page text. The popup no longer swaps
  in a different web tab when the active tab is a local file, so the user sees why the capture failed.

### Changed
- **Lazy-image scrolling improved and documented.** The checkbox is now "Load lazy images by
  scrolling". The scroll pass restores the visitor's original scroll position instead of jumping to
  the top and uses a longer 300 ms pause per step. The in-app guide and all docs now explain what it
  does and why it is needed (CDP `captureBeyondViewport` does not trigger lazy loading).
- Version bumped to 0.7.2 throughout.

### Fixed
- **Unsupported tabs are refused immediately.** The popup checks the active tab's URL before
  starting a job, so a local file or extension page shows a clear error instead of leaving the button
  in "Capturing". The popup no longer silently captures a different web tab.
- **No more opaque `[UNKNOWN]` capture failures.** Non-`CaptureError` browser errors now map to
  `CAPTURE_FAILED` with sanitised detail (URLs stripped), and the tiled full-page path decodes
  raw CDP base64 correctly and wraps stitching failures in `CaptureError`.
- **Extension-page captures behave sensibly.** With only the Guide page open, CAPTURE reports a clear
  no-active-tab error instead of trying to debug the extension and failing later.
- **Lazy-image option actually works where it can.** It now runs only in Full page mode, waits for
  in-flight images, and verifies/restores the original scroll position; it is documented in a
  dedicated guide section explaining which modes it applies to.
- **Zoom restore.** A zoomed tab is temporarily set to 100% for the capture and restored to its
  original factor (for example 80% back to 80%) on success or failure.

## [0.7.1] — 2026-11-17

### Added
- **Safe release-zip guide.** `RELEASE-ZIP-GUIDE.txt` (git-ignored, maintainer-only) documents how to
  build, inspect, scrub personal paths from, zip and verify the prebuilt Chromium zip for GitHub
  Releases. `.gitignore` now always excludes `dist/`, `bun.lock`, `node_modules/`, generated zips and
  that guide. The beginner and README install sections cover portable Bun from the Bun releases page.
- **Two documented build flavours.** `bun run build:user` (the default) builds and validates `dist/`
  with no `node_modules` and no Playwright; `bun run build:dev` runs the full developer gate after
  `bun install`. README and INSTALL.txt now cover prebuilt GitHub Release zips, installing Bun via
  script or portable binary on Linux/macOS/Windows, Playwright being dev-only, `bun.lock`, and a clean
  reinstall (exact folders/files to remove). Docs now use the real GitHub path
  `BayJoi/spectra-capture`.
- **Themed, animated picker overlays.** The Area and Element highlights match the popup's light or
  dark palette, including the hard offset shadow used by the buttons — with a much lighter fill so
  the page stays readable. All four corner brackets share one smooth pulse, and a small accent square
  traces the whole selection; overlay and Element highlight fade in/out. The Element box morphs
  between targets with a soft, bounce-free 0.28s transition. Picker motion follows the main
  **Motion effects** switch (and reduced motion); there is no separate picker-motion setting.
  Only the validated theme and booleans are interpolated into the fixed CDP expression.
- **Picker timeout switch.** A **Picker timeout** checkbox on the Settings tab turns the old 60-second
  Area/Element limit on; it is off by default, so a pick now waits for the user instead of expiring.
  Escape still cancels immediately.
- **Settings tab.** Tab 3 is now labelled Settings; its previously added tools remain in place.
- **Save notifications toggle.** A new **Save notifications** checkbox on the Settings tab lets you turn
  the "saved" system notification off; it is on by default to preserve existing behaviour. The
  service worker reads the preference from local storage before creating the notification, so the
  choice applies without changing the capture flow or the manifest permission (MV3 cannot drop a
  declared permission at runtime).
- **Monitor resolution preset.** A new "Display" group in the preset dropdown holds a **Monitor**
  option that reads your screen's resolution on open via `window.screen` and adds it as a selectable
  size at 1×. It is an ordinary dynamic preset, so selection, syncing, density controls, validation
  and all four capture modes work with it unchanged. Out-of-range displays are refused, not clamped.
  No new permission or network access.
- **Four capture modes.** Visible and Full page are joined by **Area** (drag a rectangle) and
  **Element** (snap to a button, card, image or section). Selection uses Chrome's own
  `Overlay.setInspectMode` picker where available, with a fixed-expression injected overlay as a
  fallback. No new host permissions and no content scripts.
- **Settings page** (tab 3 of the popup): a 0/3/5/10 second delay, dark colour-scheme capture,
  hiding of sticky elements, Save As, copy-to-clipboard and an annotation editor. The Console moves
  to tab 4.
- **Copy page** — a focused extension tab that writes the PNG to the system clipboard, with a
  Download fallback and auto-close. Requires the `clipboardWrite` permission.
- **Annotation page** — a full-resolution canvas editor with pen, arrow, rectangle, ellipse,
  highlight, blur/redact and text tools, undo, colour and stroke controls, and Save back through
  the existing local download pipeline.
- **Local tiled capture** for very tall full pages: bounded CDP slices are stitched with an
  OffscreenCanvas in the service worker, so pages beyond the old single-shot height cap work.

### Changed
- **Dark mode redesigned.** Replaced the inverted cream borders/buttons and over-saturated red with a
  warm charcoal canvas, lifted surface tiers, muted borders and a softened terracotta accent. Added a
  `--glare` token so progress/reading-bar sweeps are theme-aware, and aligned the WebGL backdrop,
  picker overlay, countdown badge and dark brand artwork to the same palette. Brand swapping now also
  runs on the annotate and copy pages. All screenshots regenerated.
- **Final cleanup pass.** Removed dead helpers and strings, deduplicated base64-to-Blob and URL
  classification into shared modules, serialised job writes to avoid stale-status races, capped
  annotation undo memory and rAF-throttled its preview, fixed a guard in download completion, added
  a settled guard, and cleared the single-use pending image after handoff. Fixed stale comments,
  test names, wrong Playwright suite descriptions, broken counts and false docs claims across the
  guides. The in-app guide was reorganised into 11 logical sections with no duplicated privacy or
  motion text. The validator now also checks `copy.css` and `annotate.css`.
- All licence texts now live in `licenses/`: the third-party licences and credits file moved there
  from the project root, while the build still ships it as `THIRD_PARTY_LICENSES.txt` in `dist/`.
  Every doc link and build path was updated. The README project tree now shows folders only, and no
  documentation refers to a concepts folder (it was removed).
- New options are validated with the same field-by-field sanitisation as the existing ones; region
  geometry from untrusted messages is validated and dropped when malformed.
- The popup pages scroll, so all tools are reachable in the fixed-height window. Density options
  stay unrestricted in Area/Element mode because the size is chosen interactively.
- Guide, README, INSTALL, security/compatibility/testing/research docs and all screenshots updated;
  version bumped to 0.7.1 throughout.

### Changed
- User-facing download instructions now point only to the stable `releases/latest` link, so users
  always land on the newest release without looking up a version number.

### Fixed
- **Licence and release naming cleaned up.** Filled in the real copyright holder in the Apache 2.0
  appendix instead of the `[yyyy] [name of copyright owner]` template, corrected the relicensing
  version in README to 0.6.0 (matching NOTICE and the changelog), removed a stale "magnetic buttons"
  reference from the third-party credits, and dropped the `-chromium` suffix from the release zip
  name everywhere: `spectra-capture-<version>.zip`.
- **Shell-specific commands in the docs.** The release-zip guide and clean-reinstall instructions now
  label every command by shell and include cmd.exe equivalents (`dir`, `findstr`, `tar`, `rmdir`)
  alongside PowerShell, so plain Command Prompt users no longer hit "not recognized" errors.
- **Build preflight protects source assets.** `bun run build:user` now checks that `docs/screenshots/`,
  both files in `licenses/`, the manifest and the font exist before it touches `dist/`, and fails with
  a clear message instead of producing a broken build. The clean-reinstall docs now give exact delete
  commands and warn against wildcard deletes. The build only ever copies these assets into `dist/`;
  it never moves or deletes them.
- **Older test folders brought up to date.** The integration manual checklist is now 0.7.1 and
  Chromium-only, covering the four modes, Monitor preset, Settings switches and picker behaviour.
  Fixed a stale `#console-toggle` selector in the snapshot tool (now tab 4), refreshed fixture labels
  and aligned the raw-CDP double with `CdpTransport`.
- **Active tab highlight is visible in light mode.** The selected page-tab card used the generic
  selection tint, which was far too pale against the light background. It now has its own
  `--tab-active` wash in both themes — a stronger warm tint in light mode, the existing look in dark
  — so the highlighted tab reads clearly. The popup Playwright suite checks both themes.
- **No hover blur on buttons.** The magnetic pointer-tracking transform (fractional pixels applied
  to every button and tab) was removed; hover now uses only the existing hard-shadow states.
- **Audit and code sweep.** Hardened the picker lifecycle (single settle guard, promise always
  resolved on cleanup, stale-overlay removal on every capture and on worker recovery), rejected
  non-primary clicks in Element mode, stopped inherited/prototype-polluted values entering prefs,
  refreshed the saved-size dropdown label, fixed tiled full-page capture at 2×/3× (tile height now
  derives from density instead of a fixed 8000 CSS px), and re-sanitized stored filenames before
  download. Added regression tests; removed the unreachable native-picker path and unused strings.
- **Settings screenshots renamed.** `popup-tools.png`, `popup-tools-bottom.png` and `tools-list.png`
  are now `popup-settings.png`, `popup-settings-bottom.png` and `settings-list.png` in the docs, the
  in-app guide and the generator, with the overlay screenshots regenerated to show the new motion.
- **Area picker no longer stutters the browser.** Its dimming veil was a `9999px` inset box-shadow
  and its shadow was animated continuously — both force full-page repaints on every frame — while
  every `pointermove` wrote geometry directly, thrashing layout. The veil is now a single translucent
  background, shadows are static, ambient/settle motion uses only composited `opacity`, and pointer
  reads/writes are batched to one per animation frame. Regression guards cover all three.
- **Guide spacing below image rows.** The `.shot-grid` had a top margin but no bottom margin, so the
  note under the Area/Element screenshots sat flush against the frames. Image rows now have a
  matching bottom margin and the note has clear breathing room.
- **Text selection works again after a capture.** The Area picker left its capture-phase `pointerdown`
  listener attached after a successful pick; because that handler calls `preventDefault()`, every
  later click on the page was suppressed until a refresh. The picker now removes all its listeners on
  completion, and `clearPickerArtifacts()` releases them too if the pick times out. Covered by a new
  real-browser Playwright suite.
- **The guide shows current screenshots.** Regenerating screenshots now copies them into
  `dist/screenshots/` as well, so the built extension no longer serves stale images after a rebuild.
- **Theme switching no longer flickers.** A View Transition circular reveal and then a CSS colour
  fade were both tried and removed: the former rasterised the document and flickered the tab bar,
  tab numbers and popup, while fading `background-color` flashed light → dark on every popup open
  (the theme is applied asynchronously after first paint). Themes now apply instantly; only the
  switch thumb keeps its tab-indicator slide.
- **Viewfinder readout no longer overflows.** Full-page mode put two long strings into the 18px
  single-line readout, so they ran together and clipped. The viewfinder now shows only the short
  output width; the full-page height note moved to a one-line hint below it, and the animated
  megapixel counter is cancelled when the element is cleared so it cannot write a stale value back.
- **Pixel density no longer changes when switching capture modes.** `renderDensity()` was overwriting
  the saved preference with a temporarily clamped value, so choosing 3× in one mode and switching
  away permanently lost it. The displayed density is now separated from the chosen one: a value that
  is too large for the current size is shown clamped, but the original choice is restored as soon as
  that size/mode allows it. Verified in a real browser (3× survives Area → Visible → Full page →
  Visible). The density hint now explains why a higher value is unavailable.
- **The guide now shows Area and Element screenshots** generated from the real picker overlays, with
  the section note corrected to describe the on-page overlay.
- **Element captures no longer contain the blue inspector highlight.** Real-browser reports showed
  Chrome's native `Overlay` highlight is drawn on the compositor surface and leaks into
  `Page.captureScreenshot` even after `hideHighlight()`. Both Area and Element picking now always use
  our own injected overlay, which is removed from the DOM before capture; the native inspector path
  is disabled. Verified in a real browser: dragging returns the exact rect, element hover highlights
  and clicks return the element rect, and the overlay/cursor are always cleaned up.
- **Interactive picking now closes the popup** so it cannot sit between the user and the page.
- **A fresh, re-attached debugger session takes the final picture**, forcing a clean compositor
  surface so elements are not partially rendered or missing in the saved image.
- **Interactive selection accuracy and leftovers** (reported with screenshots): the native area
  picker's `screenshotRequested.viewport` was being shifted by a scroll offset even though DevTools
  passes it directly as a document clip — picks on scrolled pages landed in the wrong place. The
  CDP highlight is now explicitly cleared and given a frame to disappear before capture, so it no
  longer appears inside saved images. The injected fallback overlays no longer swallow hit-testing
  and restore the cursor, so the crosshair does not stay stuck after a pick. Added a regression test
  for the coordinate space.
- **Tools page text and spacing:** shortened the intro, removed the delay hint, tightened the gap
  under the Delay dropdown, and kept the same clean spacing as the other tabs.
- **Banner artwork** updated to v0.7.1 and the new four-mode tagline.
- **Tools page UI** (reported with screenshots): the active-tab underline was sized for three tabs
  and drifted between tabs 3 and 4 — it is now 25% for the four-tab layout. Tools switches now use
  the same custom square checkboxes as the Output options, and their cards have the project's hard
  offset shadow, consistent spacing and theme-aware colours. Popup pages scroll so every tool is
  reachable.
- **Interactive picker robustness:** the DOM domain is enabled before element picking, and the
  injected-overlay fallback uses a per-command timeout long enough for a user to finish dragging.
- **`RESTRICTED_URL` on normal web pages.** Without the `tabs` permission, Chrome 153+ returns
  `undefined` for `tab.url` on tabs outside the current `activeTab` grant. The popup also cached the
  target tab when it opened, which could go stale. The manifest now requests `tabs` (metadata only),
  the target tab is resolved freshly on every CAPTURE press, and extension pages are skipped in
  favour of the web page in the same window.
- **Impossible size options are no longer selectable.** Full-page mode previously checked only
  width × density against the per-side limit, ignoring total megapixels. Density options that would
  certainly exceed the limits are now disabled using a realistic full-page height estimate.

## [0.7.0] — 2026-11-16

### Removed
- Legacy build targets and their platform adapters. The project is now a single
  Chromium Manifest V3 build in `dist/`.
- Removed the extra capture backend, API adapter, background page, download
  adapter, manifests, build folders and their tests and documentation.

### Changed
- The build now produces only `dist/`; the extra build scripts and per-target
  validation branches are gone. Source files call `chrome.*` APIs directly.
- Version bumped to 0.7.0 in the package, manifest, README badge, INSTALL,
  the guide and the documentation headers.
- README, INSTALL, help page and all documents now describe a single Chromium
  MV3 extension.

## [0.6.4] — 2026-11-16

### Fixed
- Chromium `RESTRICTED_URL`: Chrome 153 scrubs `tab.url` under `activeTab` for
  restricted pages, and the service worker's `lastFocusedWindow` can drift. The
  popup now resolves the target tab in its own `currentWindow` context and
  passes it in `START_CAPTURE`; the worker trusts it. Verified in Playwright's
  Chromium.
- Restricted-page messaging now tells the user to open a normal web page.

## [0.6.3] — 2026-11-16

### Fixed
- Popup rendered but every control was inert: `await chrome.*` was used where
  the namespace was callback-based. All calls now go through a promise adapter,
  and `wire()` runs before `init()` so a storage failure cannot disable the UI.

## [0.6.2] — 2026-11-16

### Added
- Seamless five-colour rings in every brand SVG and an explicit two-row
  viewfinder layout.

### Fixed
- Viewfinder readout overlap, and a stray mark under the mascot's eye.

### Changed
- Generalised the copyright holder and regenerated documentation screenshots.

## [0.6.1] — 2026-11-16

### Added
- Dark-theme brand artwork, theme-aware highlight tokens and hard offset
  shadows on the LIGHT/DARK and HELP controls.
- Cropped high-resolution control screenshots in the guide.
- Target-specific manifest validation and a source-first security audit.

### Fixed
- Shimmer escaping its button, wrong dark-mode highlight colours, guide step
  text breaking in the grid, guide reveal animation hiding content, cramped
  OUTPUT and CONSOLE spacing, viewfinder readout position, and inconsistent
  step badges.
- Background worker unload leaving a debugger attachment behind.

## [0.6.0] — 2026-11-16

### Added
- Three build targets from one source tree, a capture backend using CDP,
  platform adapters, custom square controls, a layered motion system, a guide
  page, Playwright tests, an Apache 2.0 licence and full documentation.

### Changed
- Replaced the monospaced font with Inter 4.001 variable, pinned across the UI.

## [0.5.3] — 2026-11-14

- Previous MV3-only release.
