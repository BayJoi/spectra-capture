# Documentation index

Start at the [project README](../README.md). These documents go deeper.

| Document | Purpose |
| --- | --- |
| [install.md](../install.md) | Beginner install guide (also in plain text as [INSTALL.txt](../INSTALL.txt)). |
| [COMPATIBILITY.md](COMPATIBILITY.md) | Supported Chromium browsers, supported pages, capture modes and limits. |
| [BUILDS.md](BUILDS.md) | Build commands, the `dist/` output, target details and validation rules. |
| [SECURITY.md](SECURITY.md) | Permissions, trust boundaries, mitigations and residual risks. |
| [TESTING.md](TESTING.md) | Commands, what actually ran, tooling constraints and untested areas. |
| [DESIGN.md](DESIGN.md) | Palette, typography, custom controls, pages, motion and accessibility. |
| [RESEARCH.md](RESEARCH.md) | Dated research with sources behind the API, interactive-capture, font and design decisions. |
| [MAINTENANCE.md](MAINTENANCE.md) | Checklist to keep code, tests, screenshots and docs in sync on every change. |

## Visuals

| Screen | File |
| --- | --- |
| Size page | [popup-size.png](screenshots/popup-size.png) |
| Output page | [popup-output.png](screenshots/popup-output.png) |
| Console page | [popup-console.png](screenshots/popup-console.png) |
| Guide hero | [guide-hero.png](screenshots/guide-hero.png) |
| Guide sections | [guide-sections.png](screenshots/guide-sections.png) |
| Guide · full page height rule | [guide-height-rule.png](screenshots/guide-height-rule.png) |
| Guide · large files and limits | [guide-limits.png](screenshots/guide-limits.png) |
| Guide · annotation editor | [guide-editor.png](screenshots/guide-editor.png) |
| Area selection | [area-selection.png](screenshots/area-selection.png) |
| Element selection | [element-selection.png](screenshots/element-selection.png) |
| Annotation editor | [annotate-editor.png](screenshots/annotate-editor.png) |
| Editor tools and selection frame | [annotate-tools.png](screenshots/annotate-tools.png) |
| Editor footer and Preview | [annotate-footer.png](screenshots/annotate-footer.png) |
| Large image blocked by default | [annotate-large-blocked.png](screenshots/annotate-large-blocked.png) |
| Large image warning · step 1 | [annotate-large-warning-1.png](screenshots/annotate-large-warning-1.png) |
| Large image warning · step 2 | [annotate-large-warning-2.png](screenshots/annotate-large-warning-2.png) |

| Detail crop | File |
| --- | --- |
| Size fields | [size-controls.png](screenshots/size-controls.png) |
| Viewfinder | [viewfinder.png](screenshots/viewfinder.png) |
| Aspect ratio | [ratio-dropdown.png](screenshots/ratio-dropdown.png) |
| Output controls | [output-controls.png](screenshots/output-controls.png) |
| Receipt | [receipt.png](screenshots/receipt.png) |
| Full page menu | [fullpage-menu.png](screenshots/fullpage-menu.png) |
| Full page height hint | [fullpage-hint.png](screenshots/fullpage-hint.png) |
| Options checkboxes | [options-checkboxes.png](screenshots/options-checkboxes.png) |
| Squoosh and Max PNG options | [squoosh-options.png](screenshots/squoosh-options.png) |
| Console tools | [console-tools.png](screenshots/console-tools.png) |
| Capture button | [capture-button.png](screenshots/capture-button.png) |
| Annotate toggle | [annotate-toggle.png](screenshots/annotate-toggle.png) |
| Large editor opt-in | [large-editor-toggle.png](screenshots/large-editor-toggle.png) |
| Settings page | [popup-settings.png](screenshots/popup-settings.png) |
| Settings groups | [settings-groups.png](screenshots/settings-groups.png) |
| Settings · options | [settings-list.png](screenshots/settings-list.png) |
| Settings · files | [settings-files.png](screenshots/settings-files.png) |
| Settings · keys | [settings-keys.png](screenshots/settings-keys.png) |

Screenshots are generated from the real built extension with `bun run screenshots:pw`. Control
crops are captured at 3× device resolution with padding so they stay sharp and uncropped when the
guide displays them larger; full popup and guide views use CSS/1× resolution to keep file sizes
small.

## Legal

Project licence: [Apache 2.0](../LICENSE) with [NOTICE](../NOTICE).
Third-party components, font licence, bundled Squoosh codecs and inspiration credits:
[licenses/THIRD_PARTY_LICENSES.txt](../licenses/THIRD_PARTY_LICENSES.txt).
Font details: [assets/fonts/README.md](../assets/fonts/README.md).

All source code was written by AI assistants; see [Made with AI](../README.md#made-with-ai).

All test tooling and fixtures live in [`development/tests/`](../development/tests/) and the build scripts in [`scripts/`](../scripts/); neither ships in the extension.
