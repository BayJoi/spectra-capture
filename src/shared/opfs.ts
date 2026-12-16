/**
 * Small helpers around the Origin Private File System. Streaming PNG uses these to write a file
 * on disk in small pieces, so a very large capture does not need a matching amount of RAM.
 * Only the extension's own origin is used; nothing is uploaded.
 */
export const STREAM_FILE_PREFIX = "spectra-stream-";

function storageDirectory(): Promise<FileSystemDirectoryHandle> {
  const storage = navigator.storage as StorageManager & {
    getDirectory?: () => Promise<FileSystemDirectoryHandle>;
  };
  if (typeof storage?.getDirectory !== "function") {
    return Promise.reject(new Error("Origin private file storage is not available."));
  }
  return storage.getDirectory();
}

/** A stable, filesystem-safe name for one streaming job. */
export function streamFileName(jobId: string): string {
  const safe = String(jobId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) || "capture";
  return `${STREAM_FILE_PREFIX}${safe}.png`;
}

/** True for names this module creates; used before deleting a path read from a message. */
export function isStreamFileName(name: string): boolean {
  return /^spectra-stream-[A-Za-z0-9_-]{1,80}\.png$/.test(name);
}

export interface OpfsSink {
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/** Opens an OPFS file for streaming writes. The file starts empty. */
export async function openOpfsSink(path: string): Promise<OpfsSink> {
  if (!isStreamFileName(path)) throw new Error("Invalid stream file name.");
  const root = await storageDirectory();
  await root.removeEntry(path).catch(() => undefined);
  const handle = await root.getFileHandle(path, { create: true });
  const writable = await handle.createWritable();
  let done = false;
  return {
    async write(bytes: Uint8Array): Promise<void> {
      await writable.write(bytes as unknown as Parameters<typeof writable.write>[0]);
    },
    async close(): Promise<void> {
      if (done) return;
      done = true;
      await writable.close();
    },
    async abort(): Promise<void> {
      if (done) return;
      done = true;
      await writable.abort().catch(() => undefined);
      await root.removeEntry(path).catch(() => undefined);
    },
  };
}

/** Reads the first `length` bytes of an OPFS file, or the whole file when `length` is omitted. */
export async function readOpfsBytes(path: string, length?: number): Promise<Uint8Array> {
  if (!isStreamFileName(path)) throw new Error("Invalid stream file name.");
  const root = await storageDirectory();
  const handle = await root.getFileHandle(path);
  const file = await handle.getFile();
  const slice = typeof length === "number" ? file.slice(0, length) : file;
  return new Uint8Array(await slice.arrayBuffer());
}

/** Returns a Blob for an OPFS stream file, used by the offscreen document to make a blob URL. */
export async function getOpfsFile(path: string, mime: string): Promise<Blob> {
  if (!isStreamFileName(path)) throw new Error("Invalid stream file name.");
  const root = await storageDirectory();
  const handle = await root.getFileHandle(path);
  const file = await handle.getFile();
  if (file.type === mime) return file;
  return file.slice(0, file.size, mime);
}

/** Deletes an OPFS stream file. Missing files are ignored. */
export async function removeOpfsFile(path: string): Promise<void> {
  if (!isStreamFileName(path)) return;
  const root = await storageDirectory();
  await root.removeEntry(path).catch(() => undefined);
}
