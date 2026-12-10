import { afterEach, describe, expect, test } from "bun:test";
import { CLOSE_COUNTDOWN_SECONDS, closeCountdown } from "../../../src/shared/auto-close";

/**
 * The copy and annotate tabs used to close themselves 2 or 2.5 s after opening, before their
 * "keep open" box could be reached. These cases pin the countdown's rule: it closes only a tab the
 * user has not touched, the box is read once more at zero, and the countdown is wall-clock time, so
 * a tab left in the background (throttled) or frozen still closes instead of waiting for good.
 */

/** No DOM in Bun: the countdown only needs the visibility state and its two listeners. */
interface FakeDocument {
  visibilityState: "visible" | "hidden";
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  emit(type: string): void;
}

function browser(): { doc: FakeDocument; removed: number[] } {
  const listeners = new Map<string, Set<() => void>>();
  const doc: FakeDocument = {
    visibilityState: "visible",
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
  };
  const removed: number[] = [];
  (globalThis as Record<string, unknown>)["document"] = doc;
  (globalThis as Record<string, unknown>)["chrome"] = {
    tabs: {
      getCurrent: async () => ({ id: 7 }),
      remove: async (id: number) => {
        removed.push(id);
      },
    },
  };
  return { doc, removed };
}

const countdown = (seconds: number, keepOpen: () => boolean, stay: () => void = () => undefined) =>
  closeCountdown({ seconds, tick: () => undefined, stay, keepOpen });

describe("auto-close countdown", () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)["document"];
    delete (globalThis as Record<string, unknown>)["chrome"];
  });

  test("counts down in plain sight, then closes the tab", async () => {
    const { removed } = browser();
    const seen: number[] = [];
    const tab = closeCountdown({
      seconds: 1,
      tick: (seconds) => seen.push(seconds),
      stay: () => seen.push(-1),
      keepOpen: () => false,
    });
    tab.start();
    await Bun.sleep(1200);
    expect(seen[0]).toBe(1);
    expect(seen).not.toContain(-1);
    expect(removed).toEqual([7]);
  });

  test("a click in the page stops the countdown for good", async () => {
    const { doc, removed } = browser();
    let stayed = 0;
    const tab = countdown(1, () => false, () => {
      stayed += 1;
    });
    tab.start();
    doc.emit("pointerdown");
    // Restarting cannot revive a cancelled countdown, so the tab never closes after a click.
    tab.start();
    await Bun.sleep(1200);
    expect(stayed).toBe(1);
    expect(removed).toEqual([]);
  });

  test("a key press is an interaction too", async () => {
    const { doc, removed } = browser();
    let stayed = 0;
    const tab = countdown(1, () => false, () => {
      stayed += 1;
    });
    tab.start();
    doc.emit("keydown");
    await Bun.sleep(1200);
    expect(stayed).toBe(1);
    expect(removed).toEqual([]);
  });

  test("the box is read once more at zero, so a tick just in time wins", async () => {
    const { removed } = browser();
    let stayed = 0;
    const tab = countdown(1, () => true, () => {
      stayed += 1;
    });
    tab.start();
    await Bun.sleep(1200);
    expect(stayed).toBe(1);
    expect(removed).toEqual([]);
  });

  test("a tab left in the background still closes at its deadline", async () => {
    const { doc, removed } = browser();
    doc.visibilityState = "hidden";
    const tab = countdown(1, () => false);
    tab.start();
    await Bun.sleep(1200);
    // Hiding never pauses the countdown: a hidden helper tab used to wait for good and keep a
    // renderer alive behind the user's back.
    expect(removed).toEqual([7]);
  });

  test("a frozen tab catches up the moment it is looked at again", async () => {
    const { doc, removed } = browser();
    doc.visibilityState = "hidden";
    // A long-hidden tab is frozen: none of its ticks ever fire until it is shown again.
    const ticker = globalThis.setInterval;
    (globalThis as Record<string, unknown>)["setInterval"] = () => 0;
    try {
      const tab = countdown(1, () => false);
      tab.start();
      await Bun.sleep(1100);
      expect(removed).toEqual([]);
      (globalThis as Record<string, unknown>)["setInterval"] = ticker;
      doc.visibilityState = "visible";
      doc.emit("visibilitychange");
      // Closing a tab here goes through an async chrome.tabs call, so let it settle first.
      await Bun.sleep(10);
      expect(removed).toEqual([7]);
    } finally {
      (globalThis as Record<string, unknown>)["setInterval"] = ticker;
    }
  });

  test("the default leaves time to reach the box", () => {
    expect(CLOSE_COUNTDOWN_SECONDS).toBeGreaterThanOrEqual(5);
  });
});
