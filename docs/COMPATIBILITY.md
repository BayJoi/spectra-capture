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
| Full page | Explicit document-relative clip; tiled and stitched for very tall pages | Sticky elements can be hidden from Settings. |
| Area | An injected drag overlay, then a fresh capture session | Press Escape to cancel. No extra permission. Styled highlight with optional motion. |
| Element | A fixed-expression `elementFromPoint` overlay, then a fresh capture session | Semantic tags (links, buttons, images, media, tables, articles, sections, figures, list items, forms) win; "cards" are a size/style heuristic. The highlight morphs smoothly between targets. |
| Both | The popup closes while picking; the debugger re-attaches before the final capture | Keeps the popup out of the way and guarantees no highlight overlay is baked into the image. |

Selection temporarily extends the debugger session, so the debugging banner stays visible a little longer.

## Font

The same Inter 4.001 WOFF2 is bundled in the build. The popup looks the same on every operating system; if the bundled font cannot load, a system sans-serif is used instead. There is no font-check log entry.
