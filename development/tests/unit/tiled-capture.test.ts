import { describe, expect, test } from "bun:test";
import { tilePlan } from "../../../src/capture/tiled-capture";
import { LIMITS } from "../../../src/validation/dimensions";
import { capsForDevice, DEFAULT_CAPS } from "../../../src/shared/caps";

/** CSS height of one tile at a density: the whole page is taller than any tile. */
const tileHeight = (dpr: number, caps = DEFAULT_CAPS): number =>
  tilePlan(1, 1_000_000, dpr, caps)[0]?.height ?? 0;

describe("tiled capture tile height", () => {
  for (const dpr of [1, 1.5, 2, 3]) {
    test(`stays under the per-side device-pixel cap at ${dpr}x`, () => {
      expect(tileHeight(dpr) * dpr).toBeLessThanOrEqual(LIMITS.maxOutputSide);
    });
  }

  test("shrinks as density grows", () => {
    expect(tileHeight(3)).toBeLessThan(tileHeight(1));
  });
});

describe("tiled capture grid", () => {
  const caps = capsForDevice(32);

  test("1366 × 768 at 6× is a grid of repeatable tiles that cover it exactly", () => {
    const tiles = tilePlan(1366, 768, 6, caps);
    expect(tiles.length).toBeGreaterThan(1);
    // Every column starts at 0 and ends at the right edge, with no gap and no overlap.
    const firstRow = tiles.filter((t) => t.y === 0);
    expect(firstRow[0]?.x).toBe(0);
    expect(firstRow.reduce((sum, t) => sum + t.width, 0)).toBe(1366);
    // The rows are equal in shape: every row has the same number of tiles as the first.
    const rows = new Set(tiles.map((t) => t.y));
    for (const y of rows) expect(tiles.filter((t) => t.y === y)).toHaveLength(firstRow.length);
    expect(tiles.reduce((sum, t) => sum + t.width * t.height, 0)).toBe(1366 * 768);
    for (const tile of tiles) {
      expect(Math.round(tile.width * 6)).toBeLessThanOrEqual(caps.maxSide);
    }
  });

  test("13.5× stays under the GPU side cap and the tile budget", () => {
    const small = { ...caps, maxSide: 8192 };
    for (const tile of tilePlan(1366, 768, 13.5, small)) {
      expect(Math.round(tile.width * 13.5)).toBeLessThanOrEqual(8192);
      expect(Math.round(tile.height * 13.5)).toBeLessThanOrEqual(8192);
      expect(Math.round(tile.width * 13.5) * Math.round(tile.height * 13.5)).toBeLessThanOrEqual(small.maxTilePixels);
    }
  });

  test("a wide page gets columns, so no tile is wider than the cap", () => {
    const tiles = tilePlan(3000, 200, 6, caps);
    expect(new Set(tiles.map((t) => t.x)).size).toBeGreaterThan(1);
    expect(tiles.every((t) => Math.round(t.width * 6) <= caps.maxSide)).toBe(true);
  });

  test("an exact multiple of the tile height has no empty remainder row", () => {
    const height = tileHeight(1, caps);
    const tiles = tilePlan(400, height * 3, 1, caps);
    expect(tiles).toHaveLength(3);
    expect(tiles[2]?.height).toBe(height);
  });

  test("a page that fits one tile is one tile", () => {
    expect(tilePlan(400, 300, 1, caps)).toEqual([{ x: 0, y: 0, width: 400, height: 300 }]);
  });

  test("empty sizes produce no tiles", () => {
    expect(tilePlan(0, 300, 2, caps)).toEqual([]);
    expect(tilePlan(400, 0, 2, caps)).toEqual([]);
  });
});
