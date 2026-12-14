import { describe, expect, test } from "bun:test";
import { captureWithCapRetry, tiledWithCapRetry } from "../../../src/capture/cap-retry";
import { CaptureError } from "../../../src/shared/errors";
import { capsForDevice } from "../../../src/shared/caps";

/** A declared 8192 px GPU, the same cap the software-GPU browser test forces. */
const caps = { ...capsForDevice(16), maxSide: 8192 };
const expectedW = 8196;
const expectedH = 4608;

function image(width: number, height: number): string {
  return `PNG:${width}x${height}`;
}

const readSize = (data: string): { width: number; height: number } | null => {
  const match = /^PNG:(\d+)x(\d+)$/.exec(data);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
};

describe("single-shot cap retry", () => {
  test("a single shot at the exact size is kept and no tiles are made", async () => {
    let tiled = 0;
    const result = await captureWithCapRetry({
      caps,
      expectedW,
      expectedH,
      singleShot: async () => image(expectedW, expectedH),
      tiles: async () => { tiled += 1; return image(expectedW, expectedH); },
      readSize,
      onRetry: () => { throw new Error("a retry must not be reported"); },
    });
    expect(result.data).toBe(image(expectedW, expectedH));
    expect(result.caps.maxSide).toBe(8192);
    expect(tiled).toBe(0);
  });

  test("a clamped image is retried as tiles with half the reported cap", async () => {
    const reported: number[] = [];
    let seen = -1;
    const result = await captureWithCapRetry({
      caps,
      expectedW,
      expectedH,
      // A GPU that reports 8192 but can only give 4096 returns a clamped 4096-wide image.
      singleShot: async () => image(4096, 4608),
      tiles: async (halved) => {
        seen = halved.maxSide;
        return image(expectedW, expectedH);
      },
      readSize,
      onRetry: (cap) => reported.push(cap),
    });
    expect(seen).toBe(4096);
    expect(reported).toEqual([8192]);
    expect(result.caps.maxSide).toBe(4096);
    expect(result.data).toBe(image(expectedW, expectedH));
  });

  test("an unreadable single shot is retried, and a missing header counts too", async () => {
    let tiled = 0;
    const result = await captureWithCapRetry({
      caps,
      expectedW,
      expectedH,
      singleShot: async () => "not an image",
      tiles: async () => { tiled += 1; return image(expectedW, expectedH); },
      readSize,
      onRetry: () => undefined,
    });
    expect(tiled).toBe(1);
    expect(result.caps.maxSide).toBe(4096);
  });

  test("an empty image (IMAGE_INVALID) is retried", async () => {
    let tiled = 0;
    await captureWithCapRetry({
      caps,
      expectedW,
      expectedH,
      singleShot: async () => { throw new CaptureError("IMAGE_INVALID"); },
      tiles: async () => { tiled += 1; return image(expectedW, expectedH); },
      readSize,
      onRetry: () => undefined,
    });
    expect(tiled).toBe(1);
  });

  test("the cap never halves below 2048 px", async () => {
    let seen = 0;
    await captureWithCapRetry({
      caps: { ...caps, maxSide: 2048 },
      expectedW,
      expectedH,
      singleShot: async () => image(1, 1),
      tiles: async (halved) => { seen = halved.maxSide; return image(expectedW, expectedH); },
      readSize,
      onRetry: () => undefined,
    });
    expect(seen).toBe(2048);
  });

  test("a timeout is a real failure, so it is not retried", async () => {
    let tiled = 0;
    await expect(captureWithCapRetry({
      caps,
      expectedW,
      expectedH,
      singleShot: async () => { throw new CaptureError("TIMEOUT"); },
      tiles: async () => { tiled += 1; return image(expectedW, expectedH); },
      readSize,
      onRetry: () => undefined,
    })).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(tiled).toBe(0);
  });

  test("a protocol error is not retried either", async () => {
    let tiled = 0;
    await expect(captureWithCapRetry({
      caps,
      expectedW,
      expectedH,
      singleShot: async () => { throw new CaptureError("PROTOCOL"); },
      tiles: async () => { tiled += 1; return image(expectedW, expectedH); },
      readSize,
      onRetry: () => undefined,
    })).rejects.toMatchObject({ code: "PROTOCOL" });
    expect(tiled).toBe(0);
  });
});

// A tile that is empty or clamped carries the cap it was taken with, so the grid can be retried
// with a smaller one. The browser test cannot make this happen, so the grid is faked here.
function tileCapError(cap: number): CaptureError {
  return new CaptureError("IMAGE_INVALID", "tile", { tileCap: cap });
}

describe("tiled cap retry", () => {
  test("an empty tile makes the grid run again with half the cap", async () => {
    const seen: number[] = [];
    const reported: number[] = [];
    const result = await tiledWithCapRetry({
      caps,
      onRetry: (cap) => reported.push(cap),
      tiles: async (current) => {
        seen.push(current.maxSide);
        if (current.maxSide === 8192) throw tileCapError(8192);
        return { data: image(expectedW, expectedH), tiles: 4 };
      },
    });
    expect(seen).toEqual([8192, 4096]);
    expect(reported).toEqual([8192]);
    expect(result.caps.maxSide).toBe(4096);
    expect(result.tiles).toBe(4);
    expect(result.data).toBe(image(expectedW, expectedH));
  });

  test("each empty grid halves again, up to the floor", async () => {
    const seen: number[] = [];
    await tiledWithCapRetry({
      caps,
      onRetry: () => undefined,
      tiles: async (current) => {
        seen.push(current.maxSide);
        throw tileCapError(current.maxSide);
      },
    }).catch(() => undefined);
    expect(seen).toEqual([8192, 4096, 2048]);
  });

  test("an image failure that is not about the cap is not retried", async () => {
    let tiled = 0;
    await expect(tiledWithCapRetry({
      caps,
      onRetry: () => undefined,
      tiles: async () => {
        tiled += 1;
        throw new CaptureError("IMAGE_INVALID", "blank page");
      },
    })).rejects.toMatchObject({ code: "IMAGE_INVALID" });
    expect(tiled).toBe(1);
  });

  test("a tile failure at the 2048 px floor is final", async () => {
    let tiled = 0;
    await expect(tiledWithCapRetry({
      caps: { ...caps, maxSide: 2048 },
      onRetry: () => undefined,
      tiles: async () => { tiled += 1; throw tileCapError(2048); },
    })).rejects.toMatchObject({ code: "IMAGE_INVALID" });
    expect(tiled).toBe(1);
  });

  test("a protocol error while tiling is not retried", async () => {
    let tiled = 0;
    await expect(tiledWithCapRetry({
      caps,
      onRetry: () => undefined,
      tiles: async () => { tiled += 1; throw new CaptureError("PROTOCOL"); },
    })).rejects.toMatchObject({ code: "PROTOCOL" });
    expect(tiled).toBe(1);
  });
});
