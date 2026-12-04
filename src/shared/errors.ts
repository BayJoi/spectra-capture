import { en } from "../i18n/en";

/** Stable error categories. Each one has a default English message in en.ts. */
export type ErrorCode =
  | "INVALID_INPUT"
  | "NO_ACTIVE_TAB"
  | "LOCAL_FILE"
  | "EXTENSION_PAGE"
  | "RESTRICTED_URL"
  | "DEBUGGER_BUSY"
  | "POLICY_BLOCKED"
  | "ATTACH_FAILED"
  | "DETACHED"
  | "PROTOCOL"
  | "TIMEOUT"
  | "NAVIGATED"
  | "TOO_LARGE"
  | "CONFIRM_REQUIRED"
  | "IMAGE_INVALID"
  | "DOWNLOAD_FAILED"
  | "BUSY"
  | "INTERRUPTED"
  | "SELECTION_CANCELLED"
  | "SELECTION_FAILED"
  | "CAPTURE_FAILED"
  | "UNKNOWN";

/**
 * Normalises any thrown value into a CaptureError so the Console never collapses a real browser
 * failure into a generic "Unexpected error". URLs and filesystem paths are stripped first — the
 * raw browser message may contain the page address, which must never reach the log.
 */
export function toCaptureError(err: unknown): CaptureError {
  if (err instanceof CaptureError) return err;
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const safe = raw
    .replace(/https?:\/\/[^\s"'<)]+/gi, "[url]")
    .replace(/(?:file|chrome-extension|chrome):\/\/[^\s"'<)]+/gi, "[restricted-url]");
  return new CaptureError("CAPTURE_FAILED", `A browser step failed: ${safe}`);
}

export class CaptureError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, number>;

  constructor(code: ErrorCode, message: string = en.errors[code], details: Record<string, number> = {}) {
    super(message);
    this.name = "CaptureError";
    this.code = code;
    this.details = details;
  }
}
