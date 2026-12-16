import { describe, expect, test } from "bun:test";
import { detectCaps, detectCpuThreads, detectMemoryGb, sanitizeCpuThreads, sanitizeMemoryGb } from "../../../src/shared/hardware";
import { capsForDevice, DEFAULT_MAX_SIDE } from "../../../src/shared/caps";

/** Replaces the globals briefly, then restores them even when an assertion fails. */
async function withChrome<T>(value: unknown, run: () => Promise<T>): Promise<T> {
  const before = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { value, configurable: true, writable: true });
  try {
    return await run();
  } finally {
    if (before) Object.defineProperty(globalThis, "chrome", before);
    else delete (globalThis as { chrome?: unknown }).chrome;
  }
}

describe("hardware detection helpers", () => {
  test("RAM and CPU values are accepted only when believable", () => {
    expect(sanitizeMemoryGb(32)).toBe(32);
    expect(sanitizeMemoryGb(0.5)).toBe(0.5);
    expect(sanitizeMemoryGb(16.54)).toBe(16.5);
    expect(sanitizeMemoryGb(0)).toBeNull();
    expect(sanitizeMemoryGb(-4)).toBeNull();
    expect(sanitizeMemoryGb(99999)).toBeNull();
    expect(sanitizeMemoryGb("16")).toBeNull();
    expect(sanitizeCpuThreads(12)).toBe(12);
    expect(sanitizeCpuThreads(12.9)).toBe(12);
    for (const bad of [0, -1, 5000, NaN, Infinity, "12", null, undefined]) {
      expect(sanitizeCpuThreads(bad)).toBeNull();
    }
  });

  test("system RAM and CPU are read locally and build the worker caps", async () => {
    const system = {
      system: {
        memory: { getInfo: async () => ({ capacity: 32 * 1024 ** 3 }) },
        cpu: { getInfo: async () => ({ numOfProcessors: 12 }) },
      },
    };
    await withChrome(system, async () => {
      expect(await detectMemoryGb()).toBe(32);
      expect(await detectCpuThreads()).toBe(12);
      expect(await detectCaps()).toEqual(capsForDevice(32, DEFAULT_MAX_SIDE, 12));
      expect((await detectCaps()).maxTilePixels).toBe(24_000_000);
    });
  });

  test("bad or blocked system APIs fall back instead of failing", async () => {
    await withChrome({
      system: {
        memory: { getInfo: async () => ({ capacity: 0 }) },
        cpu: { getInfo: async () => { throw new Error("blocked"); } },
      },
    }, async () => {
      expect(await detectMemoryGb()).toBeGreaterThan(0);
      expect(await detectCpuThreads()).toBeGreaterThanOrEqual(1);
    });
  });

  test("detection returns safe values in a non-browser test process", async () => {
    expect(await detectMemoryGb()).toBeGreaterThan(0);
    expect(await detectCpuThreads()).toBeGreaterThanOrEqual(1);
    const caps = await detectCaps();
    expect(caps.maxSide).toBe(DEFAULT_MAX_SIDE);
    expect(caps.maxPixels).toBeGreaterThan(0);
  });
});
