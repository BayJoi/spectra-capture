import { CaptureError } from "../shared/errors";
import { notifySaved } from "../shared/notify";
import type { OffscreenRequest, OffscreenResponse } from "../shared/messages";
import { watchDownload } from "../shared/download-wait";
import { removeOpfsFile } from "../shared/opfs";

/**
 * Sends the image to the offscreen document in chunks. Each chunk is a multiple of 4 base64
 * characters, so it decodes on its own, and no single message is large.
 */
const CHUNK_CHARS = 4 * 1024 * 1024;
const OFFSCREEN_PATH = "offscreen.html";

const failed = (): CaptureError => new CaptureError("DOWNLOAD_FAILED");

async function ensureOffscreen(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  if (existing.length > 0) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: "Create a temporary local blob URL so the browser can save the captured image.",
  });
}

const send = <T extends OffscreenResponse>(message: OffscreenRequest): Promise<T> =>
  chrome.runtime.sendMessage<OffscreenRequest, T>(message);

/** Starts the download from a blob URL and waits until Chrome reports it complete. */
async function downloadBlobUrl(url: string, filename: string, saveAs: boolean): Promise<void> {
  // When saveAs is off we omit the field so the browser's own preference governs.
  const downloadId = await chrome.downloads
    .download({ url, filename, conflictAction: "uniquify", ...(saveAs ? { saveAs: true } : {}) })
    .catch(() => {
      throw failed();
    });
  if ((await watchDownload(downloadId)) !== "complete") throw failed();
  void notifySaved(downloadId, filename);
}

/** Saves the image through a blob URL in the offscreen document, then releases the blob and closes the document. */
export async function saveImage(
  jobId: string,
  base64: string,
  mime: string,
  filename: string,
  saveAs = false,
): Promise<void> {
  await ensureOffscreen();
  try {
    if (!(await send({ target: "offscreen", type: "BEGIN", jobId, mime })).ok) throw failed();
    for (let offset = 0; offset < base64.length; offset += CHUNK_CHARS) {
      const data = base64.slice(offset, offset + CHUNK_CHARS);
      if (!(await send({ target: "offscreen", type: "CHUNK", jobId, data })).ok) throw failed();
    }
    const finished = await send({ target: "offscreen", type: "FINISH", jobId });
    if (!finished.ok || !finished.url) throw failed();
    await downloadBlobUrl(finished.url, filename, saveAs);
  } finally {
    await send({ target: "offscreen", type: "RELEASE", jobId }).catch(() => undefined);
    await chrome.offscreen.closeDocument().catch(() => undefined);
  }
}

/** Saves a streaming PNG from OPFS: the offscreen document opens the same file for the download. */
export async function saveStreamedImage(
  jobId: string,
  filePath: string,
  mime: string,
  filename: string,
  saveAs = false,
): Promise<void> {
  await ensureOffscreen();
  try {
    const opened = await send({ target: "offscreen", type: "OPEN_FILE", jobId, path: filePath, mime });
    if (!opened.ok || !opened.url) throw failed();
    await downloadBlobUrl(opened.url, filename, saveAs);
  } finally {
    await send({ target: "offscreen", type: "RELEASE", jobId }).catch(() => undefined);
    await removeOpfsFile(filePath).catch(() => undefined);
    await chrome.offscreen.closeDocument().catch(() => undefined);
  }
}
