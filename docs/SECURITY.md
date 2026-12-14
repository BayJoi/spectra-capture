# Security and privacy (version 0.10.0)

## Summary

- The `debugger` permission can inspect and control a page. Treat this extension as sensitive.
- The debugger is attached only after a capture button press, to one explicit tab, and detached before the file is saved.
- The extension sends nothing over the network. No remote font, script, image or style is loaded.
- No install-time all-sites access, cookies, web requests, native messaging or debugging port.
- A source-first audit found one concrete boundary defect (an MV3 worker-unload case), now fixed; the other reviewed surfaces were not findings. Details below.
- A keyboard shortcut starts the same validated job as the popup; it needs no permission, and the page is gated exactly as before.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Identifies the tab and grants one-shot access after a user gesture. |
| `debugger` | Sets the viewport and takes the picture. |
| `offscreen` | Creates a temporary blob URL for the download. |
| `downloads` | Saves the picture and reports failures. We never request `downloads.open`. |
| `storage` | Settings (local); the job/console record and the last Full-page height with the page URL, without its `#` (session, cleared when the browser closes). |
| `notifications` | Best-effort confirmation that a screenshot was saved. The permission stays declared, but the notification is only shown when the user leaves "Save notifications" on in the Settings tab; the worker reads that preference before creating it. |
| `tabs` | Reads each tab's URL/title/favicon metadata so the target page can be identified reliably. No page content. |
| — (`commands`) | Five keyboard shortcuts, declared in the manifest; four carry a suggested key, since Chrome allows no more. The key needs no permission; pressing it counts as a user gesture and starts the same validated job. |
| `clipboardWrite` | Lets the copy page write the captured PNG to the system clipboard. |
| `fontSettings` | Lists the installed font families for the annotation editor's Font menu. It reads the local font list only; no page content and no network. |

## Trust boundaries

| Boundary | Control |
| --- | --- |
| Web page → extension | None. Pages cannot send extension messages or read extension state. No `externally_connectable`, no content scripts. |
| Popup or shortcut → worker | Only `START_CAPTURE` is accepted; all options are re-validated in the worker, including the ones a shortcut reads from storage. |
| Worker → offscreen | Only messages with `target: "offscreen"` are handled; only extension contexts can send them. |
| Page content → logs | Stable messages and numbers are logged; raw browser error text is URL-sanitised before display and is never used as page data. |
| Page content → file name | Built from validated integers, fixed enums and a timestamp. The host and page title are used only when **Site and page title** is chosen, and every part, folder included, is rebuilt from `[A-Za-z0-9_-]`. |
| Storage → settings | Preferences are rebuilt field by field; unknown keys are dropped. |
| Capture → annotate/copy | The image is a single-use IndexedDB record on the extension origin, read once and deleted before the editor uses it. No URL, title or page content is included. |
| User text → annotation canvas | Text, layer names and colours are drawn with Canvas `fillText`/`textContent`; no HTML, `innerHTML` or script is created from user input. |
| Page → extension (region picker) | The injected overlay and bindings use fixed expression strings; page-derived geometry is validated as four finite numbers and a positive area, then re-gated in the worker. Hover preservation only sets a `data-spectra-hover-freeze` marker attribute and forces `:hover` through CDP's `CSS` domain; markers are removed after the job and cleared again at the start of the next capture, and the force is cleared by cleanup or by detaching. |
| Page → extension (effects) | Countdown, sticky-hiding and overlay code are compile-time constants; no page string is ever interpolated into an evaluated expression. |

## Threats and mitigations

- **A web page starts a capture.** It cannot — only the popup can send a start message.
- **Taking over someone else's debugger.** `DebuggerSession.attach()` refuses a tab that already reports an attached debugger and never force-detaches another client.
- **Detaching someone else's session.** We detach only sessions we attached ourselves; a browser detach clears the recorded tab.
- **Navigation during capture.** `watchTabNavigation()` flags a new `loading` status and the job is discarded rather than saved against the wrong page.
- **Worker restart mid-job (audit finding F1, medium, fixed).** MV3 service workers can unload mid-capture. The job records the attached tab; on the next wake `recover()` detaches the debugger for the recorded tab and marks the job `INTERRUPTED`.
- **Oversized output.** `assessOutput()` gates before viewport work and after full-page or region measurement. The budget follows the RAM the browser reports (about 12.5 million pixels per GB, with a 25 MP floor) and is capped by the browser's canvas at 32 767 px per side and 268 435 456 px in total. Above 40 MP, or above 40% of the budget, the user must confirm. A keyboard shortcut counts as that confirmation — no popup is open to send a second press — while the same budget still applies to it. Very tall pages are captured as bounded slices and stitched locally instead of relying on one compositor capture.
- **Interactive selection.** The picker is a fixed-expression overlay injected through the existing CDP session. It uses `pointer-events:none` so it cannot intercept page input, restores the cursor, and removes itself before capture — including all window listeners (the area picker's `pointerdown` handler cancels the default action, so leaving it attached would suppress text selection until refresh). A fresh debugger session takes the final image, so no CDP highlight or overlay animation can be baked in. The user can cancel with Escape; the job is cleaned up and no file is written. The only values interpolated into the expression are booleans from the user's own settings; no page data is ever read into it.
- **Page effects are temporary.** Sticky-element changes are undone in the cleanup stack, and restored after an event-page restart via the recorded job. A capture never leaves the page altered.
- **Corrupt or empty image.** PNG/JPEG headers are parsed and dimensions compared with the expected size (0.05% tolerance, at least 2 px) before saving.
- **Path traversal in filenames or folders.** `sanitizeFilenamePart()` keeps only `[A-Za-z0-9_-]`; `sanitizeFolderName()` removes separators and control characters and strips edge dots, and `safeDownloadPath()` rebuilds a stored path segment by segment before a download. The site style adds the host and title only on request.
- **A shortcut captures without the popup.** The same gates run: restricted pages are refused, a busy worker is reported, and a failure is explained with a notification because no Console is open. A shortcut can never bypass validation, and cannot grant itself access to a page the popup could not capture.
- **Sticky-element hiding.** Undo is registered the moment the change is made — including between the slices of a Full page capture — so a failure or cancellation still restores the page.
- **No local-file or extension-page access.** `isCapturableUrl()` accepts only `http:`/`https:` and refuses known extension stores before attaching. Chrome's `file://` access would require a host permission plus the user's "Allow access to file URLs" toggle, and enabling it would let CDP read arbitrary local files; both are deliberately avoided. `file://` reports `LOCAL_FILE` with localhost-server instructions, extension pages report `EXTENSION_PAGE`, and browser pages/stores report `RESTRICTED_URL`; the popup never substitutes another tab. Browser zoom is read via `chrome.tabs.getZoom`. When it is not 100%, the worker temporarily sets it to 1 for the capture and restores the original factor in its cleanup stack (even on failure); the popup's Reset zoom button is a separate, explicit user action. Zoom is never left changed by a capture.
- **Enterprise restrictions.** Chrome 155–158 attach-time debugger policy checks were rolled back in November 2026, per external reports that were not reproduced here; the extension classifies either state into stable error codes without logging raw browser messages.

## Source audit results

A source-first review of `src/`, the build scripts and the manifest produced one finding and a set of explicitly rejected candidates.

| Surface | Result |
| --- | --- |
| MV3 worker unload (F1) | **Confirmed, fixed.** See above. |
| `Runtime.evaluate` | Rejected: all expressions are hardcoded, no page or message data is interpolated; results are re-gated. |
| Filename sanitisation | Rejected: validated integers/enums only, whitelist filter; no separators or traversal. |
| Storage sanitisation | Rejected: unknown keys dropped, fields strictly re-validated; per-extension storage is not page-writable. |
| Popup→worker / worker→offscreen messages | Rejected: same-extension senders only, options re-validated, chunk size capped. |
| Blob URL lifecycle | Rejected: extension-origin-scoped URLs, revoked in `finally`, offscreen document closed. |
| Build validation | Not a security boundary (source/manifest are trusted inputs), but kept as defence in depth. |

## Browser vulnerability research (2025–2026)

Sources and dates are in `RESEARCH.md`, section 9. The issues that matter for this design:

- **CDP sits below the origin model.** A `debugger` attachment can reach `Runtime.evaluate`, network bodies and HttpOnly cookies. **Mitigation here:** attach only to one explicit active tab, refuse already-attached tabs, watch navigation, detach in `finally` and on recovery. We never intercept network or evaluate page-derived expressions.
- **Blob/data URL download pitfalls.** Huge data URLs can destabilise the browser and blob URLs are document-scoped. **Mitigation:** a small offscreen document with reason `BLOBS`; every URL is revoked in `finally`.
- **Malicious screenshot extensions in the wild (2025–2026).** GitLab-injected extensions, a fake "Chrome MCP Server" with `debugger`/broad host permissions/WebSocket C2, and "BragJack" CVE-2026-0628/55945 show that screenshot + network combinations are a real abuse class. **Mitigation:** this project has no remote code, no WebSocket, no telemetry and no network requests at all.

## Residual risks

- The debugging banner is unavoidable on every capture and cannot be hidden.
- `debugger` is powerful by design; install only from a source you trust.
- Blob URL → `chrome.downloads` across extension contexts is reliable in Chromium; the automated tests stub this path, so a real save should still be smoke-tested manually.
- Screenshots can contain private data. The extension neither encrypts nor deletes saved files.

## Planned hardening (not yet implemented)

- Keep the service worker alive for the whole job with a `runtime.connect` port, so an unload mid-capture is exceptional rather than routine. Recovery is in place regardless.
- Offer an `activeTab`-only capture mode for users who do not need viewport emulation, removing the `debugger` permission entirely.
- Run an automated accessibility audit (axe/Lighthouse) in CI alongside the existing Playwright tests.
- Exercise a real `chrome.downloads` save from the editor (the editor itself is now covered end-to-end by `bun run e2e:pw:annotate`; only the OS download dialog remains manual).

## Test browser note

`development/tests/e2e` launches its own headless Chromium with a debugging port; `development/tests/playwright` loads the real unpacked extension in Playwright's Chromium. Neither is part of the shipped extension, and neither contacts a remote service.
