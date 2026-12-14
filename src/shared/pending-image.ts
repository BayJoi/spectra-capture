/**
 * Hands a captured image from the service worker to the annotate/copy tabs.
 *
 * `chrome.storage.session` is capped at 10 MB, which a high-density PNG exceeds as base64.
 * IndexedDB lives on the same extension origin, needs no extra permission, and has a much larger
 * quota, so the image is stored as one record and removed the first time a page reads it. The
 * record holds the image as a Blob, which IndexedDB stores as bytes: a base64 string would be a
 * third larger in memory and would have to be decoded again in the editor.
 * Each consuming page owns a distinct slot, so enabling "annotate" and "copy" together opens two
 * independent tabs without them fighting over one record.
 */

export type PendingSlot = "annotate" | "copy";

const DB_NAME = "spectra-pending";
const DB_VERSION = 1;
const STORE = "images";

export interface PendingImage {
  jobId: string;
  /** The encoded image itself. IndexedDB keeps it as bytes, not as text. */
  blob: Blob;
  mime: "image/png" | "image/jpeg";
  filename: string;
}

interface PendingRecord extends PendingImage {
  slot: PendingSlot;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error("Could not open the pending-image database"));
    };
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      fail(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "slot" });
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
    request.onerror = () => fail(request.error);
    request.onblocked = () => fail(new Error("The pending-image database is blocked by another tab"));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Pending-image read failed"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Pending-image write failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Pending-image write aborted"));
  });
}

function isRecord(value: unknown): value is PendingRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<PendingRecord>;
  return (record.mime === "image/png" || record.mime === "image/jpeg")
    && record.blob instanceof Blob
    && record.blob.size > 0
    && typeof record.filename === "string";
}

export async function writePendingImage(image: PendingImage, slot: PendingSlot = "annotate"): Promise<void> {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, "readwrite");
    const record: PendingRecord = { ...image, slot };
    transaction.objectStore(STORE).put(record);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function readPendingImage(slot: PendingSlot = "annotate"): Promise<PendingImage | null> {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const value = await requestResult<unknown>(store.get(slot));
    store.delete(slot);
    await transactionDone(transaction);
    if (!isRecord(value)) return null;
    return {
      jobId: typeof value.jobId === "string" ? value.jobId : "",
      blob: value.blob,
      mime: value.mime,
      filename: value.filename || "spectra-capture.png",
    };
  } finally {
    db.close();
  }
}
