# Testing (version 1.0.0)

This file records what was run, what passed, and what was **not** run. A test is only called passing when it actually ran.

## 1.0.0 — large images, streaming PNG, Squoosh and polish (2026-12-16)

- **Unit suite: 295 tests in 23 files, 0 failures, 35 147 expectations** (`bun test`). New files and
  cases cover the 16,384 px editor gate (`editor.test.ts`), prefs and capture options for
  `largeEditor` (`settings.test.ts`), controller skip-and-save behavior and early streaming refusal
  (`protocol-flow.test.ts`), the pure streaming band/column planner, the batched PNG encoder, and
  the 1920 × 1080 menu limits (11× normal, 12×/16× unlocked by Max PNG for PNG only).
- **Full e2e run: 19 commands, all exit 0.** The run covered `build:user`, all six raw-CDP suites,
  both tile-seam density suites, and all ten Playwright suites.
- **Playwright (real unpacked extension): 10 suites pass.** `e2e:pw` message flow reached the worker
  (job ended `failed` with `DEBUGGER_BUSY`, 5 console entries, as expected under Playwright);
  `e2e:pw:popup` passed its five checks (23 custom buttons, height memory, 4 GB budget, 267.4 MP
  warning wrapping in 3 lines with CAPTURE ending at 544 of 600 px); `e2e:pw:guide` (5 steps,
  13 framed cards, 29 screenshots loaded); `e2e:pw:picker`; `e2e:pw:hover`; `e2e:pw:annotate`;
  `e2e:pw:copy` (countdown 8→7→6 s, untouched tab closed at 8.0 s, Save complete/interrupted/refused
  and blocked copy reported); `e2e:pw:fixtures` (7 local pages); `e2e:large` (7000 × 5000 editor,
  blur spread 0, eraser clean, pixelate block equal); and `e2e:large-gate` (blocked by default,
  two-step warning when enabled, cancel closes).
- **Raw-CDP e2e with the real extension: 245 checks, 0 failures.** Protocol 20/20, popup behaviour
  39/39, dropdown 15/15, full capture 33/33 (12 complete downloads, 191 console entries, no error),
  density 87/87, streaming/Squoosh 17/17, tile-seam density 20/20, and the software-GPU 8192 px cap
  run 14/14 (6× saved 8196 × 4608 from 4 tiles, 15.5× saved 21,173 × 11,904, no repeated or lost
  row). Density saved the exact sizes for the 16K, 32K, 65K and 1200 × 36,000 cases, plus the
  390 × 844 maximum (11,115 × 24,054 in 4.8 s). The popup test checks that the hint names the
  browser canvas area rather than the machine, each blocked row has its reason, Max PNG unlocks
  16× for PNG, and JPEG quality is disabled for PNG. Streaming saved a 32,767 × 8,193 PNG
  (268.46 MP, 1,085,739 bytes, exact header, 18 tiles); Squoosh OxiPNG reduced a 26,233-byte PNG to
  9,756 bytes and MozJPEG made a 23,957-byte JPEG an 18,155-byte progressive file.
- **Screenshots:** `bun run screenshots:pw` regenerated all documentation images and added
  `squoosh-options.png`, `large-editor-toggle.png`, `annotate-large-blocked.png`,
  `annotate-large-warning-1.png`, `annotate-large-warning-2.png`, `annotate-footer.png`,
  `guide-limits.png` and `guide-editor.png`. The options crop now includes all four Output options.
- **Build and validation:** `bun run typecheck` and `bun run build:user` pass (6 bundles, validation
  clean, including the new IJG licence preflight). `build:user` also passed again at the start of
  the full e2e run.

### Feature-to-test map

| Feature | Automated coverage |
| --- | --- |
| Capture modes (Visible, Full page, Area, Element) | `protocol-flow.test.ts`, `full-capture.e2e.ts`, `fixtures.ts`, `picker-cleanup.ts` |
| Size fields, presets, density ladder, limits | `dimensions.test.ts`, `presets.test.ts`, `ratios.test.ts`, `popup.ts`, `popup-behaviour.e2e.ts`, `density.e2e.ts` |
| Tiled capture, GPU cap retry, low-RAM tile budgets | `tiled-capture.test.ts`, `cap-retry.test.ts`, `caps.test.ts`, `streaming-png.test.ts` (planner) |
| Streaming PNG and Max PNG gate | `streaming-png.test.ts`, `editor.test.ts` (planner), `protocol-flow.test.ts` (early refusal), `streaming-squoosh.e2e.ts` |
| Squoosh PNG/JPEG fallback and caps | `streaming-squoosh.e2e.ts`, `compatibility.test.ts` (assets/CSP), `compatibility.test.ts` (licence files) |
| Large editor gate and two-step warning | `editor.test.ts`, `settings.test.ts`, `protocol-flow.test.ts`, `large-editor-gate.ts` |
| Annotation editor tools, layers, save, handoff | `preview-scale.test.ts`, `ui-rules.test.ts`, `annotate.ts`, `large-editor.ts` |
| Copy page, editor format choice, clipboard keep-open | `auto-close.test.ts`, `copy.ts`, `annotate.ts` |
| Naming, folders, downloads, countdown | `filename.test.ts`, `copy.ts`, `annotate.ts` |
| Settings, storage, shortcuts, notifications | `settings.test.ts`, `notify.test.ts`, `job-store.test.ts`, `popup-behaviour.e2e.ts`, `run.ts` |
| Console folding, errors, cleanup and recovery | `errors.test.ts`, `cleanup.test.ts`, `job-store.test.ts`, `protocol-flow.test.ts`, `run.ts` |
| Picker overlays, hover freeze, motion and cleanup | `region-picker.test.ts`, `picker-cleanup.ts`, `hover-freeze.ts`, `popup.ts` |
| Guide page, screenshots and accessibility rules | `guide.ts`, `ui-rules.test.ts`, `compatibility.test.ts` |
| Version, manifest, CSP, local-only, licensing | `compatibility.test.ts`, `scripts/validate.ts`, `build:user` |

## 0.10.0 — the limit is the machine, not a fixed number

- **Unit suite: 271 tests, 23 925 expectations, 20 files, all passing** (`bun test`). New cases cover
  the 16K size fields (16 384 accepted, 16 385 refused), a computed maximum past 16× (28.5× at
  390 × 844, 81.5× at 200 × 200), `limitReason()` choosing the limit (now `side`, `area` or `memory`),
  and a refusal message that names the density that fits.
- **Two extreme sizes measured with the real extension** (`bun run e2e:density`, cases `small` and
  `16k`): 390 × 844 at 28.5× saved **11 115 × 24 054** (267 MP) from 12 tiles in 5.0 s, and
  16 384 × 200 at 1× saved **16 384 × 200** in 0.7 s. Both matched their headers exactly and logged
  no error. The 16K case is one screenshot at the side cap, so the raised CSS limit is real.
- **The menu adjusts and explains.** The popup Behaviour test now checks that a phone viewport
  offers a density above 16×, that the hint names the machine or canvas limit, that a density which
  no longer fits is changed to one that does, and that the hint says it was adjusted.
- **A large picture warns before it starts.** The popup shows a line above CAPTURE with the size, a
  rough time and a memory note. The Behaviour test set 390 × 844 at 28.5× and read
  "Large picture: 267.4 MP. It may take about 27 s, or up to 54 s for a detailed page. It also
  needs much memory, and a slower computer takes longer." A normal 800 × 600 at 1× shows no line.
  At the real 380 × 600 popup that line wrapped to **3 lines with no clipping**, and CAPTURE ended
  at **544 px of 600**, also with the browser-zoom warning shown above it. `e2e:pw:popup` now checks
  this layout, so a longer message cannot push the button off the popup or cut its own text.
- **The large-picture time is measured, not guessed** (`bun run measure:capture`, needs
  `CHROME_PATH`; add `NOISE=1` for the worst case). It drives the real popup with a raw CDP socket,
  times each capture from the CAPTURE press to `done` (after the file is on disk), and reads the
  **saved PNG's own header** so the size is the file, not the request. Add `BIG=1` for the 267.4 MP
  canvas ceiling (390 × 844 at 28.5×). The size fields are set with the ratio on Free, because a
  locked ratio would rewrite one field from the other and measure a different picture. Every PNG
  screenshot asks
  Chrome for its faster encoder (`optimizeForSpeed`), on one shot and on tiles alike. On this
  desktop a plain page took 0.58 s at 1.9 MP, 0.70 s at 17.3 MP, 1.57 s at 69.1 MP, 2.15 s at
  108.0 MP and 2.90 s at 155.5 MP (about 50–55 MP/s at the largest sizes). The same sizes filled
  with random noise, the worst case for the PNG encoder, took 0.72 s, 1.67 s, 12.3 s, 20.6 s and
  29.8 s (about 5 MP/s); **267.4 MP took 41.3 s** against the line's 54 s bound, and the saved file
  was the full 11 115 × 24 054 px. A real photo-heavy page
  (`PAGE=photo-page.html`, a full-bleed photograph, a 300 KB JPEG at 1184 × 880) took **11.3 s at
  108.0 MP** and **15.0 s at 155.5 MP**, against the line's 11 s and 16 s — within a fifth, so the
  estimate fits a real page.
  Pages differ about tenfold in speed, so the line gives a range. The first number uses **10 MP/s**
  and the second is twice it, the bound for a detailed page: the 267.4 MP example says **27 s, or up
  to 54 s for a detailed page**. A plain page finishes well under the first number, a photo-heavy page
  is close to it, and random noise lands under the second: 29.8 s at 155.5 MP against 32 s, and
  41.3 s at 267.4 MP against 54 s. The 2× bound holds at the ceiling, so it stays. A shortcut
  capture has no popup, so the worker shows the same warning as one system notification, and the
  Console gets one warning line.
- **Open and repaint times on a 96 MP capture** (`bun run measure:editor`, 12000 × 8000, headless
  Chromium, 5 runs, median): the editor opened in **443 ms** and a full repaint took **1.5 ms**
  (17 ms to the next frame). The base is one scaled cache made when the surface changes: 6000 × 4000
  (96 MB) at the automatic 1/2 preview, against 384 MB for the old full-size copy, which opened in
  620 ms. Against the uncached image source (427 ms) the cache costs about 16 ms once and nothing
  per frame. `PREVIEW=full` switches to Full after opening and reports that switch as a third number.
  `BUILD_DIR` picks the build, so a variant can be measured against `dist`.
- **Full preview costs a full-size cache** (`PREVIEW=full bun run measure:editor`, same 96 MP
  picture, 4 runs, median). Turning the 1/2 preview off made a 12000 × 8000 canvas in **about
  2.3 s** with or without the cache (the slow part is the first full repaint; the cache build fits
  inside it). After that, one full repaint took **1.5 ms** with the cache and **245 ms** without it,
  and the next frame came at 17 ms against 250 ms. So the cache holds 384 MB at Full preview and
  turns a 4 fps repaint into a fast one; without it the picture is smaller in memory but editing at
  Full size is slow. The edit path is the same either way: the capture is the only base.
- **The editor on a 35 MP capture** (`bun run e2e:large`, new): a 7000 × 5000 picture opened at the
  automatic 1/2 preview (canvas 3500 px, footer "Preview 50%"). A blur, a pixelate and an eraser
  were drawn with the mouse, then Save was read back at full size: **7000 × 5000**, sharp stripes
  outside the marks (lightness spread 255), a blur inside its box (spread 0), a pixelate block with
  equal pixels, and no pen stroke left under the eraser.
- **The eraser was broken and is fixed.** It sampled the live scene, so a pen stroke drawn before
  it was copied back and stayed visible (the check read 194,64,43 — the accent red — before the
  fix). It now fills its stroke with the capture itself, so a pen stroke, blur, dim or pixelate
  under it is removed. The base is the decoded image plus one canvas cache at the on-screen size, so
  there is a single path at every size.
- **Why the base path changed the text-scrub repaint.** Drawing the base straight from the decoded
  image made a mark's soft shadow edge composite 1–3 units differently from a canvas blit, so a
  frame painted after a scrub differed from the same frame after a hide/show by up to 43 faint
  pixels; a canvas copy of the capture made it byte-identical. The cache canvas keeps that exact
  canvas-to-canvas result, and a style commit now always repaints the whole frame instead of only a
  region, so a committed picture matches any later full repaint.
- **High densities in all four modes.** The same test selects Area and Element at 390 × 844 and
  reads the menu: both offered **28.5×**. The old hint named the machine; 1.0.0 now names the
  browser canvas area instead. The unit test checks that their list equals the Viewport list at that size, and
  that a pick larger than the viewport (6144 × 3456) is still gated after the pick.
- **A forced 8192 px cap, on a GPU this computer does not have** (`bun run e2e:cap`, which starts
  Chromium with SwiftShader): the GL probe answered **8192** exactly, so the tiling below is driven
  by that cap, not by this machine's card. At 6× the 1366 × 768 page saved **8196 × 4608 from
  4 tiles**, and at 15.5× it saved **21 173 × 11 904**. The colour checker read every row of both:
  0 bad rows and drift ≤ 0 band, so no band was repeated or lost at a tile edge.
- **The retry is proven with a fake failure** (`development/tests/unit/cap-retry.test.ts`, 12 tests).
  A clamped image (4096 px wide when 8196 was asked for), an unreadable header, and an empty image
  (`IMAGE_INVALID`) each cause one retry that halves 8192 to 4096 and returns the tiled picture. The
  same rule covers the tiled path: an empty tile, or a tile smaller than its clip, is marked with the
  cap it used, and the grid runs again at 4096 and then 2048. An exact size is kept without tiles,
  the cap never halves below 2048, and a blank page or a timeout or protocol error is rethrown
  instead of retried.
- **The retry did not come from real hardware.** A single shot **18 000 px wide succeeded** on the
  8192 px software GPU (Chromium composes it), so no true single shot failed at the cap in the
  browser. The retry path is therefore proven by the unit test above, and the browser proves the
  tiling at the forced 8192 px cap.
- **Not run for this record:** the computed 81.5× at 200 × 200 (the canvas allows it, but it was not
  captured), and a 16K-tall page.

## 0.9.0 — high density, tiled grids, a measured budget

- **Unit suite: 249 tests, 1391 expectations, 18 files, all passing** (`bun test`). New cases cover
  the caps (RAM buckets, canvas ceiling, probe sanitising), the density ladder and its computed
  maximum, a 50 MP budget refusing 10× while keeping 6×, the grid plan (exact coverage, columns,
  remainder rows, one tile, empty), and the changed gates in the protocol flow.
- **Density measured end to end with the real extension.** `development/tests/e2e/density.e2e.ts`
  runs as the last step of `bun run e2e` (and alone as `bun run e2e:density`). It drives the real
  popup, presses CAPTURE (twice when the job asks for confirmation) and reads each saved PNG's
  header and byte count. The four cases are 6× at 1366 × 768, 6× at 3000 × 200 (columns), 2× on the
  12000 px page (rows) and the computed maximum at 1366 × 768. Software rasterisation (`--disable-gpu`, the default of the
  harness): 1366 × 768 at 6× saved **8196 × 4608** in 1.2 s as one screenshot; at 10× saved
  **13 660 × 7680** in 2.2 s from 5 tiles; at the computed maximum 15.5× saved **21 173 × 11 904**
  (252 MP) in 5.0 s from 18 tiles; 3000 × 200 at 6× saved **18 000 × 1200** from two columns; and
  1440 × 12 000 at 2× saved **2880 × 24 000** from three tiles. With GPU rasterisation
  (`SPECTRA_GPU=1`) the same four cases saved the same sizes; the maximum took 22.1 s and the tall
  page 5.3 s. Every size matched its header exactly and the worker logged no error.
- **No band is repeated or lost at a tile seam.** `development/tests/e2e/density-bands.e2e.ts`
  (`bun run e2e:bands`) captures a fixture whose every CSS row has a unique colour (the row number
  is encoded in red and green) and labels every 100 px. Each saved PNG is decoded in the browser,
  one colour is read per device row, and the row is compared with the CSS row it must show. Cases:
  a 1× reference (768 rows), 6× at 1366 × 768 (4608 rows, one shot), 6× at 3000 × 768 (4608 rows,
  two columns), 6× at 1366 × 3000 (18 000 rows, seven rows of tiles) and 15.5× at 1366 × 768
  (11 904 rows, 18 tiles). **Every row matched, with drift 0 and no backward step**, and the
  downscaled copies show the labels 0–700 (and 0–2900 for the tall page) in order, with no
  duplicate and no gap. The first run failed on the tall page because the checker clamped the
  expected row to 767 instead of the page height; after that fix all 20 checks passed. The tile
  plan did not need a change.
- **The editor handoff carries a Blob, not base64.** `pending-image.ts` stores the image as a Blob
  in IndexedDB, and `copy.ts` and `annotate.ts` use that Blob directly. The full-capture test now
  turns Annotate on, captures 800 × 600 at 2×, finds the editor tab and reads its footer:
  **1600 × 1200 px**, so the worker wrote the record and the editor opened it at full size. The
  Playwright copy and annotate suites seed the same Blob record and both pass, including the copy
  page's countdown and the editor's save and handoff paths.
- **Not run for this record:** the popup Behaviour case at a synthetic 8192 px cap, and opening
  67 MP and 191 MP images in the editor.

## 0.8.2 — keys for every list, preview sizes, two pick modes end to end

- **Unit suite: 232 tests, 1279 expectations, 17 files, all passing.**
- **A full end-to-end capture writes a real file.** `development/tests/e2e/full-capture.e2e.ts`
  (also `bun run e2e:capture`, and a step of `bun run e2e`) loads the real `dist/` into a real
  Chromium with `--load-extension`, finds the extension id in its own service worker, opens the
  actual popup page, sets the size and density there, presses CAPTURE and reads the PNG that lands
  on disk from its IHDR header. Measured in one run: 800 × 600 at 2× saved **1600 × 1200**, 400 × 300
  at 1× saved **400 × 300**, and Full page at 800 wide on the 12000 px fixture saved **800 × 12000**,
  so tiling and stitching ran for real. The two pick modes are driven too. Area drags 300 × 200 CSS
  pixels on the fixture page at 2× and the saved file is **600 × 400**. Element hovers and clicks the
  first paragraph, records that element's box, and the saved file is **1440 × 102** from a 720 × 51
  CSS box at 2×. The test cannot send the drag or the click itself, because its own CDP session on
  the tab makes `chrome.debugger.attach` fail with `DEBUGGER_BUSY` (seen in a first attempt). So it
  installs a `MutationObserver` in the page before the worker attaches; the observer waits for the
  picker overlay, then sends the pointer events a mouse would send — for Element it hovers, waits one
  frame for the picker to read the element under the pointer, then clicks. A pick closes the popup
  tab that starts it, so each pick opens its own popup tab, and the job, the download list and the
  logs are read from a separate reader tab. The same run checks that every capture started, that
  `chrome.downloads` reports five complete downloads, and that the worker wrote console entries and
  none is an error (59 to 73 entries across runs). The checks are 15 of 15. One limit remains: Chromium
  names the file from the blob when a test forces a download folder, so the on-disk name is a UUID
  and the sanitised name is only covered by the naming unit tests.
- **A compatibility test ties the files together.** `development/tests/unit/compatibility.test.ts`
  reads the markup and the source and fails when they drift: every element lookup (more than 160) in the seven page
  scripts (typed and bare `el()` calls, and direct `getElementById()` calls, on the popup, annotate,
  copy, guide and offscreen pages) exist in their own page, no page repeats an id, every local `src`/`href` a page
  loads is in the source tree (a page script must instead be a bundle entry point), every guide link
  lands on a section, every source page and page script is copied or bundled by `scripts/build.ts`,
  the manifest's popup and worker are the ones the build makes, and `package.json`, the manifest,
  `README.md`, `INSTALL.txt`, the guide, this file, `SECURITY.md`, `docs/assets/banner.svg` and
  `development/tests/integration/README.md` all name the same version. A version bump that misses one
  of them now fails the unit suite.
- **The script graph was checked too.** Every test entry file is run by a script, every fixture page
  is loaded by a test, and no script now repeats a step. One duplicate was real: `build:dev` listed
  the same eight Playwright suites that `verify` already runs, and it built twice (once through
  `check`, once at the end). It is now `bun run verify && bun run screenshots:pw`, and that shorter
  chain passed. `check` and `verify` still share the typecheck and unit steps on purpose: one is the
  quick gate, the other is the full one. One command used to sit outside every gate: `bun run
  snapshots` rendered three popup states into the temp folder. No gate ran it and no document used
  its images, so the script and the file are removed. The guide's images come from
  `bun run screenshots:pw`.
- **Dead code and duplicate audit.** A throwaway scanner (kept out of the repo, in the temp folder)
  listed every `export`, every top-level function and const with a single occurrence, every CSS class
  and id that no markup or script names, and every function body and five-line block that appears in
  two files. Nothing is unused: every export is used, either by another file or inside its own, and
  every local function and const is used. The three `level-*` classes are built by
  `level-${level}` at runtime, so the CSS scan counted them as used by code. Six real duplicates were folded: the editor's undo/redo pair
  (`stepHistory`), the resize batching in `popup.ts` and `annotate.ts` (`onResize` in
  `src/shared/dom.ts`), the folder server, the pass/fail list, the browser-and-page start and the
  IndexedDB seed (`serveFolder`, `createChecks`, `openBrowserPage` in `e2e/devtools.ts`, and
  `seedPendingImage` in `playwright/helpers.ts`). After the change the scanners report no dead name
  and no repeated function body. All suites that touch this code ran again: annotate, copy, popup,
  guide, popup behaviour, dropdowns and the full capture. `screenshots.ts` was not re-run, because it
  rewrites the documentation images; it now calls the same `seedPendingImage` the annotate suite ran.
  The remaining identical lines are import headers and the per-file `main()` boilerplate, which
  separate test entry points need.
- **Temporary browser profiles stay in the temp folder.** The raw-CDP dropdown and popup suites wrote
  their Chromium profile into the project root (`.e2e-dropdown-profile`, `.e2e-popup-profile`, about
  5.5 MB of cache) and never removed it, even though `.gitignore` hid it. Both now use
  `tempProfile()`/`clearProfile()` in `development/tests/e2e/devtools.ts`, and the two stale folders
  are deleted. The protocol suite also used one fixed temp folder and never removed it, so old
  captures and a whole profile stayed there across runs; it now uses its own folder per run and
  removes it. Windows keeps a handle on a few files for a moment after the browser exits, so
  `clearProfile()` retries the delete for 3 s; after that a run leaves the temp folder empty.
- **`e2e:pw:copy` (new, in `verify`).** A real tab, the real built page: the countdown is shown and
  runs down (`8→7→6 s`), a click in the page keeps the tab open for 10 s past the deadline, and an
  untouched tab closes at `8.0 s`. The clipboard write is stubbed, because a headless tab has no
  focus and the real write correctly leaves the page open with no countdown.
- **The annotate suite gained a stroke check.** Two pen strokes merge into one layer (unchanged),
  and the white band between them must contain zero ink: before the fix, a line joined the end of
  the first stroke to the start of the second.
- **Preview resolution is covered twice.** `development/tests/unit/preview-scale.test.ts` pins the
  divisors (Full 1, 1/2 → 2, 1/3 → 3, 1/4 → 4, custom 75% → 1.33, 20% → 5), the clamping of a
  custom percentage and the fallback to Full for anything unrecognised in storage. The annotate
  Playwright suite then does it in the real editor: 1/4 gives a 100 px canvas for a 400 px capture
  and the footer reads "Preview 25%", a pen stroke still draws, **Save writes 400 × 300** (the full
  capture, read from the blob the page creates), a custom 50% gives a 200 px canvas, and Full returns
  to 400.
- **The colour picker works with keys alone.** In the annotate suite, Enter on the shadow colour well
  opens the picker with focus in the colour field. That field speaks a polite live region that names
  its saturation, brightness and hex value; the text follows Arrow Right and Up and clears when focus
  leaves. Tab reaches the hue strip (ArrowRight changes `aria-valuenow`), the hex field, the
  eyedropper and the swatch grid. The grid is one Tab stop and the arrows move inside it (Home 0,
  Right 1, Down 9, End 23, then Left 22, and Enter picks the swatch). The recents row follows the
  same rule, and Tab then leaves the grid. Enter on a swatch previews it and leaves the picker open;
  Escape closes without keeping the preview and returns focus to the well; and Tab from Done wraps to
  Close, so focus cannot leave the dialog. The test also checks that the dialog is named by its title.
- **Every dropdown answers the keyboard.** In the popup suite (Playwright, no `CHROME_PATH` needed),
  all seven lists are driven with keys only — preset, ratio, density, format, padding, delay and name
  style. ArrowDown on a focused trigger opens the list, with the highlight on the chosen row; Home
  and End land on the first and last row that can be chosen (density has disabled rows); Enter
  selects exactly the highlighted option, and the hidden `<select>`, the button label and focus all
  follow; Escape closes without changing the value. The block also checks that an open list has an
  accessible name. The real-browser `development/tests/e2e/dropdown.e2e.ts` covers the mouse side
  (open, wheel scroll inside the list, Escape) on all pages, and its last case does the keyboard in
  real Chrome: ArrowDown on the focused density trigger opens the list, ArrowDown moves the
  highlight, End lands on a row, Enter chooses that row (the select, the label and the focus follow)
  and Escape closes without a change.
- **The three editor menus answer the keyboard.** In the annotate suite, Blend opens on ArrowDown
  from its button, names an active option through `aria-activedescendant`, reaches the last mode
  with End, closes on Escape without applying, and applies exactly the highlighted row on Enter
  (then resets to Normal). Font opens on ArrowDown, lands focus in its search field, names a row
  after one more ArrowDown, and applies that family on Enter. Preview is checked the same way, plus
  its own closed-trigger stepping and the caret moving into the custom percentage field. A unit rule
  pins the one shared helper (`menu.panel.classList.add("is-open")` and the menu registry) so the
  three reveal animations cannot drift apart.
- **Blur, pixelate and eraser are checked at 1/4, on their own capture.** A striped 400 × 300 capture
  with a red block inside each effect rect is drawn at a quarter preview: each mark must change only
  its own rect (the box of changed preview pixels stays inside the mark, ± 3 px), the eraser must
  leave the scene byte-identical (it restores what is below it), and Save must write **400 × 300**
  with the red block carried into the file by the blur and the pixelate, blocks inside the pixelate
  and sharp stripes just beside it. This check found a real bug: the effects sampled the canvas with
  the *preview* divisor even while rendering the full-size export, so a saved blur or pixelate read a
  quarter-positioned area (red warmth 11 instead of the red block). `paintRegion` now publishes the
  scale it paints at as `paintScale`, the sampling sites use it, and a cached blur records the scale
  it was filtered at, so a full-size export never reuses a preview's pixels.
- **Source audit.** A throwaway script listed every export with no use outside its file and every
  local function nobody calls: no dead local functions, no `TODO`/`FIXME` markers, and the only
  runtime dead code was `PREVIEW_LABELS` (removed). The rest of that list is types and constants
  used inside their own file. Three real duplicates were folded: the blob-download sequence (copy
  page and editor → `saveBlob()`), the motion rule (→ `applyMotionPreference()`) and the copy page's
  `Image` fallback in `toPng()` (removed). The copy Playwright suite now also clicks **Save** and
  waits for "Saved to Downloads", so the shared download path is covered on that page. After the
  review it also drives the three Save endings and the copy failure: complete ("Saved to
  Downloads"), interrupted ("Could not save" + "The download was interrupted. Try again, or use Copy
  instead."), refused to start ("Could not save" + "Check your download settings and try again."),
  and a blocked clipboard ("Couldn't copy — use Save instead", hint "This tab stays open.", no
  countdown, and Save still works afterwards). The "still writing at 30 s" state is not covered: it
  needs a 30 s wait.
- **Strings and stylesheets swept too.** A second script checked all 219 i18n leaves against every
  use, honouring the `const r = en.reasons` alias and the `en.errors[code]` lookup: none is unused.
  It also checked every CSS class and id against the markup and scripts: the only hits were hex
  colours (`#f00`, `#e7dfcb`) and the three `level-*` classes that `console-panel.ts` builds as
  `level-${entry.level}`. Five custom properties were never read and are removed, plus one unused
  HTML id. Repeated selectors were checked one by one: each is a base rule plus a media-query
  override, or a split rule for the same selector, so none is dead.
- **Preview resolution was timed, not assumed.** In the real editor a full repaint (undo/redo, which
  calls `render()` → `paintRegion(null)`) took a median of **56.0 ms at Full, 13.8 ms at 1/2 and
  5.0 ms at 1/4** on a 3840 × 2160 capture, and **179.7 / 47.1 / 13.8 ms** on a 7680 × 4320 capture
  (7 runs each, headless Chromium with a software canvas, so the numbers are pessimistic). Each
  repaint was followed by a `getImageData` read to force the queued canvas work to finish; a bare
  read measured 0.0 ms, so the figures are the paint, not the read-back. Edit speed was timed the
  same way on the 4K capture, dragging a mark that covers about a third of the frame: one drag frame
  took a median of **55 ms at Full, 15 ms at 1/2 and 5 ms at 1/4** (8 frames each, three runs that
  agreed within 1 ms), against **64 ms / 15 ms / 5.5 ms** for a full repaint in the same runs. A drag
  repaints the old and new box of the mark, so a big mark costs about as much as a full repaint.
- **A Visible capture at 8K is still one screen.** The real-browser suite (`bun run e2e`, needs
  `CHROME_PATH`) now runs the production controller on the 12000 px `long-page.html`: Visible at
  7680 × 4320 returns exactly 7680 × 4320, and at 1920 × 1080 exactly 1920 × 1080 — never the page
  height that Full page returns. Measured on this machine with Chromium 1255: 19 cases, 0 failures,
  the 8K case in 811 ms. An 8K viewport is taller than most pages, so a Visible capture of a short
  page shows the whole page and looks like Full page; it is not one.
- **Capture density was measured, not assumed.** A 300×200 CSS clip captured at density 1, 2 and 3
  returns 300×200, 600×400 and 900×600, and the mean edge gradient falls by exactly the density
  factor — that is, each output pixel carries the same detail, so the 3× path is a true 3× raster
  rather than an upscale. A fractional clip (x 100.37, width 300.44) at density 3 returns 901×601
  with the same gradient as an aligned clip, so sub-pixel edges do not blur the image.

## 0.8.2 — settings groups, an editable start, shortcut confirmation and a folded console (earlier record)

- **Unit suite: 218 tests, 981 expectations, 15 files, all passing when the settings work landed.** The
  suite is now 232 tests, 1279 expectations and 17 files, as the 0.8.2 record above states. New cases
  cover the folded console line (a repeat within 3 s becomes `count: 2`, a later or different line is
  its own row), `captureOptionsFromPrefs` never pre-confirming from storage and only applying a
  sub-option while its parent is on, the auto-close countdown (it closes the tab only after showing
  the seconds left, a click or a key cancels it for good and a restart cannot revive it, the
  keep-open box is read again at zero, and — because the countdown is wall-clock time — a tab left in
  the background still closes at its deadline while a frozen tab catches up when it is looked at),
  and source rules that keep the Settings groups, the folding CSS, the editable start field, the
  Console layout on the Console page (`#page-4 .log`, it was wrongly `#page-3`) and the shortcut
  confirmation in place, plus
  the five manifest commands with exactly four suggested keys and the area pick's Windows key.
- **The Keys group was measured, not assumed.** `chrome.commands.getAll()` in the loaded build now
  reports `capture-visible = Alt+Shift+V`, `capture-fullpage = Alt+Shift+F`,
  `capture-region = Alt+Shift+D` (Windows), `capture-element = Alt+Shift+E` and an empty
  `capture-last`. A throwaway probe extension in the temp folder showed which `Alt+Shift+<letter>`
  combinations Windows claims: A, C, N, R, U, W, X and Z are dropped, D, E, F, G, H, J, K, L, M, S
  and V assign. The popup suite now asserts five rows and their labels.
- **The offscreen helper was measured, not assumed.** In the loaded worker one `createDocument` +
  `closeDocument` cycle took 11 ms + 0 ms, and `chrome.runtime.getContexts` reported the document
  only between them (0 before, 1 after create, 0 after close): the helper lives for exactly one save
  and leaves nothing behind. Reusing it would keep a renderer, its blob state and the job map alive
  between saves, so the transient helper stays and the background helper tab is the leak that was
  fixed.
- **Screenshots regenerated and inspected.** `settings-keys.png` shows all five commands with
  their keys and the Change shortcuts button; `settings-files.png` had been cut mid-field and now
  shows the folder and the name preview. Both crops use the content group in a taller body, so the
  panel's scroll area cannot clip the last field or leave empty space.
- **Helper tabs no longer close before their switch can be reached.** The copy page and the
  annotation editor shared one 2–2.5 s timer that started before the page could paint; both now use
  `src/shared/auto-close.ts`: 8 s of wall-clock time, cancelled by any interaction, and the box is
  checked once more at zero. A hidden tab's timers are throttled and a frozen tab's fire not at all,
  so counting ticks left a tab in the background open for good; a deadline closes it on time, and the
  visibility listener closes a frozen one the moment it is looked at. The copy page shows the count
  in its hint, the editor next to **Keep editor open**. The annotate Playwright suite still passes
  with the box ticked (the count never starts, so its `Saved to Downloads` status is unchanged).
- **A shortcut no longer opens the Save As dialog.** With no popup open there is nothing to answer
  it, so the modal window held the capture, its debugger session and its offscreen helper and each
  press left another window behind. `runCommand` now passes `saveAs: false`; the popup still asks
  as **Ask where to save** decides.
- **Playwright popup suite passed** (23 custom buttons). It opens the Capture, Files and Keys
  groups, asserts that Copy only is folded to 0 px while its parent is off and unfolds when
  Copy to clipboard is on, and that `#name-prefix` is enabled: typing `my shot` flips the style to
  My own start and the preview shows `my_shot`.
- **New Playwright fixture suite passed** (`bun run e2e:pw:fixtures`). The seven local fixture
  pages — short, 12000 px tall, lazy, fixed/sticky, sticky-after-the-first-screen, hover/click menu
  and viewport units — are now loaded and asserted instead of sitting unused; the two new pages
  were added for the hover menus and the After-the-first-screen switch.
- **Raw-CDP suites passed with `CHROME_PATH` set** (message flow, popup behaviour, dropdown).
  The dropdown suite caught a real regression in the first build of this change: the open Settings
  panel forced `visibility: visible` and so painted and caught clicks above page 1, where no
  dropdown could then open. The panel now inherits its page's visibility, and the suite passes.
- **Screenshots regenerated** from the built extension: `popup-settings.png`, `settings-groups.png`,
  `settings-list.png`, `settings-files.png`, `settings-keys.png` and `annotate-toggle.png` replace
  `popup-settings-bottom.png` and the old settings crops in the guide and `docs/README.md`.
- **Not run: a real Alt+Shift+F large capture, and a shortcut's silent save.** A keystroke cannot
  be sent to the browser's command system from these tests, so "the shortcut counts as the
  confirmation" and "a shortcut never opens the Save As dialog" are covered by the worker rule and
  the unit tests, not by pressing the key on a very tall page. Likewise no tab was watched closing
  at the end of the countdown: the countdown itself is unit-tested and the editor's Playwright
  suite runs with the box ticked, so it never reaches zero. The 3 s console fold is unit-tested,
  not watched through a stuck live capture.

## 0.8.1 — shortcuts, copy only, naming and picker precision

- **Unit suite: 207 tests, 924 expectations, 14 files, all passing.** New cases covered the
  first-screen slice then normal tiles, the
  four naming styles and the folder in `buildFilename`, `sanitizeFolderName`, the stricter
  preference sanitiser and the nested sub-option gating in `validateCaptureOptions`, and the
  manifest's four commands with no `contextMenus` permission.
- **Playwright popup suite passed.** It checks the four shortcut rows and their change button,
  that Copy only and Choose the format stay disabled until Copy to clipboard is on, that the
  name preview follows the selected style and folder, and that a pasted `1920x1080@2` fills both
  fields and the density, after which ArrowUp and Shift+ArrowUp step the width by 1 and 10 px.
- **Every other Playwright suite passed** — guide, picker, hover, annotate, run and the
  raw-CDP captures — and the screenshots were regenerated from the built extension, because the
  Settings page gained the new groups.
- **Not run: the real keys, or a sticky element hidden by hand.** A keystroke cannot be sent
  to the browser's command system from these tests, so the manifest registration and the worker
  listener are covered by the unit rules, not by pressing Alt+Shift+S in a real session. The
  The after-the-first-screen split was not checked by eye on a real scrolling site at that time; it
  now runs in the full-capture e2e (see the recorded runs).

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
- **Handoff has no quota ceiling.** `pending-image.ts` writes one single-use IndexedDB record per
  slot, as a Blob, instead of 900,000-character `storage.session` chunks (12 chunks exceeded the
  10 MB quota).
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
- The fixture docs use the current "Scroll for lazy images" label, and the raw-CDP double matches
  the `CdpTransport` signature.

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
  `popup-settings-bottom.png` and `settings-list.png` (0.8.2 replaced the bottom crop with
  `settings-groups.png`, `settings-files.png` and `settings-keys.png`).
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
- **Impossible full-page sizes** (e.g. 6K at 2× ≈ 148 MP at the 6000 px estimate) could be selected and were only refused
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
- **Raw-CDP browser tests (`bun run e2e`):** passed on 4 December 2026 with `CHROME_PATH` pointing at the locally installed Playwright Chromium. The protocol run passed 17/17 cases at exact sizes (including 7680 × 4320, a 12000 px full page, sticky elements, the lazy-image warm-up and the aspect-ratio re-layout) and refused the over-limit and `chrome://` cases with the right codes; popup-behaviour passed 15/15 checks and dropdown 9/9. `bun run verify` does not run these scripts.
- **Screenshot generation:** passed. Twenty-six images are produced from the real extension: control crops at 3× device resolution with padding, and full popup/guide views at CSS resolution. The guide embeds twenty-three of them, and `docs/README.md` links all twenty-six. Two of the shots show Full page mode on purpose: the Output page with its density menu (`fullpage-menu.png`) and the Size page with the measured-height hint (`fullpage-hint.png`), because no other shot uses that mode. A third, `guide-height-rule.png`, scrolls the built guide to the density note that carries the remembered-height and reload rule, so that text is visible in a screenshot too. The generator syncs `dist/screenshots` before capturing the guide so its embedded images are never from the previous build.
- **Source security audit:** one confirmed medium finding (MV3 worker unload) was fixed; all other reviewed surfaces were explicitly rejected as non-findings. See `SECURITY.md`.
- **Manifest validation:** the project's own `scripts/validate.ts` passes; it enforces the Chromium MV3 manifest shape, permissions, declared-CSP safety and asset references.

These bullets describe the runs of each release as they were made; some are dated. The current
results, and every later run, are in **Recorded runs on this machine** at the end of this file.

## Test machine

Every number in this file, unless it says otherwise, was measured on one desktop:

| Part | Value |
| --- | --- |
| CPU | Intel Core i5-12400F (6 cores, 12 threads) |
| GPU | AMD Radeon RX 6600, 8 GB VRAM |
| RAM | 32 GB DDR4 |
| Browser | Chromium 159.0.8154.6 (Playwright build 1255) |
| OS | Windows 10 Pro |

The browser reports 32 GB, so `capsForDevice()` gives the full 268 435 456 px canvas budget. A
machine with less RAM gets a smaller budget: `min(268 M, max(25 M, deviceMemory × 12.5 M))`.

## Where the limits really are

The picture is limited by two things: this computer (RAM budget and time) and the browser's own
canvas (32 767 px per side, 268 435 456 px in total). The graphics card only sizes the tiles, so a
small GPU lowers the tile count per shot, never the result size.

Earlier versions treated **100 MP and 16 384 px per side as fixed browser limits**. That was wrong:
they were cautious assumptions. 0.10.0 replaced them with the computed budget and the tiled grid,
and every size in this file was measured after that change. We are sorry for the wrong claim.

## Density coverage

Every density the menu offers is checked, in every mode, not only a hand-picked few:

- **Unit sweep** (`development/tests/unit/dimensions.test.ts`): 4 budgets × 4 modes × 10 sizes ×
  5 page heights (none, 0, 6000, 12 000, 40 000) — 800 cases. Each one checks that the list is
  ascending with no repeat, that the whole ladder is present, that the enabled rows are an unbroken
  prefix, that every enabled density passes `assessOutput()` and every greyed one is refused by it,
  that `highestDpr()` is the last enabled row, and that `validateRequest()` accepts the top row.
- **Remembered height** (`development/tests/unit/page-height.test.ts`, 6 tests): a measured height
  is kept for its own tab, width and page only, and a request at another width (the 390 px case) or
  another page URL gets null while the record itself stays usable, so switching back matches again.
  Only one record is kept: a capture on another tab or at another width replaces it. A hash is not
  stored, so `page#a` and `page#b` share the record. Heights are rounded up, capped at 32 767 px, a
  height with no page URL is not kept, and bad input and a stored value that is not a record are
  refused.
- **A page load drops the height in the real popup** (`bun run e2e:pw:popup`): a second tab is made
  active on a local http page and given a fresh 1200 px record (12 000 px tall). The Full-page menu
  at 1200 × 900 shows that page (top 2.5× at 32 GB). A hash change in that tab must keep it: the test
  records the tab events and checks the `#section` event arrived **with `status: "loading"`**, so the
  status alone cannot be the test, yet the menu stays at 2.5× and the record is still stored. The page
  then grows by 20 000 px **without navigating**: no tab event fires, so the menu still shows 2.5× and
  the record is still stored. This is the current behaviour, not a guard: there is no age limit, so a
  page that grows in place keeps its old height until the next capture replaces the record. A
  **reload of the same URL** is tested next: the server answers the second load with a page 20 000 px
  taller, and the menu goes back to the estimate (top 5×) with the record deleted, because a reload
  can fetch a different page and the old height would be wrong. The URL does not change, so the popup
  treats a loading update with no new document URL, or the same URL again, as a reload. The tab
  then loads another document in the same tab; the popup drops the height, so the menu is back on the
  estimate (top 5×), the enabled rows equal the estimate menu, and the stored record is gone. The
  popup is then closed, the tab moves to another page, and a fresh popup opens on it: the menu shows
  the estimate again (top 5×), because the record's URL does not match the page at open.
- **Real menu** (`popup-behaviour.e2e.ts`, now 29 checks): in all four modes at 800 × 600,
  1366 × 768, 1920 × 1080 and 3840 × 2160, the real `<select>` is ascending, has no gap, shows an
  enabled value, names its top density in the hint, Full page never offers more than Visible, and
  Area and Element equal Visible.
- **Every step captures** (`DENSITY_CASES=steps bun run e2e:density`): at 800 × 600 the extension
  saves each density the menu allows up to 6× (1, 1.5, 2, 3, 4, 5, 6) at exactly 800 × 600 × the
  density. `stepsfull` does the same for Full page on the 12 000 px fixture at 1×, 1.5× and 2×,
  including the saved height.
- **A small 4 GB budget agrees with itself.** `navigator.deviceMemory` 4 gives the 50 MP floor, and
  the menu, the warning and the gate are checked against each other at that budget:
  - Unit (`dimensions.test.ts`, 969 assertions): across 4 modes × 10 sizes, a row is enabled exactly
    when the capture gate would not refuse it, the warning is on exactly when the gate says
    "confirm", the top row passes `validateRequest()` and one row above it fails.
  - Real popup (`e2e:pw:popup`): with `deviceMemory` 4 the Full-page menu at 1200 × 900 is
    1, 1.5, 2, 2.5× (hint "Highest here: 2.5× · this machine allows about 50 MP"), 1× shows no
    warning and 2.5× (45 MP) shows "about 5 s … up to 10 s"; a 390 × 844 viewport reaches 12×
    (47.4 MP) and warns there with the same 5 s and 10 s.
  - Real capture (`DENSITY_CASES=fourgb bun run e2e:density`): the 12× top of that 4 GB phone menu
    saves **4680 × 10128** in 0.9 s, so the top row is a real picture, not a menu-only promise.
  - Limit: Chromium derives `navigator.deviceMemory` from the machine, and no switch lowers it for
    the service worker, so the worker's own 4 GB refusal is exercised through the same
    `assessOutput()` in the unit check; the real browser keeps its 32 GB report.
- **The menu follows the page** (`DENSITY_CASES=menu,remembered`): before a Full-page capture the
  menu matches the 6000 px estimate; after one capture on that tab it matches the measured 12 000 px
  (at 1200 wide that is 2.5× instead of 5×), because the worker kept the height it measured. A
  390 px wide full page is then chosen and the menu is back on the estimate (up to 5×, where the
  1200 px height would have stopped at 2.5×), so it can never offer a density that the capture then
  refuses for the wrong height. A page load in the watched tab drops the height at once, which the
  popup test above checks.

## Recorded runs on this machine

This table is the one place for run results. Every row was measured on the machine above, with the
commands as written; "checks" are the PASS lines of that script. Earlier blocks in this file record
what passed on the day of that release.

| Date | Command | Result |
| --- | --- | --- |
| 2026-12-13 | `bun run check` | typecheck 0, 271 unit tests / 23 925 expectations, build 0 |
| 2026-12-13 | `bun run e2e` (all five scripts) | protocol 20/20, popup 29/29, dropdown 15/15, capture 22/22 (with the first-screen split), density 75/75 |
| 2026-12-13 | `bun run e2e` (protocol) | 20 of 20 cases |
| 2026-12-13 | `popup-behaviour.e2e.ts` | 29 of 29 checks |
| 2026-12-13 | `bun run e2e` (dropdown) | 15 of 15 checks |
| 2026-12-13 | `bun run e2e:capture` | 22 of 22 checks: seven real captures, including the first-screen split with the sticky nav hidden after the first screen |
| 2026-12-13 | `bun run e2e` (density, all cases) | 75 of 75 checks |
| 2026-12-13 | `DENSITY_CASES=menu,steps,stepsfull,remembered bun run e2e:density` | 48 of 48 checks, after the page-load drop |
| 2026-12-13 | `DENSITY_CASES=fourgb bun run e2e:density` | 5 of 5 checks, 4680 × 10128 at 12× in 0.9 s |
| 2026-12-13 | `DENSITY_CASES=remembered,menu bun run e2e:density` | 8 of 8 checks |
| 2026-12-13 | `bun run e2e:pw:popup` | hash change and in-place growth keep the height (2.5×), a reload and a document load drop it (→ 5×), a reopen on another page uses the estimate (5×); 4 GB menu/warning agree; warning wraps in 3 lines, CAPTURE at 544 of 600 px |
| 2026-12-13 | `bun run e2e:pw:fixtures` | 7 of 7 pages |
| 2026-12-13 | `bun run measure:capture` | 0.58 s at 1.9 MP, 0.70 s at 17.3 MP, 1.57 s at 69.1 MP, 2.15 s at 108 MP, 2.90 s at 155.5 MP |
| 2026-12-13 | `PAGE=photo-page.html bun run measure:capture` | 11.3 s at 108 MP, 15.0 s at 155.5 MP |
| 2026-12-13 | `NOISE=1 BIG=1 bun run measure:capture` | 41.3 s at 267.4 MP, under the 54 s bound |

## Test-harness cleanup

The raw-CDP tests and the Playwright tests each start real browsers. Both used to stop only the
process they spawned, so Chromium's renderer and GPU children survived, kept the profile folder
locked, and filled the temp folder with `spectra-*` and `playwright_chromiumdev_profile-*` folders
after every failed or interrupted run. `development/tests/browser-cleanup.ts` now owns every browser
and profile:

- `launchBrowser()` stops the whole process tree (`taskkill /T /F` on Windows) and forgets the profile.
- The Playwright harness uses its own profile folder, so a browser that outlives its context can be
  found by the folder name in its command line and stopped.
- An `exit`, `SIGINT` and `SIGTERM` guard stops every registered browser and deletes every registered
  folder, so a failed check or Ctrl+C leaves nothing behind.
- The download folders of `density`, `density-bands`, `full-capture` and `measure-capture` are
  registered too.

Checked on 2026-12-13. Fifty-three leaked folders (`spectra-*` and
`playwright_chromiumdev_profile-*`) were removed from the temp folder. Then
`popup-behaviour.e2e.ts` (29/29), `e2e:pw:popup` and `e2e:pw:guide` each ran, and afterwards there
were **0 `chrome.exe` processes and 0 leftover folders**. A throwaway script that starts a browser
and then throws ended with exit 1 and also left **0 processes and 0 folders**, so the exit guard is
what keeps a failed run clean.

## Known tooling constraint

Playwright drives Chromium over CDP, so `chrome.debugger` cannot also attach to a page in the same browser. A real debugger-based screenshot cannot be exercised in that context; the message-flow test verifies the extension wiring instead. The screenshot pipeline itself is covered by `development/tests/e2e/protocol.e2e.ts`, which launches a separate browser with a raw CDP socket and exercises `runCapture()` directly.

## Not run in this work

- The raw-CDP scripts skip with exit 0 unless `CHROME_PATH` is set, so a run without it proves nothing about them; check the printed `SKIPPED` line before claiming coverage.
- An automated accessibility audit (axe/Lighthouse) and any full-palette contrast sweep. The figures in `DESIGN.md` were measured by hand on the built extension: the WCAG ratio of five text pairs, and the box size of every visible target in the popup's four pages at 380 × 600 and the guide at 1440 × 900.
- Nothing is pending at the stated limits: the 16 384 px side and the 268 MP canvas were measured
  end to end on the test machine below (`TESTING.md`, `density.e2e.ts`, `e2e:cap`). What is still
  untested is other hardware: no run on a low-RAM laptop, on an older GPU, or on macOS and Linux.
- Screen readers and Windows/macOS text rendering. The Playwright checks are programmatic, not a manual VoiceOver or NVDA pass.

## Font verification

The bundled WOFF2 was decompressed and its name record read directly: `Inter-RegularVersion 4.001`. The Playwright popup test then confirmed the browser actually loads and uses it. The CSS declares a system sans-serif fallback.
