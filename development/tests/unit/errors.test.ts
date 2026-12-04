import { describe, expect, test } from "bun:test";
import { CaptureError, toCaptureError } from "../../../src/shared/errors";

describe("toCaptureError", () => {
  test("keeps a CaptureError unchanged", () => {
    const original = new CaptureError("RESTRICTED_URL");
    expect(toCaptureError(original)).toBe(original);
  });

  test("maps a plain browser error to a useful code and strips URLs", () => {
    const mapped = toCaptureError(new Error("Cannot navigate to https://secret.example/private?token=abc"));
    expect(mapped).toBeInstanceOf(CaptureError);
    expect(mapped.code).toBe("CAPTURE_FAILED");
    expect(mapped.message).not.toContain("secret.example");
    expect(mapped.message).toContain("[url]");
  });

  test("handles non-Error thrown values", () => {
    expect(toCaptureError("just a string").code).toBe("CAPTURE_FAILED");
  });
});
