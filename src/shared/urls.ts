/** URL scheme classification shared by the popup (fail fast) and the worker (trust boundary). */
import type { ErrorCode } from "./errors";

export type UrlKind = "web" | "local" | "restricted" | "none";

export function urlProtocol(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol;
  } catch {
    return null;
  }
}

export function classifyUrl(url: string | undefined): UrlKind {
  const protocol = urlProtocol(url);
  if (protocol === "http:" || protocol === "https:") return "web";
  if (protocol === "file:" || protocol === "chrome-extension:" || protocol === "moz-extension:") return "local";
  if (protocol === null) return "none";
  return "restricted";
}

export function isCapturableUrl(url: string | undefined): boolean {
  return classifyUrl(url) === "web";
}

export function isLocalOrExtensionUrl(url: string | undefined): boolean {
  return classifyUrl(url) === "local";
}

/** Browser stores run as normal https pages but refuse extension capture at attach time. */
export function isStorePage(url: string | undefined): boolean {
  try {
    const parsed = new URL(url ?? "");
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (parsed.hostname === "chromewebstore.google.com") return true;
    if (parsed.hostname === "chrome.google.com" && parsed.pathname.startsWith("/webstore")) return true;
    return parsed.hostname === "microsoftedge.microsoft.com" && parsed.pathname.startsWith("/addons");
  } catch {
    return false;
  }
}

/** The precise user-facing reason a tab cannot be captured, or null when it can. */
export function unsupportedErrorCode(url: string | undefined): ErrorCode | null {
  const kind = classifyUrl(url);
  if (kind === "web") return isStorePage(url) ? "RESTRICTED_URL" : null;
  if (kind === "local") return urlProtocol(url) === "file:" ? "LOCAL_FILE" : "EXTENSION_PAGE";
  return "RESTRICTED_URL";
}
