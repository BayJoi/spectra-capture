/**
 * Waits for one download to settle, and says how it ended:
 * - `complete`: the browser finished writing the file.
 * - `failed`: it was interrupted, or nothing settled within the timeout.
 * - `pending`: still running at the timeout, so the file may yet appear.
 *
 * The three callers (worker save, copy page, editor save) used to keep their own copies of this
 * listener, the initial state check and the timer; this is the one place that rule lives.
 */
export type DownloadOutcome = "complete" | "failed" | "pending";

export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000;

/**
 * Saves a blob through a temporary object URL and says how the download ended. The URL is revoked
 * once the file is written, or after a long grace period when the browser is still writing it.
 * The copy page and the editor each kept their own copy of this sequence.
 */
export async function saveBlob(
  blob: Blob,
  filename: string,
  timeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
): Promise<DownloadOutcome | "start-failed"> {
  const url = URL.createObjectURL(blob);
  let outcome: DownloadOutcome | "start-failed";
  try {
    const id = await chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false });
    outcome = await watchDownload(id, timeoutMs);
  } catch {
    outcome = "start-failed";
  }
  // Nothing is reading the URL when the download never started, so it goes at once.
  if (outcome === "start-failed") {
    URL.revokeObjectURL(url);
    return outcome;
  }
  setTimeout(() => URL.revokeObjectURL(url), outcome === "complete" ? 1_000 : 60_000);
  return outcome;
}

export function watchDownload(id: number, timeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS): Promise<DownloadOutcome> {
  return new Promise<DownloadOutcome>((resolve) => {
    let settled = false;
    const finish = (outcome: DownloadOutcome): void => {
      if (settled) return;
      settled = true;
      chrome.downloads.onChanged.removeListener(listener);
      clearTimeout(timer);
      resolve(outcome);
    };
    const listener = (delta: chrome.downloads.DownloadDelta): void => {
      if (delta.id !== id || !delta.state) return;
      if (delta.state.current === "complete") finish("complete");
      else if (delta.state.current === "interrupted") finish("failed");
    };
    const timer = setTimeout(() => finish("pending"), timeoutMs);
    chrome.downloads.onChanged.addListener(listener);
    // The download can finish before the listener exists; check the current state once. A late
    // answer cannot win over the timer, because finish() only settles once.
    chrome.downloads
      .search({ id })
      .then(([item]) => {
        if (item?.state === "complete") finish("complete");
        else if (item?.state === "interrupted") finish("failed");
      })
      .catch(() => undefined);
  });
}
