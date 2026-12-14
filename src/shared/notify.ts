import { en } from "../i18n/en";
import { loadPrefs } from "../settings/settings-store";
import { chromeKv } from "./kv";

/**
 * Best-effort confirmation that a screenshot was saved. Chrome does not always open its downloads
 * shelf for programmatic downloads, so a system notification gives the user reliable feedback.
 * It never fails a capture: a notification error or unsupported API silently no-ops, and a failed
 * preference read keeps the default (on).
 */
export async function notifySaved(downloadId: number, filename: string): Promise<void> {
  // The Settings tab lets the user turn these off. Read the saved preference in the worker so the
  // choice applies to the notification itself, without adding a field to the capture options.
  const prefs = await loadPrefs(chromeKv(chrome.storage.local)).catch(() => null);
  if (prefs?.notifications === false) return;

  let message = filename;
  try {
    const [item] = await chrome.downloads.search({ id: downloadId });
    if (item?.filename) message = item.filename;
  } catch {
    // Keep the filename we already have.
  }

  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon-48.png"),
      title: "Spectra Capture — saved",
      message,
    });
  } catch {
    // Notifications are optional feedback, never a reason to fail a save.
  }
}

/**
 * Warns that a shortcut started a large capture. A shortcut has no popup to show the size, time and
 * memory warning in, so a system notification carries it. Best effort, like every notification.
 */
export async function notifyLargeStart(pixels: number): Promise<void> {
  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon-48.png"),
      title: "Spectra Capture — large picture",
      message: en.logs.largeStart(String(Math.round(pixels / 1e6 * 10) / 10)),
    });
  } catch {
    // A notification is best effort; the capture still runs.
  }
}

/**
 * Explains a capture that a keyboard shortcut started but could not finish, since nothing else is
 * visible without the popup. Errors are always reported: the Save notifications switch only
 * controls the confirmation after a save. A notification failure is still never an error.
 */
export async function notifyFailure(code: keyof typeof en.errors): Promise<void> {
  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon-48.png"),
      title: "Spectra Capture — not captured",
      message: en.errors[code] ?? en.errors.UNKNOWN,
    });
  } catch {
    // The Console still has the entry; a notification is best effort.
  }
}
