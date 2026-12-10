import type { CaptureMode, FilenameStyle, ImageFormat } from "../shared/types";

/** Keeps letters, digits, underscore and hyphen. Everything else becomes an underscore. */
export function sanitizeFilenamePart(text: string): string {
  const cleaned = text
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 96);
  return cleaned || "capture";
}

/** Local time as YYYY-MM-DD_HH-mm-ss. */
export function formatStamp(date: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

export interface FilenameParts {
  width: number;
  height: number;
  dpr: number;
  mode: CaptureMode;
  format: ImageFormat;
  /** Defaults to "size", the generic name. */
  style?: FilenameStyle;
  /** Custom start, used by the "custom" style and ignored by the others. */
  prefix?: string;
  /** Download subfolder, or "" for the Downloads folder itself. */
  folder?: string;
  /** The page address, used by the "site" style only to read its host name. */
  host?: string;
  /** The page title, used by the "site" style only. */
  title?: string;
}

/**
 * Builds the file name. The default "size" style is generic and never includes the page title
 * or URL; the "site" style uses them only when the user chose it, and its parts are sanitised
 * by the same function as every other part.
 */
export function buildFilename(parts: FilenameParts, now: Date): string {
  const stamp = formatStamp(now);
  const dprLabel = String(parts.dpr).replace(".", "_");
  const width = Math.round(parts.width);
  const height = Math.round(parts.height);
  const size = `${width}x${height}`;
  const generic = `spectra-capture_${size}_dpr${dprLabel}_${parts.mode}_${stamp}`;
  const host = hostLabel(parts.host);
  const title = parts.title ? sanitizeFilenamePart(parts.title) : "";
  const prefix = parts.prefix?.trim() ? sanitizeFilenamePart(parts.prefix) : "spectra";
  let base: string;
  switch (parts.style) {
    case "site":
      base = host
        ? sanitizeFilenamePart(`${host}${title ? `_${title}` : ""}_${stamp}`)
        : sanitizeFilenamePart(generic);
      break;
    case "date":
      base = sanitizeFilenamePart(`${stamp}_${size}_${parts.mode}`);
      break;
    case "custom":
      base = sanitizeFilenamePart(`${prefix}_${size}_${parts.mode}_${stamp}`);
      break;
    default:
      base = sanitizeFilenamePart(generic);
  }
  const folder = sanitizeFolderName(parts.folder ?? "");
  const name = `${base}.${parts.format === "png" ? "png" : "jpg"}`;
  return folder ? `${folder}/${name}` : name;
}

/** The host name of a page address, with its port (localhost:3000), or "". Never the full URL. */
export function hostLabel(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** Keeps one download folder name: no path separators, control characters or dots at the ends. */
export function sanitizeFolderName(folder: string): string {
  return folder
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 40);
}

/** Re-sanitizes a filename read back from storage before it is used for a download. */
export function safeDownloadName(name: string): string {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const base = sanitizeFilenamePart(dot > 0 ? name.slice(0, dot) : name);
  return `${base}.${ext === "jpg" || ext === "jpeg" ? "jpg" : "png"}`;
}

/**
 * Re-sanitizes a stored download path, keeping one optional folder and the file's extension.
 * A stored path is never trusted: every segment is rebuilt from safe parts.
 */
export function safeDownloadPath(name: string): string {
  const parts = name.split("/").filter((part) => part.length > 0);
  const file = parts.pop() ?? "";
  const folder = parts.slice(-1).map((part) => sanitizeFolderName(part)).filter(Boolean).join("/");
  const safeFile = safeDownloadName(file);
  return folder ? `${folder}/${safeFile}` : safeFile;
}
