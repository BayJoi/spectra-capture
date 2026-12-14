<div align="center">

![Spectra Capture banner](docs/assets/banner.svg)

# Spectra Capture

**Screenshots at any viewport size, aspect ratio and pixel density — without DevTools or a high-resolution screen.**

[![version](https://img.shields.io/badge/version-0.10.0-1d1a16?style=flat-square)](package.json)
[![license](https://img.shields.io/badge/license-Apache--2.0-c2402b?style=flat-square)](LICENSE)
[![build](https://img.shields.io/badge/build-bun%20run%20build-f7f2e6?style=flat-square)](scripts/build.ts)
[![browsers](https://img.shields.io/badge/browsers-Chromium-23406b?style=flat-square)](docs/COMPATIBILITY.md)
[![made with AI](https://img.shields.io/badge/made%20with-AI-6b4a10?style=flat-square)](#made-with-ai)

<sub>The banner has a subtle SMIL sweep where supported; it degrades to a clean static image elsewhere. The app itself carries the full motion design — see [Screenshots](#screenshots) and [DESIGN.md](docs/DESIGN.md).</sub>

</div>

Spectra Capture is a free, open-source Chromium extension that saves a picture of the page you are on, at a size you choose. It sets a virtual viewport in CSS pixels, emulates pixel density, captures the visible area or the whole page, and saves PNG or JPEG locally. No page content, image or setting is ever sent over the network.

> **Made with AI, just for fun and trial.** Every line of source code was written by AI assistants; there is no human-written code in this project. See [Made with AI](#made-with-ai).

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Install Bun](#install-bun-build-from-source-only)
- [Quick start — user build](#quick-start--user-build-default)
- [Developer build](#developer-build-with-playwright)
- [Clean reinstall](#clean-reinstall)
- [Installing](#installing)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Limitations](#limitations)
- [Licence and attribution](#licence-and-attribution)
- [Made with AI](#made-with-ai)

## Features

- **Any size** — phone (390 × 844) up to 16K (16 384 px) in each direction, or type your own CSS-pixel dimensions. A **Monitor** preset detects your display's resolution on open; on a fresh install it is selected by default, and your later choices are always remembered. The existing density controls still apply.
- **Aspect ratios** — lock a ratio while typing, or swap width and height in one click.
- **Pixel density** — a ladder from 1× to 16× plus a computed **Max** row for the current size, so 1366 × 768 reaches 6× on any GPU and about 15.5× (21 173 × 11 904 px) on a large desktop. A small viewport goes further: 390 × 844 reaches 28.5× (11 115 × 24 054 px). The picture is captured in tiles and stitched locally, so a small GPU texture cap only sizes the tiles; the limit is almost your own hardware — the machine's RAM-derived pixel budget and the browser's 32 767 px / 268 MP canvas. This works in all four modes: Visible and Full page use their own size, and Area and Element use the current viewport as the upper bound of the unknown pick. The menu adjusts a density that no longer fits and says which limit applied, and a large picture shows a warning before capture with a rough time and a memory note. Above 3× the page is rendered as a real high-density screen, so `srcset` and `min-resolution` rules may choose different images.
- **Four ways to capture** — visible area, full page, a dragged area, or a single element (buttons, cards, images, sections) picked with an animated on-page overlay that never ends up in the image.
- **Capture from the keyboard** — Alt+Shift+V captures the visible area at your saved size, Alt+Shift+F the full page, Alt+Shift+A a dragged area (Alt+Shift+D on Windows, which claims Alt+Shift+A) and Alt+Shift+E an element, without opening the popup. A fifth command, Capture with the chosen mode, uses the mode you last picked and ships unbound (Not set): Chrome lets an extension suggest only four keys. The Settings tab lists every command with its key and opens the browser's own shortcut page to change one; no context-menu permission is requested.
- **Element padding and fine picking** — 0–32 px around a picked element, a live W × H tag in Area and Element, arrow-key nudges (1 px, Shift 10) while an area is dragged, and whole-pixel frames so the selection matches the saved image.
- **Size fields that behave** — Up/Down step the size, Shift steps ten, PageUp/PageDown a hundred, focus selects the value, and pasting `1920x1080@2` fills the size and density at once.
- **Hover states stay in the shot** — a CSS `:hover` menu or highlight present when an Area or Element pick starts is frozen for the capture, even after the pointer moves away to draw the box. Visible and Full page keep a hover that is present when capture starts. JavaScript-only menus may still need the delay.
- **Settings tab, in three short groups** — **Capture**, **Files** and **Keys** are sub-tabs, so nothing has to be found by scrolling one long page. Capture holds a 3/5/10 s delay for hover states, hiding sticky elements (with an **after the first screen** sub-switch for Full page), **Ask where to save** (on by default), clipboard copy with **Copy only** and **choose the format in the editor** sub-switches, a full annotation editor, a save-notification switch and a picker-timeout switch. A sub-switch folds away while its parent is off, so the list stays short. Picker motion follows the main Motion switch.
- **File names you can always edit** — **Start with** is never disabled: typing in it selects **My own start**, so the text is never silently ignored. Files holds the naming style, that field, **Save in a folder** for Downloads, and a live preview of the next name; Keys lists all five commands with their keys.
- **Your own file names** — Size and time (the generic default), Site and page title, Time first or My own start, plus an optional folder in Downloads, with a live preview of the next name. The generic default never uses the page.
- **Editor export choice** — with clipboard copy on, the editor gains a PNG/JPEG select and a JPEG quality slider; **Copy only** turns Save into **Copy**, and copying always re-encodes to PNG.
- **Annotation editor** — ten drawing tools plus Select, split across **Tools** and **Effects** tabs, with a context-sensitive inspector: it shows the active tool's remembered options with tool-specific labels (Pen size, Blur radius, Block size, Highlight size, Font size), or the selected marks' properties when you select them. Painted sliders replace native number inputs, plus typography with a searchable font menu (bundled stack, common desktop families and installed fonts, each row carrying an in-face preview and hover-previewed on the selected text), selectable highlights and double-click text editing. Text has a fully adjustable drop shadow (presets, X/Y offset, blur, opacity, colour); Rect and Ellipse default to an **Overlay** mark style that mirrors the Area/Element picker — dimmed surround, vermilion frame with corner brackets and a hard ink shadow — and switch to **Normal** for a plain stroke, fill, dash and blend. A **PRESETS** row gives every drawing tool named Spectra looks — 40 of them, from Ink, Shu, Aizome, Spotlight, Inset dim, Card, Stamp, Blueprint and Marker to Sumi wash, Sketch, Frame, Tint box, Redact, Heading and Footnote (the eraser has none) — and the field under the chips saves the current style as your own named preset — stored locally, shared by every editor tab, deletable from its chip and applied in one undo step; Blur, Pixelate and Eraser expose strength; Pen, Line, Arrow, Rect, Ellipse, Highlight and Text can blend. One-shot tools select the finished mark and return to Select (switchable). Layers drag to reorder, use Alt+Up/Down, and every step is undoable; dim paints at its layer so marks above it stay bright, its colour is editable, and blur/pixelate/eraser sample the scene beneath them. Geometric shapes get a picker-style creation frame with live W×H; freehand gets no box. Wheel zoom at the pointer, middle-drag pan, Fit/zoom, a footer **Preview** menu that paints the editor at Full, 1/2, 1/3, 1/4 or a custom percentage so a 4K or 8K capture stays smooth (Save and Copy still write the full image), live preview with cancel, 16 blend modes, and a custom colour picker (saturation/brightness field, hue strip, hex, 24 swatches, persisted recents, eyedropper). Undo/redo covers tool-option and style edits as well as marks; Esc or clicking away finishes text instead of discarding it.
- **Tall pages** — very long pages are captured in slices and stitched locally. **Load lazy images by
  scrolling** (Full page mode only) scrolls the page to trigger below-the-fold images and reveal
  animations, waits briefly for in-flight images, then restores your original scroll position.
- **Browser zoom aware** — if the tab is not at 100% zoom, the popup warns; the capture temporarily
  normalises zoom to 100% and restores your original zoom (80% back to 80%) on success or failure.
  The Reset zoom button changes it permanently if you want.
- **Safe output** — the density menu adjusts to the highest value that fits and explains why, size gates run before and after capture, and the returned PNG/JPEG header is checked against the expected dimensions.
- **Precise page detection** — normal `http(s)` pages, localhost and LAN work. Browser pages, extension pages, extension stores and `file://` URLs are refused before capture with a specific explanation; local files get localhost-server instructions instead of a generic failure.
- **Console** — every step and problem in plain words, with Copy and Clear. A line repeated within a few seconds is counted on one row (`×3`) instead of filling the page, so the line that explains a problem stays visible.
- **Large captures from the keyboard** — pressing a shortcut is its own confirmation, so a shortcut never waits for a second press that a closed popup could not receive.
- **Remembered settings** — sizes and motion preference stored locally.
- **Custom UI** — square edges, hard shadows, bespoke buttons and checkboxes. Every control shares the same press-and-sink click feedback (replayed on every click), sheens stay visible on ink-toned and cream surfaces, and the deliberately unhurried motion respects reduced-motion settings.
- **Inter everywhere** — one bundled variable font with a full cross-platform system fallback.
- **Audited and local** — source-first security audit, no network calls, no remote code, no all-sites permission.

## Screenshots

Captured from the real built extension.

| Size | Output | Console |
| :--: | :--: | :--: |
| ![Size page](docs/screenshots/popup-size.png) | ![Output page](docs/screenshots/popup-output.png) | ![Console page](docs/screenshots/popup-console.png) |

| Guide hero | Guide sections |
| :--: | :--: |
| ![Guide hero](docs/screenshots/guide-hero.png) | ![Guide sections](docs/screenshots/guide-sections.png) |

| Annotation editor | Editor tools |
| :--: | :--: |
| ![Annotation editor](docs/screenshots/annotate-editor.png) | ![Editor tools](docs/screenshots/annotate-tools.png) |

Details:

| Size fields | Viewfinder | Output controls | Console tools |
| :--: | :--: | :--: | :--: |
| ![Size fields](docs/screenshots/size-controls.png) | ![Viewfinder](docs/screenshots/viewfinder.png) | ![Output controls](docs/screenshots/output-controls.png) | ![Console tools](docs/screenshots/console-tools.png) |

All images are generated from the real built extension with `bun run screenshots:pw`.

## Install Bun (build from source only)

Bun is the **only** runtime this project uses — there is no Node.js/npm step. Use [Bun](https://bun.com/) 1.2 or newer: it is a single dependency-free executable, builds the extension with no extra packages, and is faster and safer for this project than a Node toolchain.

Verify after installing:

```sh
bun --version
```

### macOS and Linux

```sh
curl -fsSL https://bun.com/install | bash
```

Linux needs `unzip` (`sudo apt install unzip`); kernel 5.6+ is recommended. If `bun` is not found afterwards, add `~/.bun/bin` to your `PATH` and restart the terminal.

### Windows (PowerShell)

```powershell
powershell -c "irm bun.sh/install.ps1|iex"
```

That line works in **any** Windows shell (it launches PowerShell itself). The `powershell -c` prefix is required in cmd.exe. Requires Windows 10 1809 or newer. If `bun` is not recognised, add `%USERPROFILE%\.bun\bin` to your user `PATH` and restart the terminal.

### Portable Bun (no installer, no admin rights)

Download the zip for your OS from the [Bun releases page](https://github.com/oven-sh/bun/releases), extract it, and call the binary directly — nothing is written outside the extracted folder:

```powershell
# Windows (PowerShell), from the folder containing the extracted zip
.\bun-windows-x64\bun.exe --version
.\bun-windows-x64\bun.exe run build:user
```

```sh
# macOS / Linux
./bun-darwin-arm64/bun --version     # Apple Silicon
./bun-linux-x64/bun run build:user   # Linux x64
```

For portable Bun, replace `bun` with the full path to that binary in every command below.

## Quick start — user build (default)

You do **not** need Bun if you take the ready-made zip.

### Option A — download the built extension

1. **Download the latest release** from the project's GitHub Releases page. Download the zip attached there (the user build — already built and validated). You never need to look up a version number.
2. Unzip it. You get a single folder named `dist/`.
3. Load it in your browser as described in [Installing](#installing).

### Option B — build from source (still no dev dependencies)

```sh
git clone <repository URL> spectra-capture
cd spectra-capture
bun run build:user
```

`bun run build:user` bundles and validates `dist/` using only Bun's built-in bundler. It does **not** need `bun install`, `node_modules`, Playwright, or any other package. Verified: the build works on a fresh checkout with no `node_modules` at all.

Useful user commands:

| Command | What it does |
| --- | --- |
| `bun run build:user` | **Default.** Builds and validates `dist/`, no dependencies required |
| `bun run build` | Same build step, without the second standalone validation pass |
| `bun scripts/validate.ts` | Re-validates an existing `dist/` |

## Developer build (with Playwright)

Use this only if you want to run the browser tests or regenerate screenshots. Playwright is a **dev dependency**: it is never bundled into the extension and is not needed for daily use or for the user build.

```sh
bun install          # installs TypeScript, types and Playwright
bun run build:dev    # typecheck + unit tests + build + validation + Playwright suites + screenshots
```

Individual developer commands:

| Command | What it does |
| --- | --- |
| `bun install` | Installs dev dependencies (including Playwright) |
| `bun run check` | Typecheck + unit tests + build |
| `bun run verify` | Typecheck, unit tests, validated build and the core Playwright suites |
| `bun test` | Unit tests only |
| `bun run e2e:pw` | Real-browser message-flow check |
| `bun run e2e:pw:popup` | Popup UI, tabs, ARIA and live regions |
| `bun run e2e:pw:guide` | Guide page, images and reveal |
| `bun run e2e:pw:picker` | Picker cleanup, motion and selection regression checks |
| `bun run e2e:pw:hover` | CSS hover preservation for Area/Element, Visible and Full page |
| `bun run e2e:pw:annotate` | Annotation tools, one-shot, shadow, highlights, layers, zoom, save/download and IndexedDB handoff |
| `bun run e2e:pw:copy` | The copy page countdown and its clipboard, Save and failure paths |
| `bun run e2e:pw:fixtures` | The seven local fixture pages |
| `bun run e2e` | Raw-CDP suites; needs `CHROME_PATH` (message flow, popup behaviour, dropdowns, full capture) |
| `bun run e2e:capture` | The full end-to-end capture on its own: popup → worker → real PNG on disk |
| `bun run screenshots:pw` | Regenerates every screenshot (and copies them into `dist/`) |

### Playwright — do you need it?

For daily use or a user build: **no**. It is used only by `development/tests/playwright/` to verify the UI in a real Chromium and to generate documentation screenshots; the extension itself captures with the browser's `chrome.debugger` API. The two release flavours are:

- **User build** — `dist/` only (or the prebuilt zip); no Playwright, no dev dependencies.
- **Developer build** — the full source plus `bun install`, Playwright and the test/screenshot commands above.

## Clean reinstall

To rebuild from scratch (system or portable Bun), delete only these generated items — never the source folders:

| Delete | Why |
| --- | --- |
| `node_modules/` | installed dev dependencies (recreated by `bun install`) |
| `dist/` | generated extension (recreated by a build) |

From the project root, delete exactly these two items — nothing else:

```sh
# macOS / Linux
rm -rf node_modules dist

# Windows PowerShell
Remove-Item -Recurse -Force node_modules, dist -ErrorAction SilentlyContinue

# Windows Command Prompt (cmd.exe)
rmdir /s /q node_modules dist
```

> **Never use a wildcard delete** (`rm -rf *`, `Remove-Item *`) in the project folder. That would erase
> the source, `docs/screenshots/` and `licenses/`. The build only **copies** those into `dist/`; it
> never moves or deletes them. If a source file really is missing, `bun run build:user` now stops
> with a clear preflight error instead of producing a broken build.

Then, in the project folder:

```sh
# User build (no dependencies needed)
bun run build:user

# Developer build
bun install
bun run build:dev
```

If you accidentally deleted a source folder, restore it from the source archive — do **not** try to
recover it from `dist/`, because `dist/` only contains generated copies. To confirm your source is
complete before building, check that `docs/screenshots/` contains PNG files and that `licenses/`
contains `INTER_OFL-1.1.txt` and `THIRD_PARTY_LICENSES.txt`.

Finally, in the browser: open `chrome://extensions`, click **Remove** on Spectra Capture, then **Load unpacked** and select the fresh `dist/` folder. Preferences are stored per extension in the browser, so use the **Reset** button in the popup if you also want default settings.

## Installing

Open a Chromium browser 116 or newer (Chrome, Edge, Brave, Vivaldi, Opera, Helium), go to its extensions page (for example `chrome://extensions`), turn on **Developer mode**, choose **Load unpacked** and select the `dist` folder. The full beginner guide is [INSTALL.txt](INSTALL.txt).

After loading, pin the extension from the toolbar/puzzle menu, open a normal `http://` or `https://` page, click the icon, choose a size and press **CAPTURE**. Your browser's "ask where to save" setting is respected, and a system notification confirms the save (turn this off anytime on the Settings tab).

### Supported pages

Any `http://` or `https://` page works, including:

- local development servers (`http://localhost:3000`, `http://127.0.0.1:8080`, …);
- addresses on your local network (`http://192.168.x.y:…`);
- staging and preview deployments behind HTTP or HTTPS.

Refused: browser internal pages (`chrome://`, `edge://`, `about:`, the New Tab page), extension pages, web-store pages and `file://` URLs. The extension reports this in the Console instead of changing anything on the tab.

## Project structure

Only folders are shown; the build output `dist/` is generated and git-ignored.

```text
spectra-capture/
├── assets/                  # bundled font files
├── brand/                   # original mark and mascot artwork
├── development/             # tests and fixtures — development only
│   └── tests/
│       ├── e2e/             # raw-CDP browser tests
│       ├── fixtures/        # local pages used by browser tests
│       ├── integration/     # manual browser checklist
│       ├── playwright/      # real-extension browser tests + screenshots
│       └── unit/            # Bun unit tests
├── dist/                    # generated extension — load this in the browser
├── docs/                    # guides, decisions and test records
│   ├── assets/              # README banner
│   └── screenshots/         # real screenshots of every screen
├── licenses/                # all third-party licence texts
├── public/                  # manifest and icons
│   └── icons/
├── scripts/                 # Bun build and validation
└── src/                     # extension source
    ├── background/          # service worker + shared job core
    ├── capture/             # debugger session, capture, download
    ├── help/                # guide page
    ├── i18n/                # all English UI text
    ├── offscreen/           # MV3 blob helper
    ├── pages/               # clipboard and annotation pages
    ├── popup/               # popup UI, dropdown, console, motion
    ├── settings/            # preferences and presets
    ├── shared/              # types, messages, errors, logging, storage
    ├── ui/                  # custom button and motion layers
    └── validation/          # dimensions, ratios, filenames
```

The root also contains the manifest-independent project files (README, INSTALL, LICENSE, NOTICE and
package.json). The release-zip notes are local-only and git-ignored.
The Inter font licence lives in `licenses/` alongside the third-party licences; the build copies
both licence texts into `dist/`.

## Documentation

| Document | What it covers |
| --- | --- |
| [INSTALL.txt](INSTALL.txt) | Step-by-step install |
| [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) | Supported browsers and limits |
| [docs/SECURITY.md](docs/SECURITY.md) | Permissions, trust boundaries, residual risks |
| [docs/TESTING.md](docs/TESTING.md) | Commands, results, tooling constraints, gaps |
| [docs/DESIGN.md](docs/DESIGN.md) | Palette, typography, controls, pages, motion, a11y |
| [docs/RESEARCH.md](docs/RESEARCH.md) | Dated research with sources |
| [docs/MAINTENANCE.md](docs/MAINTENANCE.md) | Release checklist — how to keep docs and screenshots in sync |

> **Playwright — yes or no?** Yes, for development: it loads the real unpacked extension in a browser to verify the UI, the popup→worker wiring and the guide, and to generate the screenshots in this README. It is **not** what the extension uses to capture screenshots — that is built into the browser via `chrome.debugger`. Playwright is a dev dependency only; nothing is shipped to users.

## Limitations

- **The debugger banner is unavoidable** and appears on every capture.
- **A moving page can leave a cut or blank edge.** Visible saves only the screen. Full page follows the page height, but a hover menu, an animation, a video, a lazy image or a page that grows during the capture can leave a blank or cut part. Turn on Load lazy images by scrolling, add a delay, or wait until the page is still. A page taller than the browser canvas is refused, never saved half done. A box that scrolls inside the page saves only its visible part.
- **`debugger` is a powerful permission.** Install only from a source you trust.
- **The limit is your machine and the browser's canvas.** The pixel budget follows the RAM the browser reports (about 12.5 million pixels per GB, with a 25 MP floor), capped by the browser's canvas at 32 767 px per side and 268 435 456 px in total. A picture above 40 MP, or above 40% of the budget, asks for confirmation. The GPU's texture cap only sizes the tiles, so a 6× capture at 1366 × 768 works on any GPU. Very large outputs still need memory and time: the largest measured case here is 267 MP, on an Intel Core i5-12400F, 32 GB DDR4 and a Radeon RX 6600 (8 GB).
- **A correction.** Earlier versions called 100 MP and 16 384 px per side fixed browser limits. That was wrong: they were assumptions, not limits. The only limits are your hardware and the browser's canvas. The menu now computes the real maximum for your machine and size. We are sorry for the wrong claim.
- **No local files or extension pages.** `file://` and `chrome-extension://` pages are refused with an
  explicit error before capture starts — the popup never quietly captures a different tab. Serve
  local HTML from `http://localhost` instead. This keeps the extension free of host permissions and
  file-system access.
- **Browser zoom is not part of the image.** A zoomed tab produces a capture at the chosen size and
  density. Zoom is normalised to 100% only for the duration of the capture and restored afterwards.
- **No touch/mobile emulation.** The page is rendered with `mobile: false`.
- **Element detection is heuristic.** The picker prefers semantic tags (links, buttons, images, media, tables, articles, sections, figures, list items, forms) and otherwise accepts reasonably sized blocks with a background, shadow or rounded corners. Results vary by site.
- **Clipboard and annotation open a tab.** They need a focused extension page; browsers do not let a service worker or offscreen document write images to the clipboard reliably.

## Licence and attribution

Copyright 2026 the Spectra Capture authors. Licensed under the [Apache License 2.0](LICENSE). The project was previously MIT; 0.6.0 relicenses the original work under Apache 2.0.

- [NOTICE](NOTICE) — required Apache 2.0 attribution.
- [licenses/THIRD_PARTY_LICENSES.txt](licenses/THIRD_PARTY_LICENSES.txt) — all dependencies, the Inter font (SIL OFL 1.1), and inspirations. No code was copied from React Bits (MIT + Commons Clause) or any other motion library; the motion layer is original plain CSS/TypeScript.

Apache 2.0 is permissive, adds an explicit patent grant, and has no copyleft. The SIL OFL 1.1 font licence is shipped alongside the font in every build.

## Made with AI

This extension was created entirely by AI assistants. **No human wrote any of the source code.** It is a fun experimental project shared as a trial — expect rough edges, and please do not treat it as production software. Issues and ideas are welcome, but the code is what it is: machine-written, reviewed and tested as carefully as possible, and released under Apache 2.0 for anyone who wants to play with it. `:)`

---

<div align="center">Built with Bun, plain TypeScript/CSS and a lot of curiosity.</div>
