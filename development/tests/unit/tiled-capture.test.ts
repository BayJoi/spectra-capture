import { describe, expect, test } from "bun:test";
import { tileCssHeight, tileSlices } from "../../../src/capture/tiled-capture";
import { LIMITS } from "../../../src/validation/dimensions";

describe("tiled capture tile height", () => {
  for (const dpr of [1, 1.5, 2, 3]) {
    test(`stays under the per-side device-pixel cap at ${dpr}x`, () => {
      expect(tileCssHeight(dpr) * dpr).toBeLessThanOrEqual(LIMITS.maxOutputSide);
    });
  }

  test("shrinks as density grows", () => {
    expect(tileCssHeight(3)).toBeLessThan(tileCssHeight(1));
  });
});

describe("tiled capture slice plan", () => {
  test("starts with the first screen, then repeats normal tiles", () => {
    const slices = tileSlices(3000, 900, 800);
    expect(slices[0]).toBe(800);
    expect(slices.slice(1).every((height) => height <= 800)).toBe(true);
    expect(slices.reduce((sum, height) => sum + height, 0)).toBe(3000);
  });

  test("keeps a two-screen page's first screen in one slice", () => {
    const slices = tileSlices(1900, 900, 16384);
    expect(slices).toEqual([900, 1000]);
  });

  test("a page that fits in one screen is a single slice", () => {
    expect(tileSlices(700, 900, 16384)).toEqual([700]);
  });

  test("empty or invalid sizes produce no slices", () => {
    expect(tileSlices(0, 900, 16384)).toEqual([]);
    expect(tileSlices(900, 0, 0)).toEqual([]);
  });
});
