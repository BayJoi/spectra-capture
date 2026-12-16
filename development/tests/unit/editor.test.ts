import { describe, expect, test } from "bun:test";
import { EDITOR_LARGE_SIDE, isLargeEditorImage } from "../../../src/shared/editor";
import { planStream } from "../../../src/capture/streaming-capture";
import { readImageInfoFromBlob } from "../../../src/capture/image-validation";
import { validateCaptureOptions } from "../../../src/validation/dimensions";
import { baseOptions } from "./helpers";

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([73, 72, 68, 82], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("large editor guard", () => {
  test("the limit is 16,384 px per side, inclusive", () => {
    expect(EDITOR_LARGE_SIDE).toBe(16_384);
    expect(isLargeEditorImage(16_384, 16_384)).toBe(false);
    expect(isLargeEditorImage(16_385, 100)).toBe(true);
    expect(isLargeEditorImage(100, 16_385)).toBe(true);
    expect(isLargeEditorImage(1920, 1080)).toBe(false);
  });

  test("the option is validated as a strict boolean and defaults off", () => {
    const off = validateCaptureOptions(baseOptions);
    expect(off.ok && off.value.largeEditor).toBe(false);
    const on = validateCaptureOptions({ ...baseOptions, largeEditor: true });
    expect(on.ok && on.value.largeEditor).toBe(true);
    const bad = validateCaptureOptions({ ...baseOptions, largeEditor: "yes" });
    expect(bad.ok && bad.value.largeEditor).toBe(false);
  });

  test("reads dimensions from the blob header without decoding the image", async () => {
    const header = pngHeader(20_000, 16_385);
    const blob = new Blob([header as BlobPart]);
    expect(await readImageInfoFromBlob(blob)).toEqual({ format: "png", width: 20_000, height: 16_385 });
    expect(await readImageInfoFromBlob(new Blob([new Uint8Array(10) as BlobPart]))).toBeNull();
  });
});

describe("streaming PNG planner", () => {
  const caps = { maxSide: 16_384, maxPixels: 8_000_000_000, confirmPixels: 100_000_000, maxSingleShotPixels: 12_000_000, maxTilePixels: 12_000_000 };

  test("splits a wide picture into bounded bands and tile columns", () => {
    const plan = planStream(32_768, 8_192, 1, caps);
    expect(plan.outW).toBe(32_768);
    expect(plan.outH).toBe(8_192);
    expect(plan.columns.length).toBeGreaterThan(1);
    expect(plan.bands.length).toBeGreaterThan(1);
    expect(plan.tiles).toBe(plan.bands.length * plan.columns.length);
    const covered = plan.bands.reduce((sum, band) => sum + band.cssH, 0);
    expect(covered).toBe(8_192);
    for (const band of plan.bands) expect(band.outH * plan.outW).toBeLessThanOrEqual(16_000_000);
    const width = plan.columns.reduce((sum, column) => sum + column.width, 0);
    expect(width).toBe(32_768);
    expect(plan.columns.every((column) => column.width <= plan.tileW)).toBe(true);
  });

  test("starts the second band exactly at the first screen edge when asked", () => {
    const plan = planStream(4_000, 9_000, 1, caps, 900);
    expect(plan.bands[0]).toMatchObject({ cssY: 0, cssH: 900, afterFirst: true });
    expect(plan.bands[1]?.cssY).toBe(900);
    expect(plan.bands.some((band) => band.afterFirst)).toBe(true);

    const noSplit = planStream(4_000, 9_000, 1, caps, 0);
    expect(noSplit.bands.every((band) => !band.afterFirst)).toBe(true);
    expect(noSplit.bands[0]?.cssH).not.toBe(900);
  });

  test("scales the output size by DPR and splits columns in CSS pixels", () => {
    const plan = planStream(1_000, 500, 2, caps);
    expect(plan.outW).toBe(2_000);
    expect(plan.outH).toBe(1_000);
    expect(plan.columns.reduce((sum, column) => sum + column.width, 0)).toBe(1_000);
  });
});
