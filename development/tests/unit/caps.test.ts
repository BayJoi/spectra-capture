import { describe, expect, test } from "bun:test";
import {
  CANVAS_MAX_PIXELS,
  CANVAS_MAX_SIDE,
  STREAM_MAX_PIXELS,
  capsForDevice,
  capsForFormat,
  DEFAULT_CAPS,
  needsStreamingPng,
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
    // Chromium's fixed canvas limits: 65,535 px per side and 2^28 px total.
    expect(CANVAS_MAX_SIDE).toBe(65_535);
    expect(CANVAS_MAX_PIXELS).toBe(268_435_456);
    expect(DEFAULT_CAPS.maxSide).toBe(16384);
    expect(DEFAULT_CAPS.maxSingleShotPixels).toBeLessThan(CANVAS_MAX_PIXELS);
    expect(DEFAULT_CAPS.maxTilePixels).toBeLessThan(DEFAULT_CAPS.maxSingleShotPixels);
    // A small machine gets lighter tiles; a fast desktop keeps the full 24 MP tile.
    expect(capsForDevice(2, 16384, 8).maxTilePixels).toBe(4_000_000);
    expect(capsForDevice(4, 16384, 8).maxTilePixels).toBe(12_000_000);
    expect(capsForDevice(8, 16384, 12).maxTilePixels).toBe(16_000_000);
    expect(capsForDevice(32, 16384, 12).maxTilePixels).toBe(24_000_000);
  });

  test("Max PNG extends only PNG past the canvas area and RAM budget", () => {
    const small = capsForDevice(2);
    expect(STREAM_MAX_PIXELS).toBe(CANVAS_MAX_SIDE * CANVAS_MAX_SIDE);
    expect(capsForFormat(small, "png", false)).toEqual(small);
    expect(capsForFormat(small, "jpeg", true)).toEqual(small);
    const extended = capsForFormat(small, "png", true);
    expect(extended.maxPixels).toBe(STREAM_MAX_PIXELS);
    expect(extended.confirmPixels).toBe(small.confirmPixels);
    // A 2 GB machine requests streaming for PNG over its 25 MP budget, even inside the canvas.
    expect(needsStreamingPng(6000, 5000, small)).toBe(true);
    expect(needsStreamingPng(4000, 4000, small)).toBe(false);
    // The canvas area alone also triggers it: 32,767 × 8,193 = 268.46 MP is just past 2^28.
    const large = capsForDevice(32);
    expect(needsStreamingPng(32_767, 8_193, large)).toBe(true);
    expect(needsStreamingPng(65_535, 4_096, large)).toBe(false);
  });

  test("only a believable GPU answer is used", () => {
    expect(sanitizeMaxSide(16384)).toBe(16384);
    expect(sanitizeMaxSide(8192.7)).toBe(8192);
    // Hardware can report more than the old 32,767 figure; the Chromium canvas side is 65,535.
    expect(sanitizeMaxSide(40000)).toBe(40000);
    expect(sanitizeMaxSide(65_535)).toBe(65_535);
    for (const bad of [0, 1024, 65_536, 70000, -16384, NaN, Infinity, "16384", null, undefined]) {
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
