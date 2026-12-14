# Compatibility

Spectra Capture is a Chromium Manifest V3 extension. Facts checked in November 2026; sources are in [RESEARCH.md](RESEARCH.md). Browser-version and policy statements below come from Chrome's documentation, not from local measurement.

## Supported browsers

| Browser | Status |
| --- | --- |
| Chrome 116+ | Designed for it; not measured here. |
| Edge, Brave, Vivaldi, Opera, Helium | Chromium-based; expected to work, not measured here. |

The MV3 build needs `chrome.debugger` (Chromium 96+) and `chrome.offscreen` (Chromium 109+); the manifest baseline is 116. Flat debugger sessions need 125+. The Area/Element pickers always use a fixed-expression injected overlay — Chrome's native `Overlay.setInspectMode` highlight leaks into captures — so no inspector mode, content script or extra permission is needed. Clipboard copy needs Chrome 116+ with `clipboardWrite`.

Enterprise policies can block debugging or screenshots. Chrome 155–158 shipped stricter attach-time debugger checks, but Google **rolled them back on 3–4 November 2026**: they are off by default in 158/159 and remain a server-side config for 155–157. That account is external reporting, dated November 2026; it was not reproduced here. The extension classifies either state into stable error codes and reports them in the Console rather than showing raw browser text.

## Supported pages

On a fresh install the popup defaults to the Monitor preset at the screen's own resolution; saved preferences always win afterwards. `isCapturableUrl()` accepts `http:` and `https:` URLs only. That includes local development servers (`localhost`, `127.0.0.1`, other loopback addresses), LAN addresses and local network services. It does not depend on a public DNS name or a TLS certificate.

Refused: `chrome://`, `edge://`, `about:`, the New Tab page, extension pages, extension-store pages and `file://` URLs. Local files report `LOCAL_FILE` with instructions to serve the folder on localhost; extension pages report `EXTENSION_PAGE`; other restricted schemes and known Chromium/Edge store hosts report `RESTRICTED_URL`. Nothing is attached or changed. The popup resolves the target tab freshly on every capture and passes it to the worker explicitly, so a local file never causes a different tab to be captured by mistake. The `tabs` permission keeps each tab's URL readable even when one of the extension's own pages is active. Adding real `file://` access would require a host permission and the user's "Allow access to file URLs" toggle; both are deliberately avoided, because they would give the debugger broad local-file read access for little benefit.

## Browser zoom and lazy content

Browser zoom is **not** part of the image. `Emulation.setDeviceMetricsOverride` sets an exact CSS viewport and DPR; it does not reproduce Chrome's page zoom. When the target tab's zoom is not 100%, the popup shows a warning, the worker calls `chrome.tabs.setZoom(tabId, 1)` before the capture and restores the original factor in the cleanup stack — on success, failure, timeout, cancel and navigation alike. The saved image always uses the chosen width, height and density. A **Reset zoom** button in the popup changes the tab permanently if the user clicks it. No permission change was needed (`tabs` was already declared).

Some sites load below-the-fold images and reveal sections only when they enter the viewport. CDP's `captureBeyondViewport` renders a larger area but does not move the real viewport, so those triggers do not fire. The optional **Load lazy images by scrolling** setting (page 2, Options) applies to **Full page mode only** — the only mode whose output includes below-the-fold content. It scrolls the real scroller in overlapping 300 ms steps, waits up to 2.5 s for in-flight images to decode, then restores the original scroll position before capture. It is ignored in Visible, Area and Element modes, is off by default, and is bounded to 80 steps. Content in nested scroll panels or infinite feeds may still need manual scrolling.

## Capture modes

| Mode | How it works | Notes |
| --- | --- | --- |
| Visible | `Page.captureScreenshot` of the emulated viewport | Fastest; exact size. |
| Full page | Explicit document-relative clip; tiled and stitched for very tall pages | Sticky elements can be hidden from Settings, or only after the first screen. |
| Area | An injected drag overlay, then a fresh capture session | Press Escape to cancel. No extra permission. Live W × H tag, arrow-key nudges (1 px, Shift 10), Enter to capture. Styled highlight with optional motion. |
| Element | A fixed-expression `elementFromPoint` overlay, then a fresh capture session | Semantic tags (links, buttons, images, media, tables, articles, sections, figures, list items, forms) win; "cards" are a size/style heuristic. The highlight morphs smoothly between targets. Optional 0–32 px padding and a live W × H tag. |
| Both | The popup closes while picking; the debugger re-attaches before the final capture | Keeps the popup out of the way and guarantees no highlight overlay is baked into the image. |

Selection temporarily extends the debugger session, so the debugging banner stays visible a little longer.

The visible and full page sizes are measured end to end, not only in the controller: the real built
extension in a real Chromium saved 800 × 600 at 2× as **1600 × 1200**, 400 × 300 at 1× as
**400 × 300**, Full page at 800 wide on the 12000 px fixture as **800 × 12000**, a dragged area of
300 × 200 at 2× as **600 × 400**, and a clicked element of 720 × 51 at 2× as **1440 × 102**. See
`development/tests/e2e/full-capture.e2e.ts` and `TESTING.md`.

## Pixel density and size limits

Density is a half-step from 1× to the computed maximum. The menu shows a fixed ladder up to 16× plus a
computed **Max** row for the current size and mode, and greys out anything that would not fit. A
small viewport goes past 16×: 390 × 844 reaches 28.5×. Area and Element have no size until the pick,
so their list uses the viewport as the upper bound; that one size goes past 16× in all four modes.
When the chosen density no longer fits, the menu shows the highest one that does and the hint says
why; a refused capture names the limit and the density that fits. When not one density fits, every
row is greyed out and the hint says the size is too large at every density. Full page has no height
to type: the menu, the time warning and the request check use the height the worker measured on the
last Full-page capture of that tab at the same width and page (`src/shared/page-height.ts` stores the
tab, the width, the height and the document URL without its `#`), and fall back to 6000 px before the
first one, when the width changed, when the tab loads a new document while the popup is open, or when
the popup opens on a different page in that tab. While the popup is open it drops the height on that
load at once, told apart from a hash change by the URL before the `#`; a load that happens while the
popup is closed is not seen, and the stored URL does the same check when the popup opens, so a page
that arrived in between cannot inherit the old page's height. While the popup is open, a reload of
the same URL drops the height too, because a reload can fetch a different page; a reload that happens
while the popup is closed leaves the URL unchanged, so the record still applies at open. The next
capture measures the real height either way. Nothing watches the tab while the popup is closed. The worker still measures the real document height at capture time: a taller page is
captured at that height, and one that cannot fit any density is refused with the density that fits. There is no fixed 100 MP or 16 384 px limit. Earlier versions said there was, in this
file and in the UI; that was wrong, and it is corrected here and in the guide. The only limits are
the machine and the browser canvas in the table below. The picture is not limited by
the GPU: a rectangle is captured as a grid of tiles, each tile is a document clip that fits the
screenshot caps, and the tiles are stitched on an `OffscreenCanvas` in the worker. The GPU's
`MAX_TEXTURE_SIZE` (probed once per capture, 16384 when it cannot be read) only sizes the tiles.
If a screenshot or a tile comes back empty or smaller than asked, the cap is halved (floor 2048) and
the picture is taken again in tiles, so a card that reports a cap it cannot hold still saves a
correct image instead of failing the capture.

| Limit | Value | Why |
| --- | --- | --- |
| CSS size | 16 384 px per side | The size fields accept up to 16K at 1× |
| One screenshot | GPU `MAX_TEXTURE_SIZE` per side, 64 MP | A screenshot is a compositor texture |
| One tile | 24 MP, and the side cap | Keeps decode and draw memory small |
| Stitched picture | 32 767 px per side, 268 435 456 px | Blink's canvas limits; past them the canvas draws nothing |
| Pixel budget | `min(268 M, max(25 M, deviceMemory × 12.5 M))` | Follows the machine's RAM |
| Confirmation | `max(40 M, 40% of the budget)` | A large job is never started by one press |

Measured end to end with the real extension on the project's test machine: Intel Core i5-12400F
(6 cores, 12 threads), 32 GB DDR4, AMD Radeon RX 6600 with 8 GB VRAM, Windows 10 Pro, Chromium
159.0.8154.6 (Playwright build 1255). Chromium reports 32 GB, so the budget is the 268 MP canvas
cap; the graphics card only sizes the tiles. Software rasterisation (`--disable-gpu`) is the slower
case and still finished every capture. The commands and results of every run are in
`TESTING.md` → Recorded runs on this machine, so this file keeps only the numbers that describe
the machine:

| Size | Density | Output | Tiles | Time (software / GPU) | PNG |
| --- | --- | --- | --- | --- | --- |
| 1366 × 768 | 6× | 8196 × 4608 | 1 | 1.2 s / 2.5 s | 0.3 MB |
| 1366 × 768 | 10× | 13 660 × 7680 | 5 | 2.2 s | 2.3 MB |
| 1366 × 768 | 15.5× (Max) | 21 173 × 11 904 | 18 | 5.0 s / 22.1 s | 5.2 MB |
| 3000 × 200 | 6× | 18 000 × 1200 | 2 columns | 3.4 s | 0.6 MB |
| 1440 × 12 000 | 2× | 2880 × 24 000 | 3 | 5.3 s | 1.8 MB |
| 390 × 844 | 28.5× (Max) | 11 115 × 24 054 | 12 | 5.0 s | 6.3 MB |
| 16 384 × 200 | 1× | 16 384 × 200 | 1 | 0.7 s | 0.0 MB |

The times and PNG sizes were measured before every PNG screenshot asked for Chrome's faster encoder
(`optimizeForSpeed`). The tiled rows are unchanged, because the tile path already used it. The two
single-shot rows — 1366 × 768 at 6× and 16 384 × 200 at 1× — are now faster than shown, and their
files a little larger; the other rows keep their numbers.

Every size matched its header exactly, and the worker logged no error. A separate check captures a
fixture whose every CSS row has a unique colour and compares each device row of the stitched image
with the row it must show: 1×, 6× (one shot, two columns, and seven tile rows) and 15.5× (18 tiles)
all matched with drift 0, so no band is repeated or lost at a seam. A 6× capture at 1366 × 768
is one screenshot on a 16384 px GPU and a grid on a smaller one; the result is the same. Above 3×
the page is rendered as a real high-density screen, so `srcset`, `image-set()` and
`min-resolution` rules may serve different images than at 1×. A page that moves while it is taken —
a hover menu, an animation, a video, a late image — can still leave a blank or cut edge. The guide
says what to do: the lazy-image scroll pass, a capture delay, or Area and Element for a still part.
A page taller than the canvas is refused, never saved half done. A visible-area capture that needs
tiles scrolls to the top first and restores the scroll position afterwards, because tiles are
document clips and fixed elements would otherwise move between them.

## Keyboard shortcuts

Five commands are declared in the manifest: `capture-visible` (Alt+Shift+V, the visible area at the saved size), `capture-fullpage` (Alt+Shift+F), `capture-region` (Alt+Shift+A, or Alt+Shift+D on Windows) and `capture-element` (Alt+Shift+E) carry suggested keys, and `capture-last` (the saved mode and options) ships without one. `capture-region` suggests Alt+Shift+A everywhere except Windows, where it suggests Alt+Shift+D: Windows itself claims Alt+Shift+A and Chrome then drops the suggestion silently, so on Windows the area pick had no key at all until 0.8.2 (measured with `chrome.commands.getAll()`). Chrome allows a suggested key for **at most four commands** and refuses to load an extension that suggests more, so the fifth is bound on the browser's own page; it needs a description for each and **cannot rebind a key from code**; the Settings tab lists every command with its current key (unbound ones show Not set) and opens `chrome://extensions/shortcuts` for a change. A shortcut starts the same worker job as the popup — same validation, same failures, same cleanup — and shows a notification when it fails, since no Console is open. It never opens the modal Save As dialog (with no popup there is nothing to answer it, so the job would wait for good) and saves straight to Downloads, confirming with the same notification the Save notifications switch controls. The copy and annotate helper tabs close only after a visible 8 s countdown that any click or key cancels. The countdown is wall-clock time, not a count of timer ticks: a hidden tab's timers are throttled (about once a second, then once a minute) and a frozen tab's fire not at all, so a helper tab left in the background still closes at its deadline and a frozen one closes the moment it is looked at again. The `commands` API needs no permission, and no `contextMenus` permission is requested or needed. The manifest targets Chromium 116, but Chrome 116 cannot rebind keys in code at all, so the browser's page is the only place to change one.

## File names and folders

The file name is built from a naming style (Size and time, Site and page title, Time first, or a custom start), an optional folder and a `.png`/`.jpg` extension. The site style is the only one that includes the page, and it adds only the host and the title, both sanitised. The folder lives under Downloads and is rebuilt from `[A-Za-z0-9_-]` segments before `chrome.downloads.download()` sees it, so a `../` in a stored folder or custom prefix can never escape Downloads.

## Font

The same Inter 4.001 WOFF2 is bundled in the build. The popup looks the same on every operating system; if the bundled font cannot load, a system sans-serif is used instead. There is no font-check log entry.
