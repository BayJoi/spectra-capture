# Local fixture pages

Small pages for tests. They have no scripts except the one click-menu toggle in
`hover-menu.html`; none of them loads anything from the internet.

Seven of the pages are checked by `development/tests/playwright/fixtures.ts`
(`bun run e2e:pw:fixtures`), in a plain Chromium without the extension. `photo-page.html` is not in
that check: it exists only as the slow case for `measure-capture.e2e.ts`. The checks are structural: they describe the kind
of page a capture meets, not a capture itself. Captures are covered by the raw-CDP suite
(`development/tests/e2e/`) and the extension suites.

| File | What it checks |
|---|---|
| normal-page.html | A short page that fits one screen: the basic size and density path |
| long-page.html | 40 × 300 px = 12000 CSS px tall: full page, tiling and the size gate |
| lazy-images.html | Three `loading="lazy"` images below the fold: "Load lazy images by scrolling" |
| fixed-elements.html | A `position: fixed` header and a `position: sticky` nav: hiding sticky elements |
| sticky-after-first.html | A 700 px hero, then a sticky nav that only sticks after the first screen: the After the first screen switch |
| hover-menu.html | A CSS `:hover` menu (frozen for the capture) and a JavaScript click menu (needs the capture delay) |
| viewport-units.html | `100vh` and `50vw` content that follows the emulated viewport: aspect ratio and full page |
| photo-page.html | A full-bleed photograph (`photo-street.jpg`, generated and re-encoded small: 300 KB at 1184 × 880): the slow case for the time estimate in `measure-capture.e2e.ts` |
| README.md | This table |

Every page is self-contained: a solid background, the Inter-free system font stack, and no
external requests. Sizes are chosen so the page height, widths and positions can be asserted
with a one-pixel tolerance at the viewport sizes the suite sets (1200 × 900 and 1200 × 600).
