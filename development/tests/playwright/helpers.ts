import { chromium, type BrowserContext, type Page } from "playwright";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { killBrowsersUsing, registerFolder } from "../browser-cleanup";

/**
 * Deletes a profile folder, retrying because Windows holds a few profile files for a moment after
 * the browser exits. A folder that stays behind is temp data, so this never fails a test.
 */
async function clearFolder(folder: string): Promise<void> {
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      await rm(folder, { recursive: true, force: true });
      return;
    } catch {
      await Bun.sleep(200);
    }
  }
}

let launches = 0;

/**
 * Loads a real built extension into Playwright's Chromium persistent context.
 *
 * `grantTabs` writes a throwaway copy of the manifest with the `tabs` permission. Playwright
 * cannot click a browser toolbar icon, so the `activeTab` grant a real user gets is unavailable;
 * this is a test-harness-only change, never part of a shipped manifest.
 */
export async function launchExtension(
  buildDir = "dist",
  grantTabs = false,
  deviceScaleFactor = 1,
): Promise<{ context: BrowserContext; extensionId: string; cleanup(): Promise<void> }> {
  const raw = join(import.meta.dir, "..", "..", "..", buildDir);
  let pathToExtension = raw.replace(/\\/g, "/");
  let temp: string | null = null;
  // Our own profile folder, so a leaked browser can be found and stopped by its folder name. The
  // auto-generated folder Playwright used before could not be traced back to a process.
  launches += 1;
  const profile = join(tmpdir(), `spectra-pw-profile-${process.pid}-${launches}`);

  if (grantTabs) {
    temp = join(tmpdir(), `spectra-pw-ext-${process.pid}-${launches}`);
    await rm(temp, { recursive: true, force: true });
    await mkdir(temp, { recursive: true });
    await cp(raw, temp, { recursive: true });
    const manifestPath = join(temp, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { permissions: string[] };
    if (!manifest.permissions.includes("tabs")) manifest.permissions.push("tabs");
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    pathToExtension = temp.replace(/\\/g, "/");
    registerFolder(temp);
  }

  const forgetProfile = registerFolder(profile);
  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${pathToExtension}`, `--load-extension=${pathToExtension}`],
      acceptDownloads: true,
      deviceScaleFactor,
    });
  } catch (error) {
    forgetProfile();
    killBrowsersUsing(profile);
    await clearFolder(profile);
    if (temp) await clearFolder(temp);
    throw error;
  }
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 15_000 });
  const extensionId = new URL(worker.url()).host;
  return {
    context,
    extensionId,
    cleanup: async () => {
      forgetProfile();
      await context.close().catch(() => undefined);
      // Any child that outlived the context is stopped before its profile is deleted.
      killBrowsersUsing(profile);
      await clearFolder(profile);
      if (temp) await clearFolder(temp);
    },
  };
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * Writes a pending image through the same single-use IndexedDB handoff the worker uses, so a helper
 * page (annotate.html, copy.html) finds it when it opens. `page` must be on the extension origin.
 */
export async function seedPendingImage(
  page: Page,
  slot: "annotate" | "copy",
  base64: string,
  options: { jobId?: string; filename?: string; mime?: string } = {},
): Promise<void> {
  const meta = { slot, jobId: options.jobId ?? "test", filename: options.filename ?? "test.png", mime: options.mime ?? "image/png" };
  await page.evaluate(async ({ meta, base64 }) => {
    // The real handoff stores a Blob, so the seed builds one too instead of writing base64 text.
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const record = { ...meta, blob: new Blob([bytes], { type: meta.mime }) };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("spectra-pending", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("images")) db.createObjectStore("images", { keyPath: "slot" });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("images", "readwrite");
        tx.objectStore("images").put(record);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, { meta, base64 });
}
