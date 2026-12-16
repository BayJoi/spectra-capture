import { decodeBase64 } from "../shared/base64";
import type { OffscreenRequest, OffscreenResponse } from "../shared/messages";
import { getOpfsFile, removeOpfsFile } from "../shared/opfs";

/** Blob parts are held per job. They are dropped as soon as the blob URL is created. */
const jobs = new Map<string, { mime: string; parts: Uint8Array<ArrayBuffer>[]; url?: string; path?: string }>();

async function handle(message: OffscreenRequest): Promise<OffscreenResponse> {
  switch (message.type) {
    case "BEGIN":
      jobs.set(message.jobId, { mime: message.mime, parts: [] });
      return { ok: true };
    case "CHUNK": {
      const job = jobs.get(message.jobId);
      if (!job || message.data.length > 8 * 1024 * 1024) return { ok: false, reason: "bad-chunk" };
      job.parts.push(decodeBase64(message.data));
      return { ok: true };
    }
    case "FINISH": {
      const job = jobs.get(message.jobId);
      if (!job) return { ok: false, reason: "unknown-job" };
      const blob = new Blob(job.parts, { type: job.mime });
      job.parts = [];
      job.url = URL.createObjectURL(blob);
      return { ok: true, url: job.url };
    }
    case "OPEN_FILE": {
      // A streaming PNG already on OPFS: make a blob URL that points at the file, without copying
      // its bytes into the worker or into this document's memory.
      try {
        const file = await getOpfsFile(message.path, message.mime);
        const url = URL.createObjectURL(file);
        jobs.set(message.jobId, { mime: message.mime, parts: [], url, path: message.path });
        return { ok: true, url };
      } catch {
        return { ok: false, reason: "open-file" };
      }
    }
    case "RELEASE": {
      const job = jobs.get(message.jobId);
      if (job?.url) URL.revokeObjectURL(job.url);
      if (job?.path) await removeOpfsFile(job.path);
      jobs.delete(message.jobId);
      return { ok: true };
    }
  }
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (typeof message !== "object" || message === null || (message as { target?: unknown }).target !== "offscreen") {
    return false;
  }
  handle(message as OffscreenRequest)
    .then(sendResponse)
    .catch(() => sendResponse({ ok: false, reason: "offscreen-error" }));
  // Keep the channel open for the async OPFS lookup and cleanup.
  return true;
});
