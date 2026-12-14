import { describe, expect, test } from "bun:test";
import {
  CANVAS_MAX_PIXELS,
  capsForDevice,
  DEFAULT_CAPS,
  probedMaxSide,
  sanitizeMaxSide,
} from "../../../src/shared/caps";

describe("caps", () => {
  test("the pixel budget follows the reported RAM, with a floor and the canvas ceiling", () => {
    expect(capsForDevice(2).maxPixels).toBe(25_000_000);
    expect(capsForDevice(8).maxPixels).toBe(100_000_000);
    // 32 GB would allow 400 MP on paper, but the canvas itself stops at 268 MP.
    expect(capsForDevice(32).maxPixels).toBe(CANVAS_MAX_PIXELS);
    expect(capsForDevice(128).maxPixels).toBe(CANVAS_MAX_PIXELS);
    expect(capsForDevice().maxPixels).toBe(100_000_000);
  });

  test("confirmation starts at 40 MP or 40% of the budget, whichever is larger", () => {
    expect(capsForDevice(2).confirmPixels).toBe(40_000_000);
    expect(capsForDevice(32).confirmPixels).toBe(107_374_182);
  });

  test("the single-shot and tile caps stay below the canvas limits", () => {
    expect(DEFAULT_CAPS.maxSide).toBe(16384);
    expect(DEFAULT_CAPS.maxSingleShotPixels).toBeLessThan(CANVAS_MAX_PIXELS);
    expect(DEFAULT_CAPS.maxTilePixels).toBeLessThan(DEFAULT_CAPS.maxSingleShotPixels);
  });

  test("only a believable GPU answer is used", () => {
    expect(sanitizeMaxSide(16384)).toBe(16384);
    expect(sanitizeMaxSide(8192.7)).toBe(8192);
    for (const bad of [0, 1024, 40000, -16384, NaN, Infinity, "16384", null, undefined]) {
      expect(sanitizeMaxSide(bad)).toBeNull();
    }
  });

  test("the probe result is read from Runtime.evaluate", () => {
    expect(probedMaxSide({ result: { value: 16384 } })).toBe(16384);
    expect(probedMaxSide({ result: { value: 0 } })).toBeNull();
    expect(probedMaxSide({ result: {} })).toBeNull();
    expect(probedMaxSide(null)).toBeNull();
  });
});
