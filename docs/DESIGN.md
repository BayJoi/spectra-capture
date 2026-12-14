# Design

Spectra Capture is a 380 × 600 CSS pixel popup (plus a guide page). This file records the visual
decisions and why they were made. The research behind them is in `RESEARCH.md`, sections 5 and 6.

## Look

Japanese-inspired restraint. Space is planned, not left over. Every page has a fixed height and a
measured fit, so the empty areas are deliberate. The palette is washi (paper) and sumi (ink).
Vermilion (shu) is the one warm accent — the active tab seal, the progress bar, the capture
button's shadow. Indigo (aizome) marks selection and focus only. A shoji-style lattice sits behind
the page at 4–5% opacity. Tabs are numbered like small seals.

Sharp edges. Every corner is square (`border-radius: 0`, enforced by a test). Controls have a 2 px
ink border and a hard offset shadow with no blur; a pressed control sinks into its shadow. There
are no gradients on controls. The only motion background is the calm shader behind the popup, which
is off when motion is off.

## Type

One bundled typeface: Inter 4.001, variable weight 100–900, in one WOFF2 file (48 KB, Latin
subset). Three weights are used: Light (300) for hints,
Medium (500) for body text, Bold (700) for emphasis such as the title and the capture button.
Uppercase labels use wide letter-spacing. A system sans-serif stack is the emergency fallback if
the bundled font cannot load. There is no font-check Console entry: the font is bundled and the
browser loads it silently. See `assets/fonts/README.md`.

Arrows and the swap icon are SVG because they sit outside the font's Latin subset. A unit test
checks every non-ASCII character in visible text against that subset.

## Controls

Every button is built on a native `<button>` — keyboard activation, focus, disabled state and
assistive-technology semantics come from the browser — and upgraded by the custom layer in
`src/ui/button.ts` (`ui-btn` classes, an icon slot and a press plate). If CSS fails, the native
button still works. There is one button language across the popup and the guide: primary,
ghost, icon, tab, toggle and dropdown variants.

## Pages

The four tabs are numbered like hanko seals; the active page's number is a vermilion seal. The
selected **tab card** carries its own `--tab-active` background wash — a clearly visible warm tint —
so it reads as highlighted. The generic selection tints were too pale. No transform is used on hover: fractional-pixel magnetic
tracking blurred labels, so it was removed from the motion layer entirely.

1. **Size** — preset, width and height with the swap button, aspect ratio, and a viewfinder. The
   preset list has a Display group with a dynamic    **Monitor** entry (the screen resolution detected
   from `window.screen` on open, at 1×) alongside Devices, Resolutions and saved sizes. Because it is
   an ordinary `SizePreset`, selection, syncing, density gating and validation need no special cases.
   The width and height fields also take Up/Down steps of 1 px (Shift 10), PageUp/PageDown of 100 and
   Home/End at the limits; focusing a field selects its value, and a pasted `1920x1080` or
   `1920x1080@2` fills both fields and the density in one step.
   The viewfinder is a framed card with its own hard shadow and a clear gap above the footer separator,
   so it reads as a distinct preview rather than blending into the capture area.
2. **Output** — visible or full page, area or element, density, format, JPEG quality, **Element
   padding**, Load lazy images, a receipt with the exact output, and the settings buttons. The padding
   select offers 0, 4, 8, 12, 16, 24 and 32 px, and the worker re-validates the stored value to
   0–64 before the overlay uses it.
3. **Settings** — three short groups behind their own 32 px sub-tab strip (**Capture**, **Files**,
   **Keys**), so no option has to be found by scrolling one long page. Each group scrolls on its own
   only when it is genuinely long. Capture holds the delay, hide sticky elements with an indented
   **After the first screen** switch, **Ask where to save**, clipboard copy with indented **Copy only**
   and **Choose the format in the editor** switches, annotate, **Save notifications** and **Picker
   timeout**; Files holds the naming style, **Start with**, **Save in a folder** and the live preview;
   Keys holds the shortcuts list and its button. All are the same styled `tool-row`.
   A sub-option lives in a `tool-group` whose `tool-sub` collapses from `1fr` to `0fr`
   (`grid-template-rows`, 0.42 s `--ease`) while the parent switch is off, and unfolds when it is on;
   the sub-row keeps a vermilion tick on a quiet ink rail. A sub-option is kept when its parent is
   off, but it is disabled and only *applied* when the parent is on, so a preference is never silently
   ignored. **Start with** is never disabled: typing in it selects **My own start**, so the field always
   means something. The save prompt and notifications are on by default (both read by the worker); the
   picker timeout is off by default. A stored `false` is the only way to turn the save prompt off, so
   preferences written before the field existed keep asking.
   Picker motion is derived from the main Motion switch (and reduced motion); the injected highlight
   uses the same fixed light palette on every page.
4. **Console** — every step and problem in plain words, with Copy and Clear. The number on its tab
   counts warnings and errors, and a line repeated within 3 s is folded into one row with a `×N` chip
   (the copy shows `(×N)` too), so a stuck step cannot bury the line that explains a problem. The
   console log layout belongs to this page (`#page-4 .log`); it was wrongly declared for `#page-3`.

The masthead keeps only the wordmark and the HELP action, hard right. An earlier status plate was
tried in the middle but read as clutter in a tool this small, so the space is deliberately left
quiet.

The capture button stays at the bottom of every page. Nothing is shown as a pop-up message;
problems go to the Console.

## Annotation editor

`annotate.html` opens as a focused tab when **Annotate before saving** is on. Marks are small shape
objects (path, line, box or text with geometry and a shared `Style`), not full-canvas snapshots, so
undo/redo is cheap even for 8K captures. Saving uses the chosen export format; when **Choose the
format in the editor** is on, PNG or JPEG and a JPEG quality are picked in the header, while **Copy
only** turns the primary button into **Copy**, writes the system clipboard and no file, and always
re-encodes to PNG.

The Settings page's **file name** group shows a live preview line, so a style, prefix or folder can be
seen before the next capture rather than discovered after it. The **keyboard shortcuts** list is built
from `chrome.commands.getAll()` and each row is a current key; the list never claims a key the browser
has not registered, and a change opens the browser's own shortcut page.

The right inspector has two modes, like Photoshop's Options bar vs Properties panel and Krita's
Tool Options docker. In **tool mode** it shows the active tool's remembered options (each tool has its
own `toolDefaults`, saved/restored on switch); in **selection mode** it edits the selected mark(s).
The visible controls are gated per tool (arrowheads only for line/arrow, dim only for rect/ellipse,
fill, dash and blend only when a rect/ellipse is not in the Overlay look, text typography and shadow
only for text). A finished line/arrow/box/blur/pixelate/text mark selects
itself and returns to Select by default; the footer's One-shot tools switch turns that off. Selection is a `Set<number>` with click/Ctrl-click/Shift-click, Select All,
Deselect and Invert; differing values across a multi-selection display as "Mixed", and one style patch
fans out to every selected mark as one undo step. Every control runs through a preview/commit/cancel
transaction: `input` redraws a draft without touching history, release commits one undo step, Escape
restores the original. Undo entries are `{ shapes, toolDefaults }` snapshots, so a style change made
with nothing selected (a remembered tool option) is undoable and redoable exactly like a mark edit.

Flat layers (one per mark) carry visibility, lock, blend and z-order, with select-all/deselect/invert
buttons. Rows show a drag grip, a stroke-colour chip, the tool kind and a stable name; dragging or
Alt+Up/Down moves the selected block, and the visual top row is the last painted mark. Blend modes
use a cropped, transparent offscreen buffer per non-Normal mark so `globalCompositeOperation`
affects only that mark and never erases the screenshot. Highlights are the deliberate exception:
they blend in place with Difference by default, so the marker mixes with the screenshot and earlier
marks instead of being flattened onto transparency. Pen and Text default to Normal but can blend;
Eraser, Blur and Pixelate stay Normal. The picker's vermilion corner brackets and square handles
mark the selected shape (a DOM overlay in percentages, so it never bakes into the PNG); the handles
have their own pointer listeners and only start a resize after a few pixels of movement, so a small
text mark can still be tapped — twice, to open its editor — instead of vanishing under its own grips.
Freehand strokes show no frame while drawing. Path and line hit-testing uses segment distance, so overlapping highlights and lines
select precisely. Text selection follows the measured glyph ink, so a face whose ascenders rise
above the em box still has its frame, handles, hit area and size badge around the letters; a corner
drag scales the type from the ink box captured on press and holds the opposite corner in place.
Arrows offer six head styles at both ends with an adjustable size. Text has an
independent drop shadow (five presets, X/Y offset, blur, opacity, colour) with live entry preview;
a preset applies its fields as one undo step. Text defaults to paper-white type over a hard vermilion
shadow, and its size range runs to 2400 px. Rect and Ellipse default to the picker's **Overlay**
mark style: the picker's accent frame, four corner brackets and hard ink shadow are painted with the
mark's colour, width and opacity. The frame and the veil are separate choices: `dim` (0–1) and
`dimTarget` decide whether the capture is dimmed around the shape or inside it, or not at all, and
the veil no longer rides on the mark's opacity. Both looks can dim; the default 0.34 outside matches
the picker. **Normal** keeps whatever dim is set and adds the plain stroke/fill shape with dash and
blend. Dimmed marks paint in place rather than through the isolated blend buffer, because an outside
veil spans the whole capture; their repaint bounds include the shadow and bracket ring so a drag
leaves no stale pixels.

Presets are named `Partial<Style>` patches scoped to one tool. Forty built-in looks cover every
drawing tool — pen, line/arrow, box, highlight, text, blur and pixelate; the eraser has none, since
it paints the capture back instead of adding a look. The built-in looks live in code in the
Spectra palette; a user preset is captured from the current style, validated field by field
(`sanitizeStyle` accepts only known fields, enum members and ranged numbers) and stored in
`chrome.storage.local` under `annotatePresets`, so a reload or a second editor tab sees it with no
network round trip. Both kinds apply through `applyStylePatch`, the same one-undo-step path as the
shadow presets, and their sizes are scaled by `contentScale` like the remembered defaults.

Performance follows the same principle: a style commit repaints only the union of the marks'
before/after bounds and does so synchronously, so Save, the eyedropper and export never read a stale
frame; only a change to the shared veil — a mark entering or leaving a dim, switching direction, or a
different strongest amount — repaints everything, so a preset that leaves the veil alone stays
partial (and a preset applied with nothing selected paints nothing at all). Dimmed and overlay
marks draw in a second pass — one even-odd veil with a hole per outside-dim mark, interiors filled
per inside-dim mark, at the strongest amount, so several spotlights never stack their dimming — then
the frames, and the layer list is rebuilt only
when a row's name, colour, visibility, lock or blend actually changed. That removed the full-capture
repaint every style click and preset used to trigger. Blur and Pixelate
re-render from a pristine offscreen copy clipped to the live region at the chosen opacity. A blur's
filtered pixels are cached per mark, keyed by box and radius, and reused until either changes; while
a mark is dragged or resized the previous result is offset (or scaled) so the gesture keeps its frame
rate, and the exact blur is rebuilt when the gesture ends. Without that cache every repaint of a blur
mark re-blurred several megapixels, which is what made heavy blur presets and drags hitch.
Effects also sample the canvas they paint on instead of copying the marked rectangle into a
full-size scratch canvas on every frame: `paintRegion` paints marks bottom to top, so the scene
beneath an effect is already there. That removed the per-frame full-resolution copy that made
blur and pixelate drags expensive on 4K/8K captures. An effect paints only the part of its mark
inside the capture, and that clipped rectangle is both the sample and the destination, so a mark
dragged past an edge stays exactly under its frame instead of stretching along the edge.

An 8K gesture still has to composite the full-size canvas layer, so Blur also previews at display
resolution. Starting to move or resize the mark (or scrubbing its radius) copies the scene below
into a screen-sized surface once, filters the mark on a small scratch surface (240 000 pixels at most) and scales it back, composites the marks
above at that size, and hides the capture, so the compositor blends screen-sized pixels only.
Releasing removes the preview, shows the capture and paints the exact full-resolution blur once;
the gesture never touches the 8K canvas. A radius scrub uses the same preview, and arrow keys on
a slider commit 350 ms after the last press rather than on every key, so the slowest scrub frame
fell from 217 ms to 33 ms on a 7680 × 4320 capture with canvas acceleration off (the exact blur
on release is one full-resolution frame).

Rulers (18 px strips in the margin just outside the capture edges, so they never cover the
capture) and snapping share one footer toggle. The snap
distance is a screen distance (7 px), like the 8 px hairline pick tolerance, so both behave the
same at any zoom; a snap draws a vermilion guide line and disappears when the gesture ends.
Below 820 px the footer drops the roomier toggles, but Guides keeps its label, so the rulers
always have a reachable switch on a narrow window. A pen,
highlight or erase stroke continues the last mark of the same tool and style by default (Merge
strokes), and an eraser stroke that covered no mark is discarded before it becomes a layer. New
marks start in the vermilion accent, and the active tool uses the accent rather than the indigo
selection colour.

Two details keep the cache cheap. Large areas are filtered at 1/2–1/4 resolution and scaled back (a
blur carries no fine detail, so this is visually indistinguishable and up to 16× cheaper), which is
what makes the *first* click on Soft or Heavy blur fast even without canvas acceleration. The cache
is also bounded rather than unbounded: at most two entries and 80 MB of pixels, a full-resolution
copy only below 40 MB (otherwise the reduced copy is drawn scaled), least-recently-drawn eviction,
and immediate pixel release when a mark is deleted, cleared, undone or its entry replaced. Fill is
nullable (`null` = no fill), so clearing and re-applying a colour works. Colour input is fully
custom: one shared popover with a saturation/brightness field, hue strip, hex field with alpha, 24
swatches, eight persisted recents, an eyedropper and a No-fill action. Selected swatches use an
inset double ring and check rather than an outside outline. Every control is square with a hard
shadow and no native browser UI; every size is a slider, with a transparent native range on top of a
painted notched rail, filled track and square thumb, so pointer mapping and keyboard semantics stay
native while the chrome does not. The painted fill and thumb are positioned from a unitless ratio
over the native thumb's own travel, and the fill has no width transition, so the thumb sits under
the pointer during a fast scrub instead of trailing it by a frame. The toolbar splits into **Tools**
(select, pen, line, arrow, boxes, highlight, text, eraser) and **Effects** (blur, pixelate); choosing
a tool from the keyboard switches to its tab. A dim scrub on an 8K capture composites a
display-resolution preview (layers below, veil mask, layers above) and repaints the capture once on
commit, so the amount slider tracks the pointer instead of repainting 33 megapixels per frame. Text alignment works inside the block: the point that was clicked anchors it, so left starts
there, centre is centred on it and right ends there, and several lines align within the block's
widest line instead of each line around the point. The inline editor opens on that block too, so
a centre or right line is edited where the canvas paints it. Text entry finishes on Esc, Ctrl/Cmd+Enter or any click away; Esc commits
rather than discarding, and undo removes the mark. Freehand strokes consume coalesced pointer samples
so fast movement stays smooth; Shift snaps lines and arrows to 45° and boxes to squares/circles. Sizes scale with the capture and reach
120 px for strokes (2400 px for text, 300 px for the eraser). The canvas opens fitted to the stage with a Fit / 100% / zoom cluster; marks are drawn in
image pixels, so 1:1 inspection stays accurate. The worker handoff is one single-use IndexedDB record
per slot, so large captures are not limited by the 10 MB `storage.session` quota and Annotate and Copy
can both run.

### Preview resolution

The footer's **Preview** menu paints the editor at Full, 1/2, 1/3, 1/4 or a custom percentage
(20–100%) of the capture, the way a video editor plays back at a lower resolution: every repaint
costs that much less, so a 4K or 8K capture stays smooth on older hardware. Only the on-screen
canvas changes size; the capture, the marks and the undo history are untouched, and the footer
shows the reduction next to the capture size. The choice is stored under its own key,
`editorPreview`, so the popup's prefs are never involved, and it is restored in the next editor tab.
A capture above 32 MP opens at 1/2 when the stored choice is Full, so the first paint does not
freeze the tab; the menu still shows the 1/2 choice and Save and Copy still write every pixel.

Measured on a 3840 × 2160 capture in headless Chromium with a software canvas, a full repaint took
56–64 ms at Full, 15 ms at 1/2 and 5.5 ms at 1/4, and one drag frame of a mark covering about a
third of the frame took 55 / 15 / 5 ms. That is about 18 frames a second at Full against 60 at 1/2,
so the menu is the difference between a sticky and a smooth drag on a big capture.

**Save and Copy always render the full image.** `exportSurface()` builds a separate canvas at the
capture size and calls `paintRegion(octx, null, 1)` on it. `paintRegion` publishes the scale it
paints at in `paintScale`, and the blur, pixelate and eraser sampling read that, never
`previewScale`: reading a full-size export through the preview divisor sampled an area a quarter of
the way from the origin and stretched it into the mark, which is exactly what the 1/4 effect check
in `docs/TESTING.md` now pins. A cached blur also records the scale it was filtered at, so a
full-size export cannot reuse a preview's pixels. A custom percentage is its own divisor
(100/percent), and a stored value this extension did not write falls back to Full.

## Dropdowns

The popup's dropdowns are a button and an animated list over a hidden native `<select>`, so the
select keeps the value. Every list is a `listbox` linked by `aria-controls` and named by the same
`aria-labelledby` as its trigger, group titles are `presentation`, and the button carries
`aria-activedescendant` for the highlighted option, so a screen reader names both the list and the
row while focus stays on the trigger.

Keyboard on the popup: Arrow Down/Up opens a closed trigger, and Enter or Space open it through the
button's own click. While it is open, Up/Down move the highlight (skipping disabled rows), Home/End
jump to the first and last rows that can be chosen, Enter or Space choose the highlighted option,
Escape closes and returns focus to
the trigger, and Tab closes and moves on. Choosing writes the hidden select and fires its `change`.

The colour picker popover is a `dialog` named by its title, which reads the field it edits ("Shadow
colour"). A colour well opens it with Enter or Space and focus lands on the saturation/brightness
field. Tab then reaches the hue strip (a slider with `aria-valuenow`), the hex field, the eyedropper,
each swatch grid, No fill, Done and Close, and Tab from the last control wraps to the
first, so focus cannot leave the open popover. The saturation/brightness field is a `role=application`
control, so the arrow keys reach it, and it speaks its value through a polite live region that is also
its `aria-describedby`: "Saturation 45 percent, brightness 80 percent, colour #7a3f10". The text is set
while the field has focus only, so a mouse drag does not fire a live-region update on every frame, and
it clears when focus leaves. Each grid of swatches is one Tab stop: inside it the
arrows move by one, eight (a row), or to the ends with Home/End, and focus carries the Tab stop with
it. The arrows change the colour (Shift for a bigger
step; Page Up/Down on the hue strip), Enter on either colour field accepts and closes, and Escape
closes without accepting and returns focus to the well. Enter on a button stays that button's own
key, so a swatch chooses its colour and Close cancels.

The annotation editor has no native select: its three menus (Blend, Font, Preview) are a
`Dropdown` record — button, panel, the element that lists the rows, a max height and a close delay —
registered in one `dropdowns` array. `openDropdown()` closes the others, unhides, places, sets
`aria-expanded` and adds the `is-open` class on the next frame; `closeDropdown()` clears the flag,
runs the menu's own close hook, removes the class, clears `aria-activedescendant` and hides the
panel after its delay. Click-away, scrolling and Escape loop over that array, so the three menus
share one behaviour instead of three copies of it, and each keeps only its own part: the blend and
font hover previews, the font list and search, the preview highlight.

The panel, group labels, options and dealt-in reveal live in one shared `ui/dropdown.css`, loaded by
both the popup and the annotation editor. The annotation editor's three menus reuse their
own ids and triggers but the same panel and option rules — an indigo-bordered trigger with a turning
chevron, a clip reveal, options dealt in one by one, a hover rail with a vermilion marker, and an
active row in the accent ink. Every menu in the extension therefore opens and highlights the same
way, and there is one place to change that language. The editor's three menus are portalled to the
page body and positioned against the viewport, so the scrolling inspector cannot clip them and a
later control cannot paint over an open list; a closing menu also stops taking pointer events.

Mouse: a click opens or closes the list, a click on an item chooses it, clicking outside closes it,
scrolling inside the list scrolls only the list, and hovering only highlights and previews.

Keyboard, identical for all three editor menus: **Up/Down** move the highlight, or open a closed Blend or
Font trigger (Preview steps the applied choice instead, the way the select it replaced did),
**Home/End** jump to the first and last option, **Enter** applies the highlighted one, and
**Escape** closes without applying and puts focus back on the trigger. The font menu puts the caret
in its search field, so it answers the same keys there. Moving the highlight runs the same preview
as hover, and a row is only applied on Enter or a click.

The Font menu adds a search field and a larger sample line; each row keeps its name in the UI face
and carries a measured "Aa" sample in its own family, scaled down when a display or script face
would overflow. The family rows are the only scrolling element: the search and sample are fixed
siblings above them, so no row can be seen behind either. Only rows near the viewport paint their
family, and hovering a row moves the same vermilion hover rail the popup uses.
It enumerates installed families through Chrome's `fontSettings` API on open (the manifest
declares that permission), with the Local Font Access API as a fallback; when neither is available,
the curated system list still previews by family name and the panel says so. Hovering a row previews
it on the selected text and leaving restores the previous face. A preview repaint keeps every box
painted since the last full repaint, so hovering a wide face after a narrow one, or scrubbing a
slider up and back down, cannot leave the earlier frame around the mark. The BLEND menu previews the
same way for every tool that offers it.

The list scrolls only itself and follows its button on resize or scroll.

## Capture behaviour and zoom

The page tab always wins: a local file reports `LOCAL_FILE`, an extension page reports
`EXTENSION_PAGE`, and a known browser-store page is refused as `RESTRICTED_URL` rather than silently
capturing some other tab. File access is deliberately not requested; the guide points at a localhost
server instead. Browser zoom is deliberately outside the
emulation model — width, height and density are chosen explicitly. A zoomed tab shows a warning, and
the capture normalises zoom to 100% only for its duration, restoring the visitor's own zoom
afterwards through the cleanup stack. The optional lazy-image scroll pass runs in Full page mode
only, triggers viewport-dependent content, waits for in-flight images, then restores the visitor's
original scroll position so the page is left as they found it.

### Density and tiling

Density is not a fixed list. `DPR_LADDER` gives the menu its familiar steps, and
`maxDprFor()` adds one computed row: the largest half-step that fits the canvas side limits and the
machine's pixel budget. The budget is `min(268 435 456, max(25 M, deviceMemory × 12.5 M))`, so a
small laptop refuses what a desktop accepts, and the same 1366 × 768 reaches 6× on both. The menu
and the worker use the same `assessOutput()`; the popup passes its own caps so the two can never
disagree about a size. The size fields accept up to 16 384 px per side, and `MAX_DPR` (128) is only
an input safety ceiling: `maxDprFor()` computes the real maximum from the canvas and the budget, so
390 × 844 reaches 28.5×. `limitReason()` names the limit that stopped it, `renderDensity()` shows
the highest density that fits, and `en.ui.densityAdjusted` explains the change. When not one density
fits, the whole list is greyed out and `en.ui.densityNone` says the size is too large at every
density. A refused capture names the limit and the density that fits instead of a fixed number.

Full page has no height to type. Its density list, warning and request check use the height the
worker measured on the last Full-page capture of that tab (`src/shared/page-height.ts`: a tab id, a
width, a height and the page's URL without its `#` fragment, in session storage; no title or page
content). The URL is stored because the popup can be closed while the tab moves on: on open the
record is used only when the tab's current document URL matches it, so a height measured on page A
is never applied to page B. Document height depends on width, so the width is stored with the height
and the record is used only when the form's width also matches.
A record from another width is ignored and left stale — not deleted — so the menu falls back to
`LIMITS.fullPageEstimateHeight` (6000 px) until a capture at the new width measures the page again,
and switching back to the old width uses the old record. These cases make a record stop applying:
- **The tab loads a new document while the popup is open.** The popup listens to
`chrome.tabs.onUpdated` for the tab it is using and drops the height (and deletes the record) at
once when the URL differs before the `#`. A hash change reports `loading` as well, so the status is
not the test: a URL that differs only after the `#` is the same document and keeps its height. This
listener runs only while the popup is open; nothing observes the tab once it closes.
- **The page at open is a different one.** The record holds the document URL, so a popup that opens
on another page in the same tab ignores it and uses the estimate. This is the guard for the closed
popup: a page load that happened with no popup open was not seen, so it is caught by comparing the
stored URL with the tab's URL at open. If the tab is back on the measured page, its record applies
again.
- **Another record replaces it.** The storage holds one record, so a capture on another tab or at
another width or page replaces it.

A page that grows in place (a new section, a lazy list) sends no tab event, so its record is not
dropped and stays until the next capture replaces it; there is no age limit. A **reload of the same
URL drops the record while the popup is open**: the URL does not change, so the popup treats a
`loading` update with no new document URL, or the same URL again, as a reload and forgets the height.
A reload can fetch a different page (a login state, a server change, a cache miss), and the measured
height would then be wrong. One case stays open: a reload that happens while the popup is closed
leaves the URL unchanged, so the next popup cannot tell it apart and the record still applies. That
capture always measures the real page, so a stale record never changes the picture, only the menu
shown before it.
The estimate is used before the first capture, on a width change, and on any page other than the
one the record names.
`allowedDprs()`, `highestDpr()`, `densityChoices()` and `validateRequest()` all take that height as
one optional argument, so the menu and the gate can never use different heights.

A rectangle is captured by `captureTiledRect()`: `tilePlan()` splits it into columns and rows that
fit both the probed `MAX_TEXTURE_SIZE` and a 24 MP tile budget, each tile is a document clip at
`scale: 1`, and the tiles are drawn into one `OffscreenCanvas` at their own offsets. The probe runs
once per capture through a fixed expression and falls back to 16384. A single screenshot is used
only when the whole picture fits 64 MP and the side cap; everything else is a grid, so the GPU never
sets the result size. The canvas is checked against 32 767 px per side and 268 435 456 px before it
is created, sampled for a blank result after drawing, and its encoded bytes are checked for zero
length; any of those becomes `IMAGE_INVALID` instead of a silently empty file.

Visible mode may only tile at the top of the page, because tiles are document clips and fixed
content would move between them; it scrolls to the top, registers a cleanup step that restores the
scroll position, and then captures. Full page keeps its "after the first screen" behaviour by
making the first row exactly one screen tall. Progress is reported per tile (`tile 3 of 18`), the
capture timeout grows with the pixel count up to 240 s, and the worker keeps itself alive with a
20 s `getPlatformInfo` call while a job runs.

Hover is part of the capture, not just a UI affordance. The Area and Element picker marks the
CSS `:hover` chain that was present when the selection began, plus a chain it saw held just before
the drag, and the debugger re-applies that state with `CSS.forcePseudoState` after the picker is gone.
Visible and Full page mark whatever is hovered when capture starts, which makes the delay useful for
hover menus. The state is never written into the page's styles: markers are attributes and the
forced pseudo-class lasts only while the debugger is attached. Cleanup clears hover before restoring
the emulated viewport, because restoring metrics first can leave stale hover styles in Chromium's
cached style tree. The limit is honest — JavaScript menus that open on pointer events, rather than
CSS `:hover`, still need the delay.

## Motion

Motion is short, purposeful and layered. The base layer slides pages, flashes the viewfinder when
the ratio changes, deals dropdown options in sequence and resolves the status line from random
characters. The extra layer in `src/ui/motion-extra.ts` adds spotlight cards,
staggered section reveals, a hero entrance, a scanning viewfinder line, breathing corner marks, a
shimmering progress bar and reading bar, a stamp on the active tab seal and a
subtle parallax on the guide mascot. The focus pulse on text fields was removed because animating
`box-shadow` repaints every frame. Every control, including tabs, dropdown triggers and menu
options, shares one press language: the hard shadow collapses and the button sinks into it (CSS),
plus a brief vermilion ink layer on the `ui-btn__press` child. Only that child is animated, with
per-keyframe easing — a ~90 ms ink-in and ~180 ms ink-out, ending at the CSS resting value so there
is no snap. It is driven by `Element.animate()` on `pointerdown`/`keydown` so it replays even when
re-clicking an already-open control; a CSS `:active` keyframe only fires when its name changes.
Earlier versions scaled the host with `composite: "add"`; that multiplied an already-animating CSS
transform, desynchronised two easings and read as an abrupt wobble, so it was removed. Popup pages
deal their groups in 45 ms apart when a tab opens, and a one-shot ink rule sweeps the frame's top
edge when a capture starts.

The Area and Element pickers carry the same visual language onto the page itself. Their overlay uses
the popup's light palette — including the hard offset shadow shared by the buttons, but with
a much lighter fill so the page underneath stays readable. All four corner brackets share one smooth
opacity pulse, and a small accent square traces the whole selection; two lightweight animations run
continuously while a pick is active. The whole overlay
and the Element highlight fade in, and a successful pick settles and fades out before removal. The
dimming veil is a single translucent background, never a giant inset shadow, and box-shadows are
static: animating either repaints the whole page on every frame and made the Area picker stutter the
browser. Pointer
reads and geometry writes are batched into one `requestAnimationFrame` per frame. A full-width scan
line and a scale/overshoot bounce were both tried and removed — the line read as a stray divider and
the bounce stretched the frame. The Element highlight now glides between targets with a soft,
bounce-free 0.28s transition. This layer follows the main Motion switch and also respects reduced
motion; with motion off the overlay is still fully styled but instant.

These are original plain CSS/TS implementations. Inspiration came from React Bits (Shiny Text's
~2 s sweep, Glare Hover, SpotlightCard, Split Text's per-item stagger and "replay on every click"
principle), Motion's `animate()` and spring guidance, `@okikio/animate`'s sampled custom easing,
`@formkit/auto-animate`'s FLIP idea, Josh Comeau's squash/stretch and `linear()` springs, and the
restrained state-language guidance behind Linear, Vercel and Carbon. No code, dependency or network
request from any of them is used.

`--t-sheen` sets the 1.8 s sheen; the other durations are set where they are used. The old fast 6-stop spring
made small number seals step robotically, so it is now a 13-stop sampled `linear()` curve with only
an ~8% overshoot and a gentle scale-only keyframe — the pop settles instead of wobbling. The sheen runs for 1.8 s, ambient loops run for several seconds, and hover feedback runs for under a second: deliberately
unhurried for a utility tool. Only `transform`, `opacity` and custom properties
are animated, all pointer effects are rAF-throttled, and every effect is a no-op when motion is off
or the OS asks for reduced motion. The animation curves are the shared `--ease` / `--ease-spring`
functions; the remaining constant-speed sweeps were replaced so motion eases in and out instead of
running on a linear ramp. The animated status text is decorative (`aria-hidden`); stable
text goes to a separate live region so a screen reader announces it once.

## Framing

The brand rings are five exact 20-unit arcs on a normalised `pathLength` of 100, so the colours
meet without gaps. The mascot has no teardrop under its eye. The mark and mascot use one fixed geometry.

One warm brown (`#2e2118`) is used for ink, borders and active fills, with the vermilion accent for
highlights. Elevation comes from hard offset shadows and bordered surface tiers.

Guide sections are framed cards with a 2 px ink border, a hard offset shadow and a vermilion top
rule. Cards carry a pointer-follow spotlight. The quick-start badges are square number stamps with
their own hard shadow. The popup keeps its tighter frame, with the same language of borders and
shadows carried down to the checkboxes and dropdowns. Each guide section that describes a control
also shows a small, cropped screenshot of that exact control, generated from the real build.

## Selection states

Active and selected states use a shared `--select` / `--select-hover` wash derived from the vermilion
accent, plus a 3 px accent bar. The active guide TOC item gets the wash, a stronger number and an
inset accent hairline so it reads clearly; the same language is used for
the active popup tab and the highlighted/selected dropdown option. Hover states use a lighter
`--select-hover` wash. Focus keeps the indigo outline, which is reserved for keyboard focus.

## Artwork and highlights

Two sheen tokens keep the sweep visible on both surfaces: `--shimmer` is a narrow white band for
the ink-toned primary buttons, and `--shimmer-ink` is a vermilion band for cream ones (white on cream was
effectively invisible). The brightness of the progress-cell and reading-bar sweeps is set separately
by `--glare`. Each band is 28–32% of the host width, travels by `transform` over 750 ms, and is
clipped by its positioned host — no highlight can escape and drift across a page. The light logo
SVGs, the WebGL backdrop, the picker overlay and the countdown badge share the same palette; the
last two use fixed colors because they are injected into third-party pages and cannot inherit CSS
variables.

## Accessibility

Tab and arrow keys move through controls; Left/Right move between tabs; Home/End jump to the first
and last tab. Every control has a visible focus outline. Invalid fields get `aria-invalid`, a
visible error message reference (`aria-describedby`) and a colour that is not the only signal.
The status, console badge and console list are live regions. Measured on the built extension at
380 × 600, every popup button, dropdown trigger, tab and settings row is at least 24 × 24 px
(the settings rows are at least 40 px tall); the checkbox glyph itself is 18 × 18 px inside that
full-row label. The guide's table-of-contents rows measure 30.8 px tall, and 47.6 px for a
two-line label. At the 820 px breakpoint the list becomes a two-column grid, and rows there
keep those heights when measured at 820, 760, 600 and 380 px wide (at 380 px several labels
wrap to two lines). So every layout clears 24 px too. Four links inside guide sentences
are 15–20 px tall and inline in their paragraph, which the guideline exempts. The footer's
“Back to top” link measures 24 px, raised by padding with a matching negative margin so the
footer itself did not move. The main text pairs were measured with the WCAG formula: paper on
vermilion 5.08:1 (the tightest measured), ink on paper 15.3:1, ink on washi 14.0:1, indigo on
paper 10.2:1. The palette has not been swept with an automated contrast checker, so unmeasured
pairs may be tighter. `prefers-contrast: more` strengthens hairlines and secondary text.

The popup itself has no shortcut. Five capture commands are declared in the manifest (four since
0.8.1, plus the visible-area key in 0.8.2) and start the same validated job without opening it.
Chrome suggests a key for at most four of them, so Capture with the chosen mode ships unbound and
reads Not set until it is bound; only the browser's own shortcut page can rebind a key. The area
command suggests Alt+Shift+A on macOS and Linux and Alt+Shift+D on Windows, where Windows claims A
and Chrome silently drops the suggestion. A shortcut never opens the Save As dialog — with no
popup there is nothing to answer it and the job would wait for good — so it saves straight to
Downloads and reports with a notification.
The helper tabs (copy, annotate) close only after a visible 8 s countdown, which any click or key
cancels, so nothing vanishes before its "keep open" switch can be reached. The countdown is
wall-clock time rather than a count of timer ticks: a hidden tab's timers are throttled and a frozen
tab's fire not at all, so counting ticks would leave a helper tab in the background open for good.
A tab left there therefore closes on time, and a frozen one the moment it is looked at again.

## What was removed

In 0.5.0 the live page preview went (the screencast stage with zoom and pan). In 0.5.1 the ratio
thumbnails went too, with their tab. In 0.6.0 the monospaced font, the "no fallback" claim, dead
CSS and stale preview ignore entry went. The popup has four pages: Size, Output, Settings and Console.
