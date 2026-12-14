# Manual browser steps (version 0.10.0)

The automated Playwright tests load the real unpacked extension in Chromium, but a human pass is
still useful for devices and visual checks. Install the extension first (see INSTALL.txt). Then do
these steps in each Chromium-based browser you want to record. This project is Chromium Manifest V3
only — there is no Firefox or MV2 build. Record results in `docs/TESTING.md`, not in
`docs/COMPATIBILITY.md` (that file describes supported features, not test results).

## Setup

1. Serve the fixture pages from the `development/tests/fixtures` folder (the table there lists
   what each page checks):

       cd development/tests/fixtures
       python3 -m http.server 8765 --bind 127.0.0.1

2. Open `http://127.0.0.1:8765/normal-page.html` in the browser.

## Steps

1. **Basic size.** Set 1440 × 900, pixel density 1×, Visible, PNG. Press Capture. Expect a file
   named `spectra-capture_1440x900_dpr1_viewport_....png`. Open it. Expect 1440 × 900 pixels.
2. **Density.** Density 2×. Expect 2880 × 1800 pixels.
3. **Monitor preset.** Open the preset list. Under the Display group, choose Monitor. Expect the
   width and height to become your screen's resolution at 1×, and the density controls to keep working.
4. **Full page.** Open `long-page.html`. 1440 × 900, Full page, 1×. Expect 1440 × 12000 pixels.
5. **Dropdowns.** Open the preset list and scroll it with the mouse wheel. Expect it to stay open.
   Open the ratio list when its chosen item is at the bottom. Expect it to open and stay open.
6. **Swap.** Press the swap button. Expect the width and height to change places.
7. **Busy debugger.** Open DevTools on the same tab. Press Capture. Expect a message that another
   debugger is open.
8. **Browser page.** Open a `chrome://` page and press Capture. Expect the message that the page
   cannot be captured.
9. **Capture modes.** On the Output page (tab 2), try Visible, Full page, Area and Element. Area and
   Element show a picker with corner brackets and a small square that travels around the perimeter;
   press Escape to cancel. There is no text-selection mode. The picker waits indefinitely by default;
   tick "Picker timeout" on the Settings tab to end it after 60 seconds.
10. **Settings groups.** On tab 3 (Settings), switch between Capture, Files and Keys with the
    sub-tabs and with the arrow keys. Check the Capture options: delay, hide sticky elements, Save As
    (on by default), copy to clipboard, annotate, save notifications (on by default) and picker
    timeout (off by default). Tick "Picker timeout" and confirm an Area pick ends after 60 seconds.
    Check that the indented sub-switches fold away while their parent switch is off and unfold when it
    is on, and that no label or control overlaps the one below it.
11. **Start with.** In Files, type into Start with. Expect the style to switch to "My own start"
    and the preview line to use the typed text, for example `Spectra/my_shot_1920x1080_...png`.
12. **Console fold.** Open a page with a sticky header (`fixed-elements.html`), press Capture twice
    in a row within a few seconds. On the Console the second line should be folded into the first as
    `×2`, and Copy should show `(×2)`.
13. **Hover and click menus.** Open `hover-menu.html`. Hover the left box and start an Area pick:
    the hover menu should stay visible in the picture. Open the right menu with a click and use a 3 s
    delay for it.
14. **After the first screen.** Open `sticky-after-first.html`, choose Full page and tick Hide
    sticky elements plus its After the first screen switch. Expect the sticky nav only at the top of
    the first screen and not repeated below.
15. **Motion.** On the Output page, turn off "Motion effects" and check that the picker brackets
    and runner become still, and that a settings sub-option unfolds instantly. "Save notifications"
    is on by default and can be turned off on the Settings tab.

Write down the browser name and version, the Chromium version, the operating system, and the result
of each step. Write the saved file's width and height too. A step that was not run stays "not run".
