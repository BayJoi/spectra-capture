# Security and privacy (version 0.10.0)

## Summary

- The `debugger` permission can inspect and control a page. Treat this extension as sensitive.
- The debugger attaches only after a capture button press, to one explicit tab. It detaches before the file is saved.
- The extension sends nothing over the network. It loads no remote font, script, image or style.
- No all-sites access, cookies, web requests, native messaging or debugging port.
- A source-first audit found one real defect (a worker unload case). It is fixed. The other reviewed areas had no findings.
- A keyboard shortcut starts the same checked job as the popup. It needs no permission, and the page checks are the same.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Finds the tab and grants one-shot access after a user action. |
| `debugger` | Sets the viewport and takes the picture. |
| `offscreen` | Creates a temporary blob URL for the download. |
| `downloads` | Saves the picture and reports failures. `downloads.open` is never requested. |
| `storage` | Settings (local). The job and console record, and the last Full-page height with the page URL without its `#` (session; cleared when the browser closes). |
| `notifications` | Shows that a screenshot was saved. The permission is declared, but a notification appears only while "Save notifications" is on in Settings. The worker reads that setting first. |
| `tabs` | Reads each tab's URL, title and favicon metadata to identify the page. No page content. |
| — (`commands`) | Five keyboard shortcuts in the manifest; four carry a suggested key, because Chrome allows no more. The key needs no permission. A key press counts as a user action and starts the same checked job. |
| `clipboardWrite` | Lets the copy page write the PNG to the clipboard. |
| `fontSettings` | Lists installed font families for the editor's Font menu. It reads the local font list only. No page content and no network. |

## Trust boundaries

| Boundary | Control |
| --- | --- |
| Web page → extension | None. Pages cannot send extension messages or read extension state. No `externally_connectable`; no content scripts. |
| Popup or shortcut → worker | Only `START_CAPTURE` is accepted. The worker checks every option again, including those a shortcut reads from storage. |
| Worker → offscreen | Handles only messages with `target: "offscreen"`. Only extension contexts can send them. |
| Page content → logs | Logs hold stable messages and numbers. Raw browser error text is cleaned of URLs before display and is never used as page data. |
| Page content → file name | Built from checked integers, fixed lists and a timestamp. Host and page title appear only when **Site and page title** is chosen. Every part, folder included, is rebuilt from `[A-Za-z0-9_-]`. |
| Storage → settings | Settings are rebuilt field by field. Unknown keys are dropped. |
| Capture → annotate/copy | The image is a single-use IndexedDB record on the extension origin. It is read once and deleted before the editor uses it. It holds no URL, title or page content. |
| User text → annotation canvas | Text, layer names and colours are drawn with Canvas `fillText` or `textContent`. No HTML, `innerHTML` or script is built from user input. |
| Page → extension (region picker) | The overlay and its bindings use fixed expression strings. Page geometry must be four finite numbers with a positive area, then is checked again in the worker. Hover preservation sets only a `data-spectra-hover-freeze` marker and forces `:hover` through CDP's `CSS` domain. Markers are removed after the job and again at the start of the next capture. The force is cleared by cleanup or by detach. |
| Page → extension (effects) | Countdown, sticky-hiding and overlay code are fixed in the build. No page text goes into an evaluated expression. |

## Threats and mitigations

- **A web page starts a capture.** It cannot. Only the popup can send a start message.
- **Taking over another debugger.** `DebuggerSession.attach()` refuses a tab that already has a debugger attached. It never force-detaches another client.
- **Detaching another session.** The extension detaches only sessions it attached itself. A browser-side detach clears the recorded tab.
- **Navigation during capture.** `watchTabNavigation()` flags a new `loading` status. The job is dropped, not saved against the wrong page.
- **Worker restart mid-job (audit finding F1, medium, fixed).** MV3 workers can unload mid-capture. The job records the attached tab. On the next wake, `recover()` detaches the debugger for that tab and marks the job `INTERRUPTED`.
- **Oversized output.** `assessOutput()` checks before viewport work and after full-page or region measurement. The budget follows the RAM the browser reports (about 12.5 million pixels per GB, minimum 25 MP), capped by the browser canvas at 32 767 px per side and 268 435 456 px in total. Above 40 MP, or above 40% of the budget, the user must confirm. A keyboard shortcut counts as that confirmation, since no popup is open, and the same budget still applies. Very tall pages are taken in bounded slices and stitched locally rather than in one compositor capture.
- **Interactive selection.** The picker is a fixed-expression overlay injected through the existing CDP session. It uses `pointer-events:none`, so it cannot take page input. It restores the cursor and removes itself before capture, including all window listeners. The area picker's `pointerdown` handler cancels the default action; if it stayed attached, text selection would stay blocked until refresh. A fresh debugger session takes the final image, so no CDP highlight or overlay can be in it. Escape cancels; the job is cleaned up and no file is written. Only booleans from the user's own settings go into the expression. No page data is read into it.
- **Page effects are temporary.** Sticky-element changes are undone in the cleanup stack, and after an event-page restart via the recorded job. A capture never leaves the page changed.
- **Corrupt or empty image.** PNG and JPEG headers are parsed, and the dimensions are compared with the expected size (0.05% tolerance, at least 2 px) before saving.
- **Path traversal in file names or folders.** `sanitizeFilenamePart()` keeps only `[A-Za-z0-9_-]`. `sanitizeFolderName()` removes separators and control characters and strips dots at the edges. `safeDownloadPath()` rebuilds a stored path segment by segment before a download. The site style adds the host and title only on request.
- **A shortcut captures without the popup.** The same checks run: restricted pages are refused, a busy worker is reported, and a failure shows a notification because no Console is open. A shortcut cannot bypass validation or capture a page the popup could not.
- **Sticky-element hiding.** Undo is recorded the moment the page changes, including between the slices of a Full page capture. A failure or cancel still restores the page.
- **No local-file or extension-page access.** `isCapturableUrl()` accepts only `http:` and `https:` and refuses known stores before attaching. Chrome's `file://` access would need a host permission and the user's "Allow access to file URLs" toggle. With it, CDP could read arbitrary local files. Both are avoided on purpose. `file://` reports `LOCAL_FILE` with localhost steps, extension pages report `EXTENSION_PAGE`, and browser pages and stores report `RESTRICTED_URL`. The popup never swaps in another tab. Browser zoom is read with `chrome.tabs.getZoom`. When it is not 100%, the worker sets it to 1 for the capture and restores the original value in its cleanup stack, even on failure. The popup's Reset zoom button is a separate, explicit user action. A capture never leaves zoom changed.
- **Enterprise restrictions.** Chrome 155–158 attach-time debugger policy checks were rolled back in November 2026, per external reports not reproduced here. The extension turns either state into stable error codes and does not log raw browser messages.

## Source audit results

A source-first review of `src/`, the build scripts and the manifest found one issue and several rejected candidates.

| Area | Result |
| --- | --- |
| MV3 worker unload (F1) | **Confirmed, fixed.** See above. |
| `Runtime.evaluate` | Rejected: all expressions are fixed in code. No page or message data goes into them. Results are checked again. |
| File name cleaning | Rejected: only checked integers and fixed lists, a small character whitelist, no separators or traversal. |
| Storage cleaning | Rejected: unknown keys dropped, fields checked again. Per-extension storage is not writable by pages. |
| Popup → worker and worker → offscreen messages | Rejected: same-extension senders only, options checked again, chunk size capped. |
| Blob URL life cycle | Rejected: extension-origin URLs, revoked in `finally`, offscreen document closed. |
| Build validation | Not a security boundary (source and manifest are trusted), but kept as a second check. |

## Browser vulnerability research (2025–2026)

Sources and dates are in `RESEARCH.md`, section 9. The points that matter here:

- **CDP sits below the origin model.** A `debugger` attachment can reach `Runtime.evaluate`, network bodies and HttpOnly cookies. **Here:** attach only to one explicit active tab, refuse tabs that already have a debugger, watch navigation, detach in `finally` and on recovery. The extension never intercepts network traffic and never evaluates page-derived expressions.
- **Blob and data URL download risks.** Huge data URLs can destabilise the browser, and blob URLs belong to one document. **Here:** a small offscreen document with reason `BLOBS`; every URL is revoked in `finally`.
- **Malicious screenshot extensions in the wild (2025–2026).** GitLab-injected extensions, a fake "Chrome MCP Server" with `debugger`, broad host permissions and a WebSocket channel, and "BragJack" CVE-2026-0628/55945 show that screenshot plus network is a real abuse pattern. **Here:** no remote code, no WebSocket, no telemetry and no network requests at all.

## Residual risks

- The debugging banner is unavoidable on every capture and cannot be hidden.
- `debugger` is powerful by design. Install only from a source you trust.
- Blob URL to `chrome.downloads` across extension contexts is reliable in Chromium. The automated tests stub this path, so a real save should still be tried by hand.
- Screenshots can contain private data. The extension does not encrypt or delete saved files.

## Planned hardening (not yet implemented)

- Keep the service worker alive for the whole job with a `runtime.connect` port, so a mid-capture unload is rare instead of normal. Recovery works either way.
- Offer an `activeTab`-only capture mode for users who do not need viewport emulation. This would remove the `debugger` permission.
- Run an automated accessibility audit (axe or Lighthouse) in CI next to the Playwright tests.
- Try a real `chrome.downloads` save from the editor. The editor itself is covered end-to-end by `bun run e2e:pw:annotate`; only the OS download dialog is manual.

## Test browser note

`development/tests/e2e` starts its own headless Chromium with a debugging port. `development/tests/playwright` loads the real unpacked extension in Playwright's Chromium. Neither is part of the shipped extension, and neither contacts a remote service.
