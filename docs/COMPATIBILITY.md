# Compatibility

Spectra Capture is a Chromium Manifest V3 extension. Facts were checked in November 2026; sources are in [RESEARCH.md](RESEARCH.md). Browser-version and policy statements below come from Chrome's documentation, not from local measurement.

## Supported browsers

| Browser | Status |
| --- | --- |
| Chrome 116+ | Designed for it; not measured here. |
| Edge, Brave, Vivaldi, Opera, Helium | Chromium-based; expected to work, not measured here. |

The build needs `chrome.debugger` (Chromium 96+) and `chrome.offscreen` (Chromium 109+). The manifest baseline is 116. Flat debugger sessions need 125+. Clipboard copy needs Chromium 116+ with `clipboardWrite`.

The Area and Element pickers use an injected overlay with fixed expressions. Chrome's native `Overlay.setInspectMode` highlight shows in screenshots, so the pickers do not use it. No inspector mode, content script or extra permission is needed.

Enterprise policies can block debugging or screenshots. Chrome 155–158 shipped stricter attach-time debugger checks. Google **rolled them back on 3–4 November 2026**. They are off by default in 158 and 159, and remain a server-side setting for 155–157. This account comes from external reports dated November 2026 and was not reproduced here. The extension turns both states into stable error codes and shows them in the Console.

## Supported pages

On a fresh install the popup uses the Monitor preset at the screen's own resolution. Saved preferences win afterwards.

`isCapturableUrl()` accepts `http:` and `https:` URLs only. This includes local development servers (`localhost`, `127.0.0.1`, other loopback addresses), LAN addresses and local network services. It does not need a public DNS name or a TLS certificate.

These are refused: `chrome://`, `edge://`, `about:`, the New Tab page, extension pages, extension-store pages and `file://` URLs. Local files report `LOCAL_FILE` with steps to serve the folder on localhost. Extension pages report `EXTENSION_PAGE`. Other restricted schemes and known Chromium or Edge store hosts report `RESTRICTED_URL`. Nothing is attached or changed.

The popup finds the target tab fresh on every capture and passes it to the worker. A local file can never cause a different tab to be captured. The `tabs` permission keeps each tab's URL readable even when an extension page is active. Real `file://` access would need a host permission and the user's "Allow access to file URLs" toggle. Both are avoided on purpose: they would give the debugger broad read access to local files for little gain.

## Browser zoom and lazy content

Browser zoom is **not** part of the image. `Emulation.setDeviceMetricsOverride` sets an exact CSS viewport and pixel density. It does not copy Chrome's page zoom. When the tab zoom is not 100%, the popup shows a warning. The worker calls `chrome.tabs.setZoom(tabId, 1)` before the capture and restores the original value in the cleanup stack: on success, failure, timeout, cancel and navigation alike. The image always uses the chosen width, height and density. A **Reset zoom** button in the popup changes the tab for good when the user clicks it. No new permission was needed; `tabs` was already declared.

Some sites load below-the-fold images and reveal sections only when they enter the viewport. CDP's `captureBeyondViewport` draws a larger area but does not move the real viewport, so those triggers do not fire. The optional **Load lazy images by scrolling** setting (page 2, Options) applies to **Full page mode only**, the only mode whose image includes below-the-fold content. It scrolls the real scroller in overlapping 300 ms steps and waits up to 2.5 s for images to finish loading. Then it restores the original scroll position before capture. It is ignored in Visible, Area and Element modes, is off by default, and stops after 80 steps. Content in nested scroll panels or infinite feeds may still need manual scrolling.

## Capture modes

| Mode | How it works | Notes |
| --- | --- | --- |
| Visible | `Page.captureScreenshot` of the emulated viewport | Fastest; exact size. |
| Full page | Explicit document-relative clip; tiled and stitched for very tall pages | Sticky elements can be hidden from Settings, or only after the first screen. |
| Area | An injected drag overlay, then a fresh capture session | Escape cancels. No extra permission. Live W × H tag, arrow-key nudges (1 px, Shift 10), Enter to capture. Styled highlight with optional motion. |
| Element | A fixed-expression `elementFromPoint` overlay, then a fresh capture session | Semantic tags win (links, buttons, images, media, tables, articles, sections, figures, list items, forms). "Cards" use a size and style rule. The highlight moves smoothly between targets. Optional 0–32 px padding and a live W × H tag. |
| Area and Element | The popup closes while picking; the debugger attaches again before the final capture | Keeps the popup out of the way and keeps the overlay out of the image. |

Selection extends the debugger session for a time, so the debugging banner stays a little longer.

The visible and full page sizes were measured with the real built extension in Chromium: 800 × 600 at 2× saved as **1600 × 1200**, 400 × 300 at 1× as **400 × 300**, Full page at 800 wide on the 12000 px fixture as **800 × 12000**, a dragged area of 300 × 200 at 2× as **600 × 400**, and a clicked element of 720 × 51 at 2× as **1440 × 102**. See `development/tests/e2e/full-capture.e2e.ts` and `TESTING.md`.

## Pixel density and size limits

Density goes in half steps from 1× to the computed maximum. The menu shows common ladder steps and marks the computed maximum for the current size and mode as **Max**. There is no fixed 16× ceiling: higher steps stay visible but greyed out when they do not fit, and the Max row goes above 16× whenever the machine and canvas allow (390 × 844 reaches 28.5× on the test machine). Area and Element have no size until the pick, so their list uses the viewport as an upper bound, and that maximum applies in all four modes.

When the chosen density no longer fits, the menu shows the highest one that does and the hint says why. A refused capture names the limit and the density that fits. If no density fits, every row is greyed out and the hint says the size is too large at every density.

Full page has no height field. The menu, the time warning and the request check use the height the worker measured on the last Full-page capture of that tab at the same width and page. `src/shared/page-height.ts` stores one record: the tab, the width, the height and the document URL without its `#`. The record falls back to 6000 px before the first capture, when the width changes, when the tab loads a new document, or when the popup opens on a different page in that tab.

A load while the popup is open drops the height at once. The URL before the `#` tells a page load from a hash change. While the popup is open, a reload of the same URL also drops the height, because a reload can fetch a different page. A load or reload while the popup is closed is not seen. The stored URL does the check at the next popup open, so a new page in that tab cannot inherit the old height. Reloading the same page while the popup is closed keeps the record. Nothing watches the tab while the popup is closed. The worker still measures the real document height at capture time: a taller page is saved at that height, and a page that cannot fit any density is refused.

There is no fixed pixel ceiling below the browser canvas limits. Earlier versions claimed fixed limits; that was wrong and is corrected here and in the guide. The only limits are the machine and the browser canvas in the table below, plus the opt-in PNG streaming limit shown there.

The GPU does not limit the stitched or streamed picture size. A rectangle is taken as a grid of tiles. Each tile is a document clip that fits the screenshot caps. For a normal canvas result the worker stitches the tiles on an `OffscreenCanvas`. For a streaming PNG it feeds them, band by band, into the streaming writer. The GPU's `MAX_TEXTURE_SIZE` (probed once per capture; 16384 fallback, and the page probe replaces the worker's guess) is hardware and driver dependent and only sets the tile size. If a screenshot or tile comes back empty or smaller than asked, the cap is halved (lowest value 2048) and the picture is taken again in tiles. A card that reports a cap it cannot hold still saves a correct image.

The outer canvas limits are Chromium constants, not guesses. `CanvasRenderingContextHost::IsValidImageSize()` uses `kMaxSkiaDim = 65535` and `kMaxCanvasArea = 32768 * 8192 = 268 435 456` px (2^28). A local Chromium 159 probe drew and exported a 65 535 × 200 OffscreenCanvas PNG and failed at 65 536. The limits do not change with hardware. Hardware changes what is practical inside them: each screenshot is limited by the GPU's `MAX_TEXTURE_SIZE`, and the stitched RGBA canvas needs 4 bytes per pixel (about 1 GiB at 268 MP), so the RAM-based budget stays below the canvas cap and tile size steps down on low-RAM or low-thread machines. Normally the saved PNG or JPEG is encoded by `OffscreenCanvas`, so Chromium's canvas limits bound the file; JPEG also has a 65 535 px per-side format limit.

The optional **Max PNG size (slow)** switch adds one exception for PNG only. The streaming writer (`src/capture/streaming-png.ts`, `src/capture/streaming-capture.ts`) takes tiles in bands, filters each row with Up, compresses with native `CompressionStream("deflate")` and appends IDAT chunks to an OPFS temp file. It never creates a full-size canvas, so it can write up to `STREAM_MAX_PIXELS = 65 535² = 4 294 836 225` px, still with the 65 535 CSS px per-side input limit. A local Chromium 159 probe decoded PNGs at 70 000 × 2 and 200 000 × 1 and emulated a 65 535 px viewport, so 65 535 px per side works. On a 2 GB machine the normal pixel budget is still 25 MP; with Max PNG on, a larger PNG is captured in 4 MP tiles and 8 MP bands, so it is practical but very slow. Streaming PNG is file-only: Annotate and Copy to clipboard are refused. JPEG keeps its normal budget and 65 535 px format limit. A streaming result is saved through an offscreen blob URL and the OPFS temp file is removed on release or failure.

Density rows above the highest value that fits stay visible but disabled. Each disabled row has a `title` that names the limit, and the hint names the same limit. At 1920 × 1080, 12× is 298.6 MP and 16× is 530.8 MP, both past the 268.4 MP canvas area, so the normal menu stops at 11×. With **Max PNG size (slow)** on for PNG, 12× and 16× become available and stream to disk; JPEG keeps the 11× limit.

The optional **Squoosh compression** switch uses local bundled WebAssembly codecs: OxiPNG recompresses a non-streaming PNG losslessly (kept only when it is smaller) and MozJPEG encodes a JPEG from RGBA pixels as a progressive JPEG at the chosen quality. Both are limited to 64 MP (`SQUOOSH_MAX_PIXELS = 64 000 000`); streaming PNG skips Squoosh, and any failure falls back to the standard encoder. No code or data is downloaded.

The annotation editor loads the whole picture into one canvas. A capture with either side above 16,384 px is therefore saved as a normal file and does not open the editor by default; the Console logs why. The **Allow large editor images** setting (off by default, under Settings → Capture) turns the editor back on for those sizes. When it is on, the editor reads only the image header, shows a first warning, then a second warning, and decodes nothing until the second click on **Open editor**. Cancel or Escape closes the tab before decoding. The setting and gate are covered by unit tests and `e2e:large-gate`.

The popup reads RAM locally for the density budget. The worker reads RAM and CPU threads locally for the pixel and tile budget. RAM comes from `chrome.system.memory` when available, then `navigator.deviceMemory`, then 8 GB. CPU threads come from `chrome.system.cpu`, then `navigator.hardwareConcurrency`, then 4. The capture session probes the page's GPU `MAX_TEXTURE_SIZE` through one short WebGL context. CPU threads and RAM set the tile budget: 4 MP up to 2 GB, 12 MP up to 4 GB or 2 threads, 16 MP up to 8 GB or 4 threads, and 24 MP above that. Streaming bands are 8 MP for the 4 MP tile class, 16 MP for the 12 MP class, and 32 MP above that.

| Limit | Value | Why |
| --- | --- | --- |
| CSS size | 65 535 px per side | The size fields accept Chromium's canvas side limit at 1× |
| One screenshot | GPU `MAX_TEXTURE_SIZE` per side, 64 MP | A screenshot is a compositor texture; the exact cap depends on the GPU and driver |
| One tile | 4, 12, 16 or 24 MP, and the side cap | Keeps decode and draw memory small; follows RAM and CPU threads |
| Stitched picture (normal) | 65 535 px per side, 268 435 456 px | Chromium `kMaxSkiaDim` and `kMaxCanvasArea`; past them the canvas draws nothing |
| Max PNG (optional) | PNG up to 65 535 px per side, `65 535² = 4 294 836 225` px | Streaming writer to OPFS; no full-size canvas; file only (no Annotate or Copy) |
| Pixel budget | `min(268 M, max(25 M, RAM in GB × 12.5 M))` | Follows the detected RAM below the fixed canvas cap (system exact, browser estimate fallback) |
| Streaming memory | One 8, 16 or 32 MP band plus one tile | Bounded memory on low-RAM machines; output size goes to disk |
| Squoosh | OxiPNG or MozJPEG, up to 64 MP | Local bundled WASM; PNG lossless, JPEG progressive at chosen quality; skipped for streaming |
| Confirmation | `max(40 M, 40% of the budget)` | Uses the original machine budget even with Max PNG on; Area/Element picks count as confirmation |

Measured with the real extension on the test machine: Intel Core i5-12400F (6 cores, 12 threads), 32 GB DDR4, AMD Radeon RX 6600 with 8 GB video memory, Windows 10 Pro, Chromium 159.0.8154.6 (Playwright build 1255). Chromium reports 32 GB, so the budget hits the 268 MP canvas cap. The graphics card only sets the tile size. Software drawing (`--disable-gpu`) is slower and still finished every capture. Commands and full results are in `TESTING.md` under Recorded runs on this machine.

Later real-extension checks (`bun run e2e:streaming`, same 32 GB test machine): a 32 767 × 8 193 PNG (268 460 031 px, past the canvas area) streamed through 18 tiles and saved 1 085 739 bytes with the exact header. On an 800 × 600 test page, Squoosh OxiPNG reduced a 26 233-byte PNG to 9 756 bytes, and MozJPEG reduced a quality-80 JPEG from 23 957 to 18 155 bytes as a progressive file. A 2 GB machine was not physically measured; its 4 MP tiles and 8 MP bands are covered by unit tests.

| Size | Density | Output | Tiles | Time (software / GPU) | PNG |
| --- | --- | --- | --- | --- | --- |
| 1366 × 768 | 6× | 8196 × 4608 | 1 | 1.2 s / 2.5 s | 0.3 MB |
| 1366 × 768 | 10× | 13 660 × 7680 | 5 | 2.2 s | 2.3 MB |
| 1366 × 768 | 15.5× (Max) | 21 173 × 11 904 | 18 | 5.0 s / 22.1 s | 5.2 MB |
| 3000 × 200 | 6× | 18 000 × 1200 | 2 columns | 3.4 s | 0.6 MB |
| 1440 × 12 000 | 2× | 2880 × 24 000 | 3 | 5.3 s | 1.8 MB |
| 390 × 844 | 28.5× (Max) | 11 115 × 24 054 | 12 | 5.0 s | 6.3 MB |
| 16 384 × 200 | 1× | 16 384 × 200 | 1 | 0.7 s | 0.0 MB |

The times and PNG sizes were measured before every PNG screenshot asked for Chrome's faster encoder (`optimizeForSpeed`). The tiled rows did not change, because the tile path already used it. The two single-shot rows (1366 × 768 at 6× and 16 384 × 200 at 1×) are faster than shown now, and their files are a little larger. The other rows keep their numbers.

Every size matched its header exactly, and the worker logged no error. A separate check captures a fixture where every CSS row has a unique colour. It compares each device row of the stitched image with the row it must show: 1×, 6× (one shot, two columns and seven tile rows) and 15.5× (18 tiles) all matched with drift 0. No band is repeated or lost at a seam. A 6× capture at 1366 × 768 is one screenshot on a 16384 px GPU and a grid on a smaller one, with the same result.

Above 3× the page is rendered as a real high-density screen. Then `srcset`, `image-set()` and `min-resolution` rules may serve different images than at 1×. A page that moves during capture can still leave a blank or cut edge: a hover menu, an animation, a video, a late image. The guide says what to do: the lazy-image scroll pass, a capture delay, or Area and Element for a still part. A page taller than the canvas is refused, never saved half done, unless **Max PNG size (slow)** is on for PNG and the result is within 65 535² px; that streaming path is file-only. A visible-area capture that needs tiles scrolls to the top first and restores the scroll position afterwards. Tiles are document clips, so fixed elements would otherwise move between them.

## Keyboard shortcuts

The manifest declares five commands. Four carry suggested keys: `capture-visible` (Alt+Shift+V, the visible area at the saved size), `capture-fullpage` (Alt+Shift+F), `capture-region` (Alt+Shift+A, or Alt+Shift+D on Windows) and `capture-element` (Alt+Shift+E). The fifth, `capture-last` (the saved mode and options), has no key.

`capture-region` suggests Alt+Shift+A everywhere except Windows, where it suggests Alt+Shift+D. Windows claims Alt+Shift+A, and Chrome then drops the suggestion without a message. On Windows the area pick had no key until 0.8.2 (measured with `chrome.commands.getAll()`).

Chrome allows a suggested key for **at most four commands** and refuses to load an extension that suggests more. The fifth command is bound on the browser's own page. Each needs a description, and **no code can rebind a key**. The Settings tab lists every command with its key (unbound ones show Not set) and opens `chrome://extensions/shortcuts`.

A shortcut starts the same worker job as the popup: same checks, same failures, same cleanup. It shows a notification on failure, because no Console is open. It never opens the Save As dialog, because no popup exists to answer it. It saves straight to Downloads and confirms with the same notification the Save notifications switch controls.

The copy and annotate tabs close only after a visible 8 s countdown. A click or key cancels it. The countdown uses clock time, not timer ticks. A hidden tab's timers are slow (about once a second, then once a minute) and a frozen tab's timers do not run. A helper tab left in the background still closes at its deadline. A frozen tab closes as soon as it is looked at again.

The `commands` API needs no permission. No `contextMenus` permission is requested or needed. The manifest targets Chromium 116, but Chrome 116 cannot rebind keys in code at all, so the browser's page is the only place to change one.

## File names and folders

The file name is built from a naming style (Size and time, Site and page title, Time first, or a custom start), an optional folder and a `.png` or `.jpg` extension. Only the site style includes the page, and it adds just the host and the title, both cleaned. The folder lives under Downloads. Each segment is rebuilt from `[A-Za-z0-9_-]` before `chrome.downloads.download()` sees it, so a `../` in a stored folder or custom prefix can never leave Downloads.

## Font

The same Inter 4.001 WOFF2 is bundled in the build. The popup looks the same on every operating system. If the bundled font cannot load, a system sans-serif is used. There is no font-check log entry.
