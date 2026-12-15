<div align="center">

![Spectra Capture banner](docs/assets/banner.svg)

# Spectra Capture

**Screenshots at any viewport size, aspect ratio and pixel density — without DevTools or a high-resolution screen.**

[![version](https://img.shields.io/badge/version-0.10.0-1d1a16?style=flat-square)](package.json)
[![license](https://img.shields.io/badge/license-Apache--2.0-c2402b?style=flat-square)](LICENSE)
[![browsers](https://img.shields.io/badge/browsers-Chromium-23406b?style=flat-square)](docs/COMPATIBILITY.md)
[![made with AI](https://img.shields.io/badge/made%20with%20AI-6b4a10?style=flat-square)](#made-with-ai)

</div>

Spectra Capture is a free Chromium extension. It takes a screenshot of the page you are on, at the size and pixel density you pick. You can save the visible area, the full page, a dragged area or one element. The image is saved as PNG or JPEG on your computer. Nothing is sent over the network.

> **Made with AI, just for fun and trial.** Every line of code was written by AI assistants. See [Made with AI](#made-with-ai).

## Screenshots

| Size | Output | Guide | Editor |
| :--: | :--: | :--: | :--: |
| ![Size tab](docs/screenshots/popup-size.png) | ![Output tab](docs/screenshots/popup-output.png) | ![Guide](docs/screenshots/guide-hero.png) | ![Editor](docs/screenshots/annotate-editor.png) |

More screens of every page are in [docs/screenshots/](docs/screenshots/). They come from the real built extension.

## What it can do

- **Any size.** Pick a preset from a phone (390 × 844) up to 16K (16 384 px), or type your own width and height in CSS pixels. A **Monitor** preset uses your screen resolution.
- **Pixel density from 1× to 16×, plus a computed Max.** The Max row shows the highest density your machine and the browser's canvas can hold for that size. The picture is captured in tiles and stitched on your computer, so the limit is mostly your own hardware.
- **Four capture modes.** Visible area, full page, a dragged area, or one element. Area and Element use an animated overlay that never shows up in the image.
- **Aspect ratio lock and swap.** Lock a ratio while you type, or swap width and height in one click.
- **Keyboard shortcuts.** Alt+Shift+V for visible, Alt+Shift+F for full page, Alt+Shift+A for area (Alt+Shift+D on Windows) and Alt+Shift+E for an element. A fifth command, *Capture with the chosen mode*, ships unbound, because Chrome lets an extension suggest only four keys.
- **A full annotation editor.** Draw with ten tools, add text, blur or pixelate, stack layers, undo and zoom. Built-in styles and your own presets are included.
- **Files you control.** Choose the file name style or type your own start, pick a folder in Downloads (or ask every time), copy to the clipboard, or copy only. A live preview shows the next name.
- **A clear Console.** Every step and every problem is written in plain words.

## Install

1. Get the extension. Use the zip from the latest GitHub release, or build it from source (below).
2. Open a Chromium browser 116 or newer (Chrome, Edge, Brave, Vivaldi, Opera, Helium).
3. Go to the extensions page (for example `chrome://extensions`) and turn on **Developer mode**.
4. Click **Load unpacked** and select the `dist/` folder.
5. Open any `http://` or `https://` page, click the Spectra Capture icon, pick a size and press **CAPTURE**.

The beginner guide with more detail is [INSTALL.txt](INSTALL.txt).

`http://` and `https://` pages work, including `localhost` and local network addresses. Browser pages (`chrome://`), extension pages, web stores and `file://` pages are refused with a message in the Console.

## Build from source

You need [Bun](https://bun.com/) 1.2 or newer. Bun is the only runtime this project uses. There is no Node.js or npm step.

```sh
curl -fsSL https://bun.com/install | bash      # macOS and Linux
powershell -c "irm bun.sh/install.ps1|iex"     # Windows (PowerShell)
```

Then:

```sh
bun run build:user
```

This builds and checks the `dist/` folder. It needs no extra packages. You do not even have to run `bun install`.

To reset a build, delete only `dist/` and `node_modules/`, then build again. Never use a wildcard delete in the project folder: that would erase the source and docs.

## Develop and test

Playwright is a dev dependency. It is used only for browser tests and screenshots. It is never part of the extension.

```sh
bun install          # dev dependencies, including Playwright
bun run check        # typecheck, unit tests and build
bun run verify       # typecheck, unit tests, build and the Playwright suites
bun run e2e          # browser tests that need CHROME_PATH
bun run screenshots:pw   # regenerate every screenshot
```

All commands and test results are in [docs/TESTING.md](docs/TESTING.md). [docs/BUILDS.md](docs/BUILDS.md) explains the builds.

## Documentation

| Document | What it covers |
| --- | --- |
| [INSTALL.txt](INSTALL.txt) | Step-by-step install for beginners |
| [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) | Browsers and real limits |
| [docs/SECURITY.md](docs/SECURITY.md) | Permissions, trust boundaries and risks |
| [docs/DESIGN.md](docs/DESIGN.md) | Look, controls, pages and motion |
| [docs/TESTING.md](docs/TESTING.md) | Commands, results and test records |
| [docs/BUILDS.md](docs/BUILDS.md) | How the build works |
| [docs/MAINTENANCE.md](docs/MAINTENANCE.md) | Release checklist |
| [docs/RESEARCH.md](docs/RESEARCH.md) | Dated research with sources |

## Limits to know

- The browser shows a **debugging banner** on every capture.
- A moving page can leave a cut or blank part. A hover menu, video, animation or lazy image can change while the capture runs. Turn on *Load lazy images by scrolling*, add a delay, or wait until the page is still.
- **The limit is your machine.** The pixel budget comes from the RAM the browser reports, capped by the browser's canvas (32 767 px per side, 268 MP in total). Very large pictures need time and memory.
- The `debugger` permission is powerful. Install only from a source you trust.
- Capture uses a virtual viewport at 100% zoom. It does not copy your browser zoom, and it does not emulate touch.

More detail is in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Licence

Copyright 2026 the Spectra Capture authors. Licensed under the [Apache License 2.0](LICENSE). The project was MIT before 0.6.0. See [NOTICE](NOTICE) and [licenses/THIRD_PARTY_LICENSES.txt](licenses/THIRD_PARTY_LICENSES.txt).

## Made with AI

This extension was created entirely by AI assistants. **No human wrote any of the source code.** It is a fun experiment shared as a trial. Expect rough edges, and do not treat it as production software. Issues and ideas are welcome. It is released under Apache 2.0 for anyone who wants to play with it. `:)`

---

<div align="center">Built with Bun, plain TypeScript/CSS and a lot of curiosity.</div>
