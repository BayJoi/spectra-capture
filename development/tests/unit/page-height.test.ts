import { describe, expect, test } from "bun:test";
import { PAGE_HEIGHT_KEY, readPageHeight, rememberPageHeight } from "../../../src/shared/page-height";
import { MemoryArea } from "./helpers";

const PAGE = "https://example.com/article";
const OTHER = "https://example.com/another";

describe("remembered Full-page height", () => {
  test("a measured height is offered back for its own tab, width and page only", async () => {
    const kv = new MemoryArea();
    await rememberPageHeight(kv, 7, 1200, 12_000, PAGE);
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBe(12_000);
    expect(await readPageHeight(kv, 8, 1200, PAGE)).toBeNull();
    // The height follows the width, so another width must not reuse it, and a failed read keeps
    // the record usable at its own width.
    expect(await readPageHeight(kv, 7, 390, PAGE)).toBeNull();
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBe(12_000);
    // A height measured on another page says nothing about this one.
    expect(await readPageHeight(kv, 7, 1200, OTHER)).toBeNull();
  });

  test("a hash change keeps the page, so the height still applies", async () => {
    const kv = new MemoryArea();
    await rememberPageHeight(kv, 7, 1200, 12_000, `${PAGE}#section`);
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBe(12_000);
    expect(await readPageHeight(kv, 7, 1200, `${PAGE}#other`)).toBe(12_000);
    // The hash is not stored, so the record holds the document URL only.
    expect((kv.data[PAGE_HEIGHT_KEY] as { url: string }).url).toBe(PAGE);
  });

  test("one record per session: a capture on another tab or width replaces it", async () => {
    const kv = new MemoryArea();
    await rememberPageHeight(kv, 7, 1200, 12_000, PAGE);
    await rememberPageHeight(kv, 8, 1200, 900, PAGE);
    expect(await readPageHeight(kv, 8, 1200, PAGE)).toBe(900);
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBeNull();
    await rememberPageHeight(kv, 8, 800, 18_000, PAGE);
    expect(await readPageHeight(kv, 8, 800, PAGE)).toBe(18_000);
    expect(await readPageHeight(kv, 8, 1200, PAGE)).toBeNull();
  });

  test("a height is rounded up and kept below the canvas side limit", async () => {
    const kv = new MemoryArea();
    await rememberPageHeight(kv, 7, 1200, 899.2, PAGE);
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBe(900);
    await rememberPageHeight(kv, 7, 1200, 99_999, PAGE);
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBe(32_767);
  });

  test("bad input is refused, not stored", async () => {
    const kv = new MemoryArea();
    await rememberPageHeight(kv, -1, 1200, 1000, PAGE);
    await rememberPageHeight(kv, 3.5, 1200, 1000, PAGE);
    await rememberPageHeight(kv, 3, 0, 1000, PAGE);
    await rememberPageHeight(kv, 3, -1200, 1000, PAGE);
    await rememberPageHeight(kv, 3, 20_000, 1000, PAGE);
    await rememberPageHeight(kv, 3, Number.NaN, 1000, PAGE);
    await rememberPageHeight(kv, 4, 1200, 0, PAGE);
    await rememberPageHeight(kv, 4, 1200, Number.NaN, PAGE);
    await rememberPageHeight(kv, 5, 1200, Number.POSITIVE_INFINITY, PAGE);
    // Without a page URL the height cannot be tied to a page, so nothing is kept.
    await rememberPageHeight(kv, 6, 1200, 1000, "");
    await rememberPageHeight(kv, 6, 1200, 1000, undefined);
    expect(kv.data[PAGE_HEIGHT_KEY]).toBeUndefined();
  });

  test("a stored value that is not a usable record is refused", async () => {
    const kv = new MemoryArea();
    kv.data[PAGE_HEIGHT_KEY] = "12000";
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBeNull();
    kv.data[PAGE_HEIGHT_KEY] = { tabId: 7, width: 1200, height: -5, url: PAGE };
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBeNull();
    kv.data[PAGE_HEIGHT_KEY] = { tabId: 7, width: 1200, height: Number.NaN, url: PAGE };
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBeNull();
    kv.data[PAGE_HEIGHT_KEY] = { tabId: 7, height: 12_000, url: PAGE };
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBeNull();
    // A record without a page URL cannot be tied to the page, so it is not used.
    kv.data[PAGE_HEIGHT_KEY] = { tabId: 7, width: 1200, height: 12_000 };
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBeNull();
    kv.data[PAGE_HEIGHT_KEY] = null;
    expect(await readPageHeight(kv, 7, 1200, PAGE)).toBeNull();
    expect(await readPageHeight(kv, 7, 0, PAGE)).toBeNull();
    expect(await readPageHeight(kv, 7, 1200, undefined)).toBeNull();
  });
});
