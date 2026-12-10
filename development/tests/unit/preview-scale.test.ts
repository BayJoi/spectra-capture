import { describe, expect, test } from "bun:test";
import {
  CUSTOM_DEFAULT_PERCENT,
  DEFAULT_PREVIEW,
  parsePreviewSetting,
  previewScaleFor,
  previewSummary,
} from "../../../src/shared/preview-scale";

describe("editor preview resolution", () => {
  test("full resolution draws at 1:1", () => {
    expect(previewScaleFor({ choice: "full", percent: 30 })).toBe(1);
    expect(previewSummary({ choice: "full", percent: 30 })).toBe("Full resolution");
  });

  test("each fixed choice is its own divisor", () => {
    expect(previewScaleFor({ choice: "half", percent: 50 })).toBe(2);
    expect(previewScaleFor({ choice: "third", percent: 50 })).toBe(3);
    expect(previewScaleFor({ choice: "quarter", percent: 50 })).toBe(4);
  });

  test("a custom percentage is the divisor for that fraction of the capture", () => {
    expect(previewScaleFor({ choice: "custom", percent: 50 })).toBe(2);
    expect(previewScaleFor({ choice: "custom", percent: 100 })).toBe(1);
    expect(previewScaleFor({ choice: "custom", percent: 75 })).toBeCloseTo(1.33, 2);
    expect(previewScaleFor({ choice: "custom", percent: 20 })).toBe(5);
  });

  test("a custom percentage is clamped, not trusted", () => {
    expect(previewScaleFor({ choice: "custom", percent: 5 })).toBe(5);
    expect(previewScaleFor({ choice: "custom", percent: 400 })).toBe(1);
    expect(previewScaleFor({ choice: "custom", percent: Number.NaN })).toBe(100 / CUSTOM_DEFAULT_PERCENT);
    expect(previewScaleFor({ choice: "custom", percent: "60" as unknown as number })).toBeCloseTo(1.67, 2);
  });

  test("storage values are validated, and anything else is full resolution", () => {
    expect(parsePreviewSetting({ choice: "quarter", percent: 60 })).toEqual({ choice: "quarter", percent: 60 });
    expect(parsePreviewSetting({ choice: "eight", percent: 60 })).toEqual({ choice: "full", percent: 60 });
    expect(parsePreviewSetting({ percent: 10 })).toEqual({ choice: "full", percent: 20 });
    expect(parsePreviewSetting("half")).toEqual(DEFAULT_PREVIEW);
    expect(parsePreviewSetting(null)).toEqual(DEFAULT_PREVIEW);
    expect(parsePreviewSetting(undefined)).toEqual(DEFAULT_PREVIEW);
  });

  test("the summary names the reduction the user sees", () => {
    expect(previewSummary({ choice: "half", percent: 50 })).toBe("Preview 50%");
    expect(previewSummary({ choice: "quarter", percent: 50 })).toBe("Preview 25%");
    expect(previewSummary({ choice: "custom", percent: 60 })).toBe("Preview 60%");
  });
});
