/**
 * Copy page: reads the pending capture from the shared single-use IndexedDB record and writes it to
 * the system clipboard as image/png. A JPEG source is converted through a canvas first, because
 * Chromium's clipboard only accepts PNG for image writes. Save is offered as a fallback on any
 * failure. The tab closes only after a countdown that the user can see and stop.
 */

export {};

import { closeCountdown } from "../shared/auto-close";
import { base64ToBlob } from "../shared/base64";
import { saveBlob } from "../shared/download-wait";
import { applyMotionPreference } from "../shared/motion-pref";
import { el } from "../shared/dom";
import { readPendingImage, type PendingImage } from "../shared/pending-image";
import { safeDownloadPath } from "../validation/filename";

type StatusState = "loading" | "success" | "error" | "empty";

const thumb = el<HTMLImageElement>("thumb");
const previewMeta = el<HTMLElement>("preview-meta");
const statusPanel = el<HTMLElement>("status-panel");
const statusTitle = el<HTMLElement>("status-title");
const statusDetail = el<HTMLElement>("status-detail");
const statusLive = el<HTMLElement>("status-live");
const keepOpen = el<HTMLInputElement>("keep-open");
const closeHint = el<HTMLElement>("close-hint");
const retryBtn = el<HTMLButtonElement>("retry-copy");
const downloadBtn = el<HTMLButtonElement>("download");

let pending: PendingImage | null = null;
let blob: Blob | null = null;
let thumbUrl: string | null = null;
/**
 * Counts down to closing this tab. Only an untouched page is closed: a click or a key cancels the
 * countdown for good, and the checkbox is read again at zero, so the tab never vanishes under the
 * user's hands and "Keep this tab open" is always reachable.
 */
const closeTimer = closeCountdown({
  tick: (seconds) => {
    closeHint.textContent = `This tab closes in ${seconds} s. Tick Keep this tab open to stay.`;
  },
  stay: () => {
    closeHint.textContent = "This tab stays open.";
  },
  keepOpen: () => keepOpen.checked,
});

/**
 * Re-encodes any image blob as a PNG, which is the only image type the clipboard accepts.
 * createImageBitmap is part of every Chromium this extension can load, so there is no Image fallback.
 */
async function toPng(source: Blob): Promise<Blob> {
  const canvas = document.createElement("canvas");
  const bitmap = await createImageBitmap(source);
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas context");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("PNG encode failed"));
    }, "image/png");
  });
}

function setStatus(state: StatusState, title: string, detail: string): void {
  statusPanel.dataset.state = state;
  statusTitle.textContent = title;
  statusDetail.textContent = detail;
  statusLive.textContent = `${title}. ${detail}`.trim();
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Starts counting down to closing this tab, unless the user already asked to keep it open. */
function closeWhenDone(): void {
  if (keepOpen.checked) return;
  closeTimer.start();
}

async function doCopy(): Promise<void> {
  if (!blob) return;
  retryBtn.disabled = true;
  setStatus("loading", "Copying…", "Writing the image to the clipboard");
  try {
    const png = blob.type === "image/png" ? blob : await toPng(blob);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    setStatus("success", "Copied to clipboard", "You can paste it anywhere with Ctrl+V.");
    closeWhenDone();
  } catch {
    // Nothing was copied, so nothing counts down: the page stays open for the Save button.
    closeHint.textContent = "This tab stays open.";
    setStatus("error", "Couldn't copy — use Save instead", "The browser blocked clipboard access. Save the image with the button below.");
  } finally {
    retryBtn.disabled = false;
  }
}

async function doDownload(): Promise<void> {
  if (!blob) return;
  downloadBtn.disabled = true;
  setStatus("loading", "Saving…", "Writing the image to your Downloads folder");
  // Report what the download actually did: a started download is not a saved file.
  const outcome = await saveBlob(blob, safeDownloadPath(pending?.filename ?? "spectra-capture.png"), 30_000);
  downloadBtn.disabled = false;
  if (outcome === "start-failed") {
    setStatus("error", "Could not save", "Check your download settings and try again.");
    return;
  }
  if (outcome === "failed") {
    setStatus("error", "Could not save", "The download was interrupted. Try again, or use Copy instead.");
    return;
  }
  if (outcome === "complete") setStatus("success", "Saved to Downloads", "The image was saved instead of copied.");
  else setStatus("success", "Saving to Downloads…", "Your browser is still writing the file; check your Downloads folder.");
}

function wire(): void {
  retryBtn.addEventListener("click", () => void doCopy());
  downloadBtn.addEventListener("click", () => void doDownload());
  keepOpen.addEventListener("change", () => {
    if (keepOpen.checked) closeTimer.cancel();
  });
  window.addEventListener("pagehide", () => {
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
  });
}

async function init(): Promise<void> {
  await applyMotionPreference();

  try {
    pending = await readPendingImage("copy");
  } catch {
    pending = null;
  }
  if (!pending) {
    closeHint.hidden = true;
    setStatus("empty", "No image to copy", "Go back to the popup and capture a screenshot first.");
    return;
  }

  try {
    blob = base64ToBlob(pending.base64, pending.mime);
    thumbUrl = URL.createObjectURL(blob);
    thumb.src = thumbUrl;
    thumb.hidden = false;
    previewMeta.textContent = `${pending.mime === "image/png" ? "PNG" : "JPEG"} · ${formatBytes(blob.size)}`;
    retryBtn.disabled = false;
    downloadBtn.disabled = false;
  } catch {
    setStatus("error", "Couldn't read the image", "The captured data was invalid. Capture a new screenshot.");
    return;
  }

  await doCopy();
}

wire();
void init().catch((error: unknown) => {
  console.error("Spectra Capture: copy page failed", error);
  setStatus("error", "Couldn't copy", "Something went wrong. Try saving the image instead.");
});
