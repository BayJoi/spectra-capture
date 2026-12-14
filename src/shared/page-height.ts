import type { KeyValueArea } from "./kv";

/**
 * The last Full-page height measured for a tab, at the width it was measured at.
 *
 * The popup cannot read a page's height (it has no permission to script the page), but the worker
 * does measure the real height at the start of every Full-page capture. That number is kept in
 * session storage, so the next Full-page menu for the same tab uses the page instead of the fixed
 * estimate. Document height depends on the width, so the width is stored too: a record from another
 * width is ignored and left to go stale, and the estimate is used until a capture at the new width
 * measures the page again. The record also holds the document URL it was measured on (the part
 * before the `#`), so a stored height is never used for another page in the same tab: the popup may
 * have been closed while the tab moved on. It is one record per tab in session storage, cleared when
 * the browser closes; no title or page content is stored.
 */
export const PAGE_HEIGHT_KEY = "pageHeight";

/** The URL without its fragment: a hash change keeps this part, a new page changes it. */
export function documentUrl(url: string): string {
  const hash = url.indexOf("#");
  return hash === -1 ? url : url.slice(0, hash);
}

/** One record per tab, so a second tab never reuses the first tab's height. */
export interface PageHeightRecord {
  tabId: number;
  /** The CSS width the height was measured at. A different width gives a different height. */
  width: number;
  /** Document height in CSS pixels. */
  height: number;
  /** The document URL without its fragment, so another page in the tab cannot use it. */
  url: string;
}

export async function rememberPageHeight(
  kv: KeyValueArea,
  tabId: number,
  width: number,
  height: number,
  url: string | undefined,
): Promise<void> {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  if (!Number.isFinite(width) || width <= 0 || width > 16_384) return;
  if (!Number.isFinite(height) || height <= 0) return;
  // Without a page URL the height cannot be tied to a page, so it is not kept.
  if (!url) return;
  const record: PageHeightRecord = {
    tabId,
    width: Math.round(width),
    height: Math.min(32_767, Math.ceil(height)),
    url: documentUrl(url),
  };
  await kv.set({ [PAGE_HEIGHT_KEY]: record });
}

/**
 * The remembered height for this tab at this width and page, or null when there is none for it. The
 * URL decides, because the popup may have been closed while the tab moved to another page.
 */
export async function readPageHeight(
  kv: KeyValueArea,
  tabId: number,
  width: number,
  url: string | undefined,
): Promise<number | null> {
  if (!Number.isFinite(width) || width <= 0) return null;
  if (!url) return null;
  const stored = (await kv.get(PAGE_HEIGHT_KEY))[PAGE_HEIGHT_KEY];
  if (typeof stored !== "object" || stored === null) return null;
  const record = stored as Partial<PageHeightRecord>;
  if (record.tabId !== tabId) return null;
  // A height measured at another width says nothing about this one, so it is not used.
  if (record.width !== Math.round(width)) return null;
  // A height from another page says nothing about this one, even in the same tab.
  if (record.url !== documentUrl(url)) return null;
  const height = record.height;
  if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) return null;
  return Math.min(32_767, Math.ceil(height));
}
