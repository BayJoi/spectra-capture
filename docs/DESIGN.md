# Design

Spectra Capture is a 380 × 600 CSS pixel popup plus a guide page. This file records the visual choices and the reasons for them. The research behind them is in `RESEARCH.md`, sections 5 and 6.

## Look

The look is Japanese-inspired and restrained. Space is planned, not left over. Every page has a fixed height and a measured fit, so empty areas are on purpose.

The palette is washi (paper) and sumi (ink). Vermilion (shu) is the one warm accent: the active tab seal, the progress bar, the capture button's shadow. Indigo (aizome) marks selection and focus only. A shoji-style lattice sits behind the page at 4–5% opacity. Tabs are numbered like small seals.

Every corner is square (`border-radius: 0`, enforced by a test). Controls have a 2 px ink border and a hard offset shadow with no blur. A pressed control sinks into its shadow. Controls have no gradients. The only moving background is the calm shader behind the popup, and it stops when motion is off.

## Type

One typeface is bundled: Inter 4.001. It is variable, weight 100–900, in one 48 KB WOFF2 file (Latin subset). Three weights are used: Light (300) for hints, Medium (500) for body text, Bold (700) for emphasis such as the title and the capture button. Uppercase labels use wide letter spacing.

The emergency fallback is a system sans-serif stack. There is no font-check Console entry, because the font is bundled and loads without a message. See `assets/fonts/README.md`.

Arrows and the swap icon are SVG, because they are outside the font's Latin subset. A unit test checks every non-ASCII character in visible text against that subset.

## Controls

Every button is a native `<button>`. Keyboard activation, focus, disabled state and assistive-technology semantics come from the browser. The custom layer in `src/ui/button.ts` adds `ui-btn` classes, an icon slot and a press plate. If CSS fails, the native button still works.

The popup and the guide share one button language: primary, ghost, icon, tab, toggle and dropdown variants.

## Pages

The four tabs are numbered like hanko seals. The active page's number is a vermilion seal. The selected **tab card** has its own `--tab-active` background wash, a clearly visible warm tint. The generic selection tints were too pale. There is no transform on hover: fractional-pixel magnetic tracking blurred labels, so it was removed from the motion layer.

1. **Size**: presets, width and height with the swap button, aspect ratio, and a viewfinder. The preset list has a Display group with a dynamic **Monitor** entry: the screen resolution detected from `window.screen` on open, at 1×. Devices, Resolutions and saved sizes sit beside it. Monitor is an ordinary `SizePreset`, so selection, syncing, density gating and validation need no special cases. The width and height fields step by 1 px with Up/Down (Shift steps 10), by 100 with PageUp/PageDown, and go to the limits with Home/End. Focusing a field selects its value. Pasting `1920x1080` or `1920x1080@2` fills both fields and the density in one step. The viewfinder is a framed card with its own hard shadow and a clear gap above the footer separator, so it reads as a separate preview.
2. **Output**: Visible, Full page, Area or Element, density, format, JPEG quality, **Element padding**, Load lazy images, a receipt with the exact output, and the settings buttons. The padding list offers 0, 4, 8, 12, 16, 24 and 32 px. The worker checks the stored value again to 0–64 before the overlay uses it.
3. **Settings**: three short groups behind a 32 px sub-tab strip (**Capture**, **Files**, **Keys**), so no option hides in one long page. Each group scrolls on its own only when it is long. All rows are the same styled `tool-row`.
   - **Capture** holds the delay, hide sticky elements with an indented **After the first screen** switch, **Ask where to save**, clipboard copy with indented **Copy only** and **Choose the format in the editor** switches, annotate, **Save notifications** and **Picker timeout**.
   - **Files** holds the naming style, **Start with**, **Save in a folder** and the live preview.
   - **Keys** holds the shortcut list and its button.

   A sub-option lives in a `tool-group`. Its `tool-sub` row folds from `1fr` to `0fr` in `grid-template-rows` (0.42 s, `--ease`) while the parent switch is off, and unfolds when it is on. The sub-row keeps a vermilion tick on a quiet ink rail. A sub-option keeps its value while its parent is off, but it is disabled and only applied when the parent is on. A preference is never silently ignored. **Start with** is never disabled: typing in it selects **My own start**, so the field always means something.

   The save prompt and notifications are on by default; the worker reads both. The picker timeout is off by default. Only a stored `false` turns the save prompt off, so preferences saved before the field existed keep asking.

   Picker motion follows the main Motion switch and reduced motion. The injected highlight uses the same fixed light palette on every page.
4. **Console**: every step and problem in plain words, with Copy and Clear. The number on its tab counts warnings and errors. A line repeated within 3 s folds into one row with a `×N` chip (Copy shows `(×N)` too), so a stuck step cannot bury the line that explains a problem.

The masthead keeps only the wordmark and the HELP action, hard right. An earlier status plate in the middle read as clutter in a tool this small, so the space stays quiet. The capture button stays at the bottom of every page. No pop-up messages are used; problems go to the Console.

## Annotation editor

`annotate.html` opens as a focused tab when **Annotate before saving** is on. Marks are small shape objects (a path, line, box or text with geometry and a shared `Style`), not full-canvas snapshots. Undo and redo stay cheap even for 8K captures.

Saving uses the chosen export format. When **Choose the format in the editor** is on, PNG or JPEG and a JPEG quality are picked in the header. **Copy only** turns the primary button into **Copy**, writes the clipboard and no file, and always re-encodes to PNG.

On the Settings page, the **file name** group shows a live preview line, so a style, prefix or folder is visible before the next capture. The **keyboard shortcuts** list is built from `chrome.commands.getAll()`. Each row shows the key the browser has registered, and a change opens the browser's own shortcut page.

### Inspector and undo

The right inspector has two modes, like Photoshop's Options bar and Properties panel, or Krita's Tool Options docker. In **tool mode** it shows the active tool's remembered options. Each tool has its own `toolDefaults`, saved and restored on switch. In **selection mode** it edits the selected marks.

Controls are gated per tool: arrowheads only for line and arrow, dim only for rect and ellipse, fill, dash and blend only when a rect or ellipse is not in the Overlay look, text typography and shadow only for text. A finished line, arrow, box, blur, pixelate or text mark selects itself and returns to Select by default. The footer's One-shot tools switch turns that off.

Selection is a `Set<number>` with click, Ctrl-click and Shift-click, plus Select All, Deselect and Invert. Values that differ across a multi-selection show as "Mixed". One style patch goes to every selected mark as one undo step. Every control uses a preview/commit/cancel transaction: `input` redraws a draft without touching history, release commits one undo step, and Escape restores the original. Undo entries are `{ shapes, toolDefaults }` snapshots, so a style change made with nothing selected is undoable and redoable like a mark edit.

### Layers and blending

Layers are flat, one per mark. Each has visibility, lock, blend and z-order. There are select-all, deselect and invert buttons. A row shows a drag grip, a stroke-colour chip, the tool kind and a stable name. Dragging a row or pressing Alt+Up/Down moves the selected block. The top visual row is the last painted mark.

Blend modes use a cropped, transparent offscreen buffer per non-Normal mark, so `globalCompositeOperation` affects only that mark and never erases the screenshot. Highlights are the deliberate exception: they blend in place with Difference by default, so the marker mixes with the screenshot and earlier marks instead of being flattened onto transparency. Pen and Text default to Normal but can blend. Eraser, Blur and Pixelate stay Normal.

### Shapes, text and marks

The picker's vermilion corner brackets and square handles mark the selected shape. They are a DOM overlay in percentages, so they never bake into the PNG. The handles have their own pointer listeners and start a resize only after a few pixels of movement. A small text mark can then still be tapped, twice, to open its editor. Freehand strokes show no frame while drawing.

Path and line hit-testing uses segment distance, so overlapping highlights and lines select precisely. Text selection follows the measured glyph ink. A face whose ascenders rise above the em box still gets its frame, handles, hit area and size badge around the letters. A corner drag scales the type from the ink box captured on press and holds the opposite corner in place.

Arrows offer six head styles at both ends with an adjustable size. Text has an independent drop shadow: five presets, X/Y offset, blur, opacity and colour, with a live preview while you edit. A preset applies all its fields as one undo step. Text defaults to paper-white type over a hard vermilion shadow, and its size range goes up to 2400 px.

Rect and Ellipse default to the picker's **Overlay** look: the accent frame, four corner brackets and hard ink shadow, painted with the mark's colour, width and opacity. The frame and the veil are separate choices. `dim` (0–1) and `dimTarget` decide whether the capture is dimmed around the shape, inside it, or not at all. The veil is no longer tied to the mark's opacity. Both looks can dim; the default 0.34 outside matches the picker. **Normal** keeps any dim setting and adds the plain stroke or fill shape with dash and blend.

Dimmed marks paint in place, not through the isolated blend buffer, because an outside veil spans the whole capture. Their repaint bounds include the shadow and the bracket ring, so a drag leaves no stale pixels.

### Presets

Presets are named `Partial<Style>` patches for one tool. Forty built-in looks cover every drawing tool: pen, line and arrow, box, highlight, text, blur and pixelate. The eraser has none, because it paints the capture back instead of adding a look.

The built-in looks live in code in the Spectra palette. A user preset is taken from the current style, checked field by field (`sanitizeStyle` accepts only known fields, fixed members and ranged numbers) and stored in `chrome.storage.local` under `annotatePresets`. A reload or a second editor tab sees it with no network call. Both kinds apply through `applyStylePatch`, the same one-undo-step path as the shadow presets, and their sizes scale with `contentScale`, like the remembered defaults.

### Painting and the blur cache

A style commit repaints only the union of the marks' before and after bounds, and does so at once. Save, the eyedropper and export therefore never read a stale frame. Only a change to the shared veil repaints everything: a mark entering or leaving a dim, a change of direction, or a different strongest amount. A preset that leaves the veil alone stays partial, and a preset applied with nothing selected paints nothing.

Dimmed and overlay marks draw in a second pass. It draws one even-odd veil with a hole per outside-dim mark, and fills interiors per inside-dim mark at the strongest amount, so several spotlights never stack their dimming. Then the frames draw. The layer list is rebuilt only when a row's name, colour, visibility, lock or blend really changed.

Blur and Pixelate draw again from a pristine offscreen copy, clipped to the live region at the chosen opacity. A blur's filtered pixels are cached per mark, keyed by box and radius, and reused until either changes. While a mark is dragged or resized, the previous result is offset or scaled so the gesture stays smooth, and the exact blur is rebuilt when the gesture ends. Without that cache, every repaint of a blur mark blurred several megapixels again, which made heavy blur presets and drags hitch.

Effects sample the canvas they paint on. `paintRegion` paints marks from bottom to top, so the scene beneath an effect is already there. This removed the full-resolution copy on every frame that made blur and pixelate drags slow on 4K and 8K captures. An effect paints only the part of its mark inside the capture. That clipped rectangle is both the sample and the destination, so a mark dragged past an edge stays under its frame instead of stretching along the edge.

An 8K gesture still has to composite the full-size canvas layer, so Blur also previews at display resolution. When the mark starts to move or resize, or its radius is scrubbed, the scene below is copied once into a screen-sized surface. The mark is filtered on a small scratch surface (240 000 pixels at most) and scaled back. The marks above are composited at that size, and the capture is hidden, so the compositor blends only screen-sized pixels. On release, the preview is removed, the capture shows, and the exact full-resolution blur paints once. The gesture never touches the 8K canvas.

A radius scrub uses the same preview. Arrow keys on a slider commit 350 ms after the last press, not on every key. On a 7680 × 4320 capture with canvas acceleration off, the slowest scrub frame fell from 217 ms to 33 ms. The exact blur on release is one full-resolution frame.

### Rulers, snapping and strokes

Rulers are 18 px strips in the margin just outside the capture edges, so they never cover the capture. Rulers and snapping share one footer toggle. The snap distance is a screen distance (7 px), like the 8 px hairline pick tolerance, so both behave the same at any zoom. A snap draws a vermilion guide line that disappears when the gesture ends. Below 820 px the footer drops the roomier toggles, but Guides keeps its label, so the rulers always have a switch on a narrow window.

By default, a pen, highlight or erase stroke continues the last mark of the same tool and style (**Merge strokes**). An eraser stroke that covered no mark is discarded before it becomes a layer. New marks start in the vermilion accent, and the active tool uses the accent instead of the indigo selection colour.

Two details keep the cache cheap. Large areas are filtered at 1/2–1/4 resolution and scaled back. A blur has no fine detail, so this looks the same and costs up to 16× less. That makes the first click on Soft or Heavy blur fast even without canvas acceleration. The cache is also bounded: at most two entries and 80 MB of pixels. It keeps a full-resolution copy only below 40 MB; otherwise the reduced copy is drawn scaled. Eviction removes the least recently drawn entry. Pixels are released at once when a mark is deleted, cleared or undone, or its entry is replaced.

### Colour, sliders and toolbar

Fill can be empty (`null` means no fill), so clearing and re-applying a colour works. The colour input is fully custom: one shared popover with a saturation/brightness field, hue strip, hex field with alpha, 24 swatches, eight saved recent colours, an eyedropper and a No-fill action. Selected swatches use an inset double ring and a check, not an outside outline.

Every control is square with a hard shadow and no native browser UI. Every size is a slider: a transparent native range sits over a painted rail with notches, a filled track and a square thumb. Pointer mapping and keyboard behaviour stay native; only the look is custom. The painted fill and thumb sit on a unitless ratio over the native thumb's own travel. The fill has no width transition, so the thumb stays under the pointer during a fast scrub.

The toolbar splits into **Tools** (select, pen, line, arrow, boxes, highlight, text, eraser) and **Effects** (blur, pixelate). Choosing a tool from the keyboard switches to its tab. A dim scrub on an 8K capture composites a display-resolution preview (layers below, veil mask, layers above) and repaints the capture once on commit. The amount slider then tracks the pointer instead of repainting 33 megapixels per frame.

Text alignment works inside the block. The clicked point anchors it: left starts there, centre is centred on it, right ends there. Several lines align within the block's widest line, not each line around the point. The inline editor opens on that block too, so a centre or right line is edited where the canvas paints it. Text entry ends on Esc, Ctrl/Cmd+Enter or a click away. Esc commits instead of discarding, and undo removes the mark. Freehand strokes use coalesced pointer samples, so fast movement stays smooth. Shift snaps lines and arrows to 45° and boxes to squares or circles. Sizes scale with the capture and reach 120 px for strokes, 2400 px for text and 300 px for the eraser.

The canvas opens fitted to the stage, with a Fit / 100% / zoom cluster. Marks are drawn in image pixels, so 1:1 inspection stays accurate. The worker handoff is one single-use IndexedDB record per slot, so large captures are not limited by the 10 MB `storage.session` quota, and Annotate and Copy can both run.

### Preview resolution

The footer's **Preview** menu paints the editor at Full, 1/2, 1/3, 1/4 or a custom percentage (20–100%) of the capture. Like a video editor playing back at lower resolution, every repaint costs that much less, so a 4K or 8K capture stays smooth on older hardware.

Only the on-screen canvas changes size. The capture, the marks and the undo history are untouched. The footer shows the reduction next to the capture size. The choice is stored under its own key, `editorPreview`, so the popup's preferences are never involved, and it is restored in the next editor tab. A capture above 32 MP opens at 1/2 when the stored choice is Full, so the first paint does not freeze the tab. The menu then shows the 1/2 choice. Save and Copy still write every pixel.

Measured on a 3840 × 2160 capture in headless Chromium with a software canvas: a full repaint took 56–64 ms at Full, 15 ms at 1/2 and 5.5 ms at 1/4. One drag frame of a mark covering about a third of the frame took 55, 15 and 5 ms. That is about 18 frames a second at Full against 60 at 1/2, so the menu is the difference between a sticky and a smooth drag on a big capture.

**Save and Copy always render the full image.** `exportSurface()` builds a separate canvas at the capture size and calls `paintRegion(octx, null, 1)` on it. `paintRegion` publishes the scale it paints at in `paintScale`. Blur, pixelate and eraser sampling read that, never `previewScale`. Reading a full-size export through the preview divisor sampled an area a quarter of the way from the origin and stretched it into the mark. The 1/4 effect check in `docs/TESTING.md` now pins this. A cached blur also records the scale it was filtered at, so a full-size export cannot reuse a preview's pixels. A custom percentage is its own divisor (100/percent). A stored value that this extension did not write falls back to Full.

## Dropdowns

The popup's dropdowns are a button and an animated list over a hidden native `<select>`, so the select keeps the value. Every list is a `listbox` linked by `aria-controls` and named by the same `aria-labelledby` as its trigger. Group titles are `presentation`. The button carries `aria-activedescendant` for the highlighted option, so a screen reader names both the list and the row while focus stays on the trigger.

Popup keyboard: Arrow Down/Up opens a closed trigger. Enter or Space opens it through the button's own click. When it is open, Up/Down move the highlight and skip disabled rows. Home/End jump to the first and last selectable rows. Enter or Space choose the highlighted option. Escape closes and returns focus to the trigger. Tab closes the list and moves on. Choosing writes the hidden select and fires its `change`.

### Colour picker

The colour picker popover is a `dialog` named by its title, which reads the field it edits ("Shadow colour"). A colour well opens it with Enter or Space, and focus lands on the saturation/brightness field.

Tab then reaches the hue strip (a slider with `aria-valuenow`), the hex field, the eyedropper, each swatch grid, No fill, Done and Close. Tab from the last control wraps to the first, so focus cannot leave the open popover. The saturation/brightness field is a `role=application` control, so arrow keys reach it. It speaks its value through a polite live region that is also its `aria-describedby`: "Saturation 45 percent, brightness 80 percent, colour #7a3f10". The text is set only while the field has focus, so a mouse drag does not fire a live-region update on every frame. It clears when focus leaves.

Each swatch grid is one Tab stop. Inside it, arrows move by one, eight (a row), or to the ends with Home/End, and focus carries the Tab stop with it. Arrows change the colour (Shift for a larger step; Page Up/Down on the hue strip). Enter on either colour field accepts and closes. Escape closes without accepting and returns focus to the well. Enter on a button stays that button's own key, so a swatch chooses its colour and Close cancels.

### Editor menus

The annotation editor has no native select. Its three menus (Blend, Font, Preview) are a `Dropdown` record: button, panel, the element that lists the rows, a max height and a close delay. They are registered in one `dropdowns` array. `openDropdown()` closes the others, unhides, places, sets `aria-expanded` and adds the `is-open` class on the next frame. `closeDropdown()` clears the flag, runs the menu's close hook, removes the class, clears `aria-activedescendant` and hides the panel after its delay. Click-away, scrolling and Escape loop over that array, so the three menus share one behaviour. Each keeps only its own part: the blend and font hover previews, the font list and search, the preview highlight.

The panel, group labels, options and reveal live in one shared `ui/dropdown.css`, loaded by the popup and the editor. The editor's menus keep their own ids and triggers but use the same panel and option rules: an indigo-bordered trigger with a turning chevron, a clip reveal, options dealt in one by one, a hover rail with a vermilion marker, and an active row in the accent ink. Every menu in the extension opens and highlights the same way, with one place to change it. The editor's menus are portalled to the page body and placed against the viewport, so the scrolling inspector cannot clip them and a later control cannot paint over an open list. A closing menu stops taking pointer events.

Mouse: a click opens or closes the list. A click on an item chooses it. A click outside closes it. Scrolling inside the list scrolls only the list. Hover only highlights and previews.

Keyboard is the same for all three editor menus. **Up/Down** move the highlight, or open a closed Blend or Font trigger. Preview steps the applied choice instead, like the select it replaced. **Home/End** jump to the first and last option. **Enter** applies the highlighted one. **Escape** closes without applying and puts focus back on the trigger. The font menu puts the caret in its search field, so it answers the same keys there. Moving the highlight runs the same preview as hover, and a row applies only on Enter or a click.

### Font menu

The Font menu has a search field and a larger sample line. Each row keeps its name in the UI face and carries a measured "Aa" sample in its own family, scaled down when a display or script face would overflow. The family rows are the only scrolling part: the search and sample are fixed above them, so no row shows behind either. Only rows near the viewport paint their family. Hovering a row shows the same vermilion hover rail the popup uses.

The menu lists installed families through Chrome's `fontSettings` API on open (the manifest declares that permission), with the Local Font Access API as a fallback. When neither is available, the curated system list still previews by family name and the panel says so. Hovering a row previews it on the selected text; leaving restores the previous face. A preview repaint keeps every box painted since the last full repaint, so hovering a wide face after a narrow one, or scrubbing a slider up and back down, cannot leave the earlier frame around the mark. The BLEND menu previews the same way for every tool that offers it.

The list scrolls only itself and follows its button on resize or scroll.

## Capture behaviour and zoom

The page tab always wins. A local file reports `LOCAL_FILE`, an extension page reports `EXTENSION_PAGE`, and a known browser-store page is refused as `RESTRICTED_URL`, rather than capturing another tab. File access is not requested on purpose; the guide points at a localhost server.

Browser zoom is outside the emulation model: width, height and density are chosen explicitly. A zoomed tab shows a warning. The capture sets zoom to 100% only for its duration and restores the visitor's own zoom through the cleanup stack. The optional lazy-image scroll pass runs in Full page mode only. It triggers viewport-dependent content, waits for images in flight, then restores the original scroll position, so the page is left as it was.

### Density and tiling

Density is not a fixed list with a ceiling. `DPR_LADDER` gives the menu its common half-step choices, and `maxDprFor()` adds one computed row: the largest half-step that fits the canvas side limits and the machine's pixel budget. That row is marked **Max** in the menu. The budget is `min(268 435 456, max(25 M, RAM in GB × 12.5 M))`. A small laptop refuses what a desktop accepts, and the same 1366 × 768 reaches 6× on both. With **Max PNG size (slow)** on for PNG, `capsForFormat()` raises only the PNG gate to `STREAM_MAX_PIXELS = 65 535² = 4 294 836 225` px; confirmation still uses the original machine budget.

The popup reads RAM once (`src/shared/hardware.ts`) for the density budget. The worker reads RAM and CPU threads once for the pixel and tile budget: RAM from `chrome.system.memory` with `navigator.deviceMemory` and 8 GB fallbacks, CPU threads from `chrome.system.cpu` with `navigator.hardwareConcurrency` and 4 fallbacks. The capture backend probes the page's GPU `MAX_TEXTURE_SIZE` through one short WebGL context. Tile size also follows RAM and CPU threads (4 MP up to 2 GB, then 12, 16 or 24 MP), so low-end machines draw lighter tiles; streaming bands are 8, 16 or 32 MP. Chromium fixes the outer canvas limits at `kMaxSkiaDim = 65535` px per side and `kMaxCanvasArea = 32768 * 8192 = 268 435 456` px; hardware changes the GPU texture cap and the practical RAM budget inside them.

The menu and the worker use the same `assessOutput()`. The popup passes its own caps, so the two never disagree about a size. The size fields accept up to 65 535 px per side at 1×, the canvas side limit. `MAX_DPR` (128) is only an input safety ceiling: `maxDprFor()` computes the real maximum from the canvas and the budget, so 390 × 844 reaches 28.5× on the test machine.

`limitReason()` names which limit stopped a size: `side` (65 535 px per side), `area` (the 268.4 MP browser canvas) or `memory` (the RAM-based budget below the canvas cap). `renderDensity()` shows the highest density that fits, and `en.ui.densityAdjusted` explains the change. A disabled density row carries the rejection reason as its `title`. When no density fits, the whole list is greyed out and `en.ui.densityNone` says the size is too large at every density. A refused capture names the limit and the density that fits, not a fixed number.

#### Remembered Full-page height

Full page has no height to type. Its density list, warning and request check use the height the worker measured on the last Full-page capture of that tab. `src/shared/page-height.ts` stores a tab id, a width, a height and the page's URL without its `#` fragment, in session storage. It stores no title or page content.

The URL is stored because the popup can be closed while the tab moves on. On open, the record is used only when the tab's current document URL matches it, so a height measured on page A is never applied to page B. Document height depends on width, so the width is stored too and the record is used only when the form's width matches. A record from another width is ignored but left stale, not deleted. The menu falls back to `LIMITS.fullPageEstimateHeight` (6000 px) until a capture at the new width measures the page again. Switching back to the old width uses the old record.

These cases make a record stop applying:

- **The tab loads a new document while the popup is open.** The popup listens to `chrome.tabs.onUpdated` for its tab and drops the height (and deletes the record) at once when the URL before the `#` differs. A hash change reports `loading` too, so the status is not the test: a URL that differs only after the `#` is the same document and keeps its height. The listener runs only while the popup is open.
- **The page at open is a different one.** The record holds the document URL, so a popup that opens on another page in the same tab ignores it and uses the estimate. This is the guard for the closed popup: a page load with no popup open was not seen, so it is caught by comparing the stored URL with the tab's URL at open. If the tab is back on the measured page, its record applies again.
- **Another record replaces it.** Storage holds one record, so a capture on another tab, at another width or on another page replaces it.

A page that grows in place (a new section, a lazy list) sends no tab event. Its record is not dropped and stays until the next capture replaces it. There is no age limit. A **reload of the same URL drops the record while the popup is open**: the URL does not change, so the popup treats a `loading` update with no new document URL, or the same URL again, as a reload and forgets the height. A reload can fetch a different page (a login state, a server change, a cache miss), and the measured height would then be wrong. One case stays open: a reload while the popup is closed leaves the URL unchanged, so the next popup cannot tell it apart and the record still applies. That capture always measures the real page, so a stale record never changes the picture, only the menu shown before it.

The estimate is used before the first capture, on a width change, and on any page other than the one the record names. `allowedDprs()`, `highestDpr()`, `densityChoices()` and `validateRequest()` all take that height as an optional argument, so the menu and the gate never use different heights.

#### Tiles, progress and limits

A rectangle is captured by `captureTiledRect()`. `tilePlan()` splits it into columns and rows that fit both the probed `MAX_TEXTURE_SIZE` and the machine's tile budget (4–24 MP by RAM and CPU threads). Each tile is a document clip at `scale: 1`. The tiles are drawn into one `OffscreenCanvas` at their own offsets. The probe runs once per capture through a fixed expression and falls back to 16384. A single screenshot is used only when the whole picture fits 64 MP and the side cap. Everything else is a grid, so the GPU never sets the result size.

A PNG that passes the output gate but is above the machine's normal pixel budget or above 268 435 456 px uses `captureStreamedPng()` instead. It captures tiles band by band and feeds each band into `PngStreamEncoder`, which writes Up-filtered rows through native `CompressionStream("deflate")` as PNG IDAT chunks into an OPFS temp file. Memory is bounded by one band and one tile; the file is opened as an offscreen blob URL for `chrome.downloads` and removed afterwards. The streamed path refuses Annotate and Copy (`TOO_LARGE`, `STREAM_TOOLS`).

The normal canvas is checked against 65 535 px per side and 268 435 456 px before it is created. After drawing it is sampled for a blank result, and its encoded bytes are checked for zero length. The streaming path checks the PNG IHDR dimensions against the requested output and checks tile row counts; a mismatch becomes `IMAGE_INVALID` and removes the temp file. Any failure becomes `IMAGE_INVALID` instead of a silent empty file.

With **Squoosh compression** on, a JPEG up to 64 MP is encoded by MozJPEG from `getImageData()` RGBA as a progressive JPEG, and a non-streaming PNG up to 64 MP is recompressed by OxiPNG; the smaller PNG is kept and any codec failure falls back to the standard encoder. Streaming PNGs skip Squoosh.

Visible mode may tile only at the top of the page. Tiles are document clips, so fixed content would move between them. It scrolls to the top, registers a cleanup step that restores the scroll position, then captures. Full page keeps its "after the first screen" behaviour by making the first row exactly one screen tall.

Progress is reported per tile (`tile 3 of 18`). The normal capture timeout grows with the pixel count up to 240 s. The streaming timeout is `max(600 s, 60 s + 30 s per megapixel)`, capped at 24 h, so a 4.29 GP PNG can run as long as it needs. The worker keeps itself alive with a 20 s `getPlatformInfo` call while a job runs.

#### Hover

Hover is part of the capture, not just a UI effect. For Area and Element, the picker marks the CSS `:hover` chain present when the selection began, plus a chain seen held just before the drag. The debugger applies that state again with `CSS.forcePseudoState` after the picker is gone. Visible and Full page mark whatever is hovered when capture starts, which makes the delay useful for hover menus. The state is never written into the page's styles: markers are attributes, and the forced pseudo-class lasts only while the debugger is attached. Cleanup clears hover before restoring the emulated viewport, because restoring metrics first can leave stale hover styles in Chromium's cached style tree. The limit is honest: JavaScript menus that open on pointer events, not CSS `:hover`, still need the delay.

## Motion

Motion is short, purposeful and layered. The base layer slides pages, flashes the viewfinder when the ratio changes, deals dropdown options in sequence and resolves the status line from random characters. The extra layer in `src/ui/motion-extra.ts` adds spotlight cards, staggered section reveals, a hero entrance, a scanning viewfinder line, breathing corner marks, a shimmering progress bar and reading bar, a stamp on the active tab seal and a subtle parallax on the guide mascot.

The focus pulse on text fields was removed, because animating `box-shadow` repaints every frame.

Every control, including tabs, dropdown triggers and menu options, shares one press language. The hard shadow collapses and the button sinks into it (CSS). A brief vermilion ink layer on the `ui-btn__press` child plays too. Only that child is animated, with per-keyframe easing: about 90 ms in and about 180 ms out, ending at the CSS resting value so there is no snap. It runs through `Element.animate()` on `pointerdown` and `keydown`, so it replays even when an open control is clicked again. A CSS `:active` keyframe fires only when its name changes. Earlier versions scaled the host with `composite: "add"`. That multiplied an animating CSS transform, put two easings out of step and looked like a wobble, so it was removed.

Popup pages deal their groups in 45 ms apart when a tab opens. A one-shot ink rule sweeps the frame's top edge when a capture starts.

### Picker overlay

The Area and Element pickers carry the same look onto the page. The overlay uses the popup's light palette, including the hard offset shadow shared by the buttons, but with a lighter fill so the page underneath stays readable. All four corner brackets share one smooth opacity pulse. A small accent square traces the whole selection, so two light animations run while a pick is active. The overlay and the Element highlight fade in, and a good pick settles and fades out before removal.

The dimming veil is one translucent background, never a giant inset shadow. Box shadows are static: animating either repaints the whole page every frame and made the Area picker stutter. Pointer reads and geometry writes are batched into one `requestAnimationFrame` per frame. A full-width scan line and a scale/overshoot bounce were tried and removed: the line read as a stray divider and the bounce stretched the frame. The Element highlight glides between targets with a soft, bounce-free 0.28 s transition. This layer follows the main Motion switch and reduced motion. With motion off, the overlay is still fully styled but instant.

### Inspiration and timing

These are original plain CSS/TS implementations. Inspiration came from React Bits (Shiny Text's ~2 s sweep, Glare Hover, SpotlightCard, Split Text's per-item stagger and "replay on every click" idea), Motion's `animate()` and spring guidance, `@okikio/animate`'s sampled custom easing, `@formkit/auto-animate`'s FLIP idea, Josh Comeau's squash/stretch and `linear()` springs, and the restrained state language of Linear, Vercel and Carbon. No code, dependency or network request from any of them is used.

`--t-sheen` sets the 1.8 s sheen; other durations sit where they are used. The old fast 6-stop spring made small number seals step robotically. It is now a 13-stop sampled `linear()` curve with about 8% overshoot and a scale-only keyframe, so the pop settles instead of wobbling. The sheen runs for 1.8 s, ambient loops run for several seconds, and hover feedback runs for under a second. This is deliberately unhurried for a utility tool.

Only `transform`, `opacity` and custom properties are animated. All pointer effects are throttled with rAF. Every effect is a no-op when motion is off or the OS asks for reduced motion. The animation curves are the shared `--ease` and `--ease-spring` functions; the remaining constant-speed sweeps were replaced so motion eases in and out. The animated status text is decorative (`aria-hidden`). Stable text goes to a separate live region, so a screen reader announces it once.

## Framing

The brand rings are five exact 20-unit arcs on a normalised `pathLength` of 100, so the colours meet without gaps. The mascot has no teardrop under its eye. The mark and mascot use one fixed geometry.

One warm brown (`#2e2118`) is used for ink, borders and active fills, with the vermilion accent for highlights. Elevation comes from hard offset shadows and bordered surface tiers.

Guide sections are framed cards with a 2 px ink border, a hard offset shadow and a vermilion top rule. Cards carry a pointer-follow spotlight. The quick-start badges are square number stamps with their own hard shadow. The popup keeps its tighter frame, with the same language of borders and shadows down to the checkboxes and dropdowns. Each guide section that describes a control also shows a small cropped screenshot of that control, made from the real build.

## Selection states

Active and selected states use a shared `--select` and `--select-hover` wash derived from the vermilion accent, plus a 3 px accent bar. The active guide TOC item gets the wash, a stronger number and an inset accent hairline. The active popup tab and the highlighted or selected dropdown option use the same language. Hover states use a lighter `--select-hover` wash. Focus keeps the indigo outline, which is reserved for keyboard focus.

## Artwork and highlights

Two sheen tokens keep the sweep visible on both surfaces: `--shimmer` is a narrow white band for the ink-toned primary buttons, and `--shimmer-ink` is a vermilion band for cream ones (white on cream was invisible). The brightness of the progress-cell and reading-bar sweeps is set separately by `--glare`.

Each band is 28–32% of the host width, travels by `transform` over 750 ms, and is clipped by its positioned host, so no highlight can escape and drift across a page. The light logo SVGs, the WebGL backdrop, the picker overlay and the countdown badge share the same palette. The last two use fixed colours, because they are injected into third-party pages and cannot inherit CSS variables.

## Accessibility

Tab and arrow keys move through controls; Left/Right move between tabs; Home/End jump to the first and last tab. Every control has a visible focus outline. Invalid fields get `aria-invalid`, a visible error message reference (`aria-describedby`) and a colour that is not the only signal. The status, console badge and console list are live regions.

Measured on the built extension at 380 × 600, every popup button, dropdown trigger, tab and settings row is at least 24 × 24 px. Settings rows are at least 40 px tall, and the checkbox glyph is 18 × 18 px inside that full-row label. Guide table-of-contents rows measure 30.8 px tall, and 47.6 px for a two-line label. At the 820 px breakpoint the list becomes a two-column grid, and rows keep those heights at 820, 760, 600 and 380 px wide (at 380 px several labels wrap to two lines). So every layout clears 24 px too. Four links inside guide sentences are 15–20 px tall and inline in their paragraph, which the guideline exempts. The footer's "Back to top" link measures 24 px, raised by padding with a matching negative margin so the footer did not move.

The main text pairs were measured with the WCAG formula: paper on vermilion 5.08:1 (the tightest measured), ink on paper 15.3:1, ink on washi 14.0:1, indigo on paper 10.2:1. The palette has not been swept with an automated contrast checker, so unmeasured pairs may be tighter. `prefers-contrast: more` strengthens hairlines and secondary text.

### Shortcuts and helper tabs

The popup itself has no shortcut. Five capture commands are declared in the manifest (four since 0.8.1, plus the visible-area key in 0.8.2). They start the same checked job without opening the popup. Chrome suggests a key for at most four, so Capture with the chosen mode ships unbound and reads Not set until it is bound. Only the browser's own shortcut page can rebind a key. The area command suggests Alt+Shift+A on macOS and Linux, and Alt+Shift+D on Windows, where Windows claims A and Chrome silently drops the suggestion. A shortcut never opens the Save As dialog: with no popup, nothing could answer it and the job would wait for good. It saves straight to Downloads and reports with a notification.

The helper tabs (copy, annotate) close only after a visible 8 s countdown, which any click or key cancels. Nothing vanishes before its "keep open" switch can be reached. The countdown uses clock time, not timer ticks. A hidden tab's timers are slowed and a frozen tab's timers do not run, so counting ticks would leave a helper tab in the background open for good. A tab left there closes on time, and a frozen one closes the moment it is looked at again.

## What was removed

In 0.5.0 the live page preview went (the screencast stage with zoom and pan). In 0.5.1 the ratio thumbnails went too, with their tab. In 0.6.0 the monospaced font, the "no fallback" claim, dead CSS and the stale preview ignore entry went. The popup has four pages: Size, Output, Settings and Console.
