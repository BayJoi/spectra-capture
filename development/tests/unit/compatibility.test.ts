import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Checks that the parts of the extension still agree with each other: the ids that page scripts
 * look up exist in their markup, every file a page loads is in the source tree, every source page
 * is copied into the build, and a version bump reached every place that names it.
 */
const root = join(import.meta.dir, "../../..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

/**
 * Every id a page script asks for, with the shared `el()` helper (typed or bare) or a direct
 * `getElementById()` call. Both forms are used in the source, so both are checked.
 */
const idsUsedBy = (file: string): string[] => [
  ...read(file).matchAll(/\bel(?:<[^<>]*>)?\("([a-z0-9-]+)"\)/g),
  ...read(file).matchAll(/getElementById\("([a-z0-9-]+)"\)/g),
].map((m) => m[1] ?? "");

/** Each page script with the page it runs in, so an id from another page is never accepted. */
const PAGE_SCRIPTS: Array<[string, string]> = [
  ["src/popup/popup.ts", "src/popup/popup.html"],
  ["src/popup/console-panel.ts", "src/popup/popup.html"],
  ["src/popup/dropdown.ts", "src/popup/popup.html"],
  ["src/pages/annotate.ts", "src/pages/annotate.html"],
  ["src/pages/copy.ts", "src/pages/copy.html"],
  ["src/help/help.ts", "src/help/help.html"],
  ["src/offscreen/offscreen.ts", "src/offscreen/offscreen.html"],
];

/** Every page the build ships, whether or not its script looks up an element. */
const PAGES = [...new Set(PAGE_SCRIPTS.map(([, html]) => html))];

const idsIn = (html: string): Set<string> => new Set([...read(html).matchAll(/id="([^"]+)"/g)].map((m) => m[1] ?? ""));

describe("markup and scripts agree", () => {
  test("the scan finds the ids this test is meant to check", () => {
    const total = PAGE_SCRIPTS.reduce((count, [file]) => count + idsUsedBy(file).length, 0);
    // The offscreen page has no ids of its own, so it is covered through its script instead.
    expect(PAGES.length).toBe(5);
    expect(total).toBeGreaterThan(160);
  });

  test("every id a page script looks up exists in that page", () => {
    for (const [file, html] of PAGE_SCRIPTS) {
      const ids = idsIn(html);
      for (const id of idsUsedBy(file)) {
        expect({ file, id, found: ids.has(id) }).toEqual({ file, id, found: true });
      }
    }
  });

  test("no page repeats an id", () => {
    for (const html of PAGES) {
      const all = [...read(html).matchAll(/id="([^"]+)"/g)].map((m) => m[1] ?? "");
      const repeated = all.filter((id, index) => all.indexOf(id) !== index);
      expect({ html, repeated }).toEqual({ html, repeated: [] });
    }
  });

  test("every local file a page loads exists in the source tree", () => {
    const dirs = ["", "src/popup", "src/pages", "src/help", "src/shared", "src/ui", "src/offscreen", "docs", "public", "brand"];
    // A page's script is a bundle the build writes, so its source is its entry point.
    const bundles = new Set([...read("scripts/build.ts").matchAll(/"(src\/[^"]+\.ts)"/g)].map((m) => (m[1] ?? "").split("/").pop()!.replace(/\.ts$/, ".js")));
    for (const html of PAGES) {
      const refs = [...read(html).matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? "");
      for (const ref of refs) {
        if (ref.startsWith("#") || /^(https?:|data:|mailto:)/.test(ref)) continue;
        const found = ref.endsWith(".js")
          ? bundles.has(ref)
          : [join(dirname(html), ref), ...dirs.map((dir) => join(dir, ref))].some((path) => existsSync(join(root, path)));
        expect({ html, ref, found }).toEqual({ html, ref, found: true });
      }
    }
  });

  test("every link inside the guide lands on a section that exists", () => {
    const html = read("src/help/help.html");
    const ids = idsIn("src/help/help.html");
    const links = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(links.length).toBeGreaterThan(20);
    for (const link of links) expect({ link, found: ids.has(link) }).toEqual({ link, found: true });
    // Each table-of-contents row names a section too, so nothing can be listed twice or lost.
    const toc = [...html.matchAll(/<nav>[\s\S]*?<\/nav>/g)][0]?.[0] ?? "";
    const tocTargets = [...toc.matchAll(/href="#([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(new Set(tocTargets).size).toBe(tocTargets.length);
  });
});

describe("the build ships every page", () => {
  test("each source page and stylesheet is copied into dist", () => {
    const build = read("scripts/build.ts");
    for (const html of PAGES) expect({ html, copied: build.includes(html) }).toEqual({ html, copied: true });
    // Every page's own script is a bundle entry point.
    for (const entry of ["src/popup/popup.ts", "src/pages/annotate.ts", "src/pages/copy.ts", "src/help/help.ts", "src/background/service-worker.ts", "src/offscreen/offscreen.ts"]) {
      expect({ entry, bundled: build.includes(entry) }).toEqual({ entry, bundled: true });
    }
  });

  test("the manifest pages and the build agree", () => {
    const manifest = JSON.parse(read("public/manifest.json")) as {
      action?: { default_popup?: string };
      background?: { service_worker?: string };
    };
    const build = read("scripts/build.ts");
    expect(manifest.action?.default_popup).toBe("popup.html");
    expect(manifest.background?.service_worker).toBe("service-worker.js");
    expect(build).toContain('["src/popup/popup.html", "popup.html"]');
    expect(build).toContain('"src/background/service-worker.ts"');
  });
});

describe("one version everywhere", () => {
  test("package.json, the manifest and every document name the same version", () => {
    const version = (JSON.parse(read("package.json")) as { version: string }).version;
    const manifest = (JSON.parse(read("public/manifest.json")) as { version: string }).version;
    expect(manifest).toBe(version);
    expect(read("README.md")).toContain(`version-${version}-`);
    expect(read("INSTALL.txt").split("\n")[0]).toContain(version);
    expect(read("docs/TESTING.md").split("\n")[0]).toContain(version);
    expect(read("docs/SECURITY.md").split("\n")[0]).toContain(version);
    expect(read("development/tests/integration/README.md").split("\n")[0]).toContain(version);
    expect(read("docs/assets/banner.svg")).toContain(version);
    // The guide shows it twice: the eyebrow and the footer.
    const guide = read("src/help/help.html");
    expect(guide.split(version).length - 1).toBeGreaterThanOrEqual(2);
  });
});
