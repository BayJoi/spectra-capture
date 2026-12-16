# Install Spectra Capture 1.0.0

Spectra Capture is a free extension for Chromium browsers: Chrome, Edge, Brave,
Vivaldi, Opera and Helium, version 116 or newer. It saves a picture of the page
you are on at the size and density you choose. It runs locally. No picture,
page or setting is sent over the network.

This project was written entirely by AI assistants. It is a trial shared as a
fun experiment.

## Two ways to install

### 1. Release zip (recommended, no tools)

1. Open the project's GitHub Releases page.
2. Download the zip on the newest release and unzip it. It holds one folder:
   `dist/`.
3. Go to [Load it in your browser](#load-it-in-your-browser).

No Bun, no coding tools and no extra downloads are needed for this route.

### 2. Build from source

You only need [Bun](https://bun.com/) 1.2 or newer. There is no Node.js or npm
step in this project.

Check that Bun works:

```sh
bun --version
```

Install Bun if needed:

- macOS and Linux: `curl -fsSL https://bun.com/install | bash`
  (Linux also needs `unzip`; kernel 5.6 or newer is recommended).
- Windows (PowerShell): `powershell -c "irm bun.sh/install.ps1|iex"`
  (Windows 10 version 1809 or newer).
- If `bun` is not found, add `~/.bun/bin` on macOS/Linux or
  `%USERPROFILE%\.bun\bin` on Windows to your PATH and restart the terminal.

Portable Bun needs no installer or administrator rights. Download a zip from
https://github.com/oven-sh/bun/releases, extract it and call the binary
directly.

Then, in the project folder (the folder with `package.json`):

```sh
git clone <repository URL> spectra-capture
cd spectra-capture
bun run build:user
```

`bun run build:user` creates and checks `dist/`. It needs no `bun install` and
no Playwright.

| Command | What it does |
| --- | --- |
| `bun run build:user` | Build and check `dist/` (default, no dependencies) |
| `bun run build` | Build and check `dist/` via the development scripts |
| `bun run check` | Type check and unit tests |
| `bun run e2e` | Browser tests (needs Playwright and Chromium) |

## Load it in your browser

1. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
   - Vivaldi: `vivaldi://extensions`
   - Opera: `opera://extensions`
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder from inside the
   unzipped release or your build.
4. Pin Spectra Capture from the extensions menu if you want quick access.

After you change source code, run `bun run build:user` again, then click the
reload button for the extension on the extensions page.

## First capture

1. Open any `http://` or `https://` page, including `localhost`, `127.0.0.1`
   and local network addresses.
2. Click the Spectra Capture icon.
3. Choose a size. You can use a preset, type width and height in CSS pixels,
   or use the Monitor preset for your screen. The size fields accept up to
   65 535 CSS pixels per side.
4. Choose a capture mode: Visible, Full page, Area or Element, and a density.
   The density list has common half-step steps and marks the highest density
   Chrome can draw for that size as **Max**. There is no fixed 16× ceiling.
5. Press **CAPTURE**.
6. A debugging banner appears for a moment. Leave it alone.
7. Unless **Ask where to save** is off, choose where to save. A notification
   confirms the save unless notifications are off.

Browser pages (`chrome://`, the New Tab page), extension pages, web stores and
`file://` pages cannot be captured. They are refused at once with a message in
the Console.

## What sets the limits

The extension reads your hardware locally to choose safe limits:

- RAM comes from the exact system total when available, then from the
  browser's estimate, then from an 8 GB fallback.
- CPU threads come from the system CPU details when available, then from the
  browser's reported thread count, then from a 4-thread fallback.
- GPU maximum texture side comes from one short WebGL check during capture.
  The GPU only sets the tile size, never the picture size.

The outer picture limits are fixed by Chromium's canvas: 65 535 pixels per
side and 268 435 456 pixels in total. Inside them, hardware sets what is
practical. The GPU limits one screenshot, so it only sets the tile size. A
pixel budget follows your RAM, and tile size steps down on low-RAM or
low-thread machines: 4 MP tiles on 2 GB RAM, then 12, 16 or 24 MP. A large
picture is taken in tiles and stitched on your computer.

**Max PNG size (slow)** is an optional checkbox. For PNG only it ignores the
RAM budget and the 268 MP canvas area and streams the picture in bands to a
temporary file, up to 65 535 × 65 535 pixels. It still accepts at most 65 535
CSS pixels per side. A 2 GB machine uses 4 MP tiles and 8 MP bands, so a huge
PNG is very slow but does not need a full-size canvas in memory. A streaming
PNG can only be saved as a file: turn off Annotate and Copy to clipboard for
it.

**Squoosh compression** is an optional checkbox. It uses bundled, local
Squoosh codecs: OxiPNG makes a PNG smaller without quality loss, and MozJPEG
writes a smaller progressive JPEG at your chosen quality. It works up to
64 MP and is skipped for streaming PNGs. If a codec fails, the standard
encoder is used. No code or data is downloaded at run time.

A picture above 40 megapixels, or above 40% of the budget, asks for a second
press of **CAPTURE**. Area and Element picks count as that confirmation,
because the popup has closed by pick time. The hard canvas and budget limits
still apply. Area and Element density menus use the current viewport as the
upper bound; an element pick is kept to the visible viewport.

Above 3× the page is rendered as a real high-density screen, so a page that
serves different images by density may show a different one.

## If something goes wrong

- **Capture does not start:** the page must be `http://` or `https://`. Switch
  to a supported tab and try again.
- **"Another debugger is open":** close DevTools on that tab and try again.
- **"A browser policy blocks this":** your organisation restricts debugging.
- **Nothing seems to happen:** open page 4, **Console**, to see what was
  reported.
- **A large capture is slow or runs out of memory:** choose a smaller size or
  density, or lower the tile size by using a machine with more RAM. The Output
  receipt shows the estimated size and the limit that applied.

More detail is in [INSTALL.txt](INSTALL.txt), [README.md](README.md) and
[docs/COMPATIBILITY.md](docs/COMPATIBILITY.md). Security and permission details
are in [docs/SECURITY.md](docs/SECURITY.md).
