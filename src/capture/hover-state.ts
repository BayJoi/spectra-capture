import type { CommandSender } from "./debugger-session";

/**
 * Hover freeze for captures.
 *
 * CSS `:hover` lasts only while the pointer is over an element. Picking an Area or Element moves the
 * pointer away from whatever was hovered, so the menu/highlight the user saw is gone by the time
 * `Page.captureScreenshot` runs. Chromium can be told to keep a node in the hover pseudo-class for
 * the lifetime of the debugger session (`CSS.forcePseudoState`), which is exactly what a screenshot
 * needs: the page is never modified and detaching the debugger clears everything.
 *
 * The picker marks the chain that was hovered when selection began (plus a recently stable chain);
 * Visible and Full page mark the chain present when the capture starts. Marks are attributes only,
 * and are always removed after the job.
 */

const HOVER_ATTR = "data-spectra-hover-freeze";

/** Page-side helpers. Injected next to the picker overlay, never persisted. */
export const HOVER_TRACK_SNIPPET = `
  const HOVER_ATTR = '${HOVER_ATTR}';
  let spectraStableHover = null, spectraStableAt = 0, spectraHoverTimer = 0;
  let spectraPickerMarked = [];
  const spectraHoverChain = () => Array.from(document.querySelectorAll(':hover'))
    .filter((el) => el !== document.documentElement && el !== document.body);
  const spectraRememberHover = () => {
    const chain = spectraHoverChain();
    if (chain.length) { spectraStableHover = chain; spectraStableAt = Date.now(); }
  };
  // A hover menu is normally opened by resting on it. Record that chain after a short pause, so it
  // can still be restored when the pointer then moves away to start the selection box.
  const spectraNoteHover = () => {
    clearTimeout(spectraHoverTimer);
    spectraHoverTimer = setTimeout(spectraRememberHover, 140);
  };
  const spectraMarkHover = () => {
    const chains = [spectraHoverChain()];
    if (spectraStableHover && Date.now() - spectraStableAt < 2500) chains.push(spectraStableHover);
    let n = 0;
    for (const chain of chains) {
      for (const el of chain) {
        if (!el.isConnected) continue;
        el.setAttribute(HOVER_ATTR, '1');
        spectraPickerMarked.push(el);
        n++;
      }
    }
    return n;
  };
  const spectraClearPickerHover = () => {
    for (const el of spectraPickerMarked) el.removeAttribute(HOVER_ATTR);
    spectraPickerMarked = [];
  };
`;

const MARK_CURRENT_EXPRESSION = `(() => {${HOVER_TRACK_SNIPPET}\nreturn spectraMarkHover();})()`;

/** Node ids forced by applyPreservedHover, so cleanup does not depend on a second DOM query. */
const forcedNodeIds = new WeakMap<CommandSender, number[]>();

const CLEAR_MARKS_EXPRESSION = `(() => {
  const nodes = document.querySelectorAll('[${HOVER_ATTR}]');
  let n = 0;
  for (const el of nodes) { el.removeAttribute('${HOVER_ATTR}'); n++; }
  return n;
})()`;

/** Marks the chain currently under the pointer (and its ancestors) for a normal viewport capture. */
export async function markCurrentHover(send: CommandSender): Promise<number> {
  try {
    const response = await send.send<{ result?: { value?: unknown } }>("Runtime.evaluate", {
      expression: MARK_CURRENT_EXPRESSION,
      returnByValue: true,
    });
    const value = response.result?.value;
    return typeof value === "number" ? value : 0;
  } catch {
    return 0;
  }
}

async function markedNodeIds(send: CommandSender): Promise<number[]> {
  // Most captures have no markers; avoid enabling the DOM/CSS domains in that common case.
  const check = await send.send<{ result?: { value?: unknown } }>("Runtime.evaluate", {
    expression: `document.querySelectorAll('[${HOVER_ATTR}]').length`,
    returnByValue: true,
  });
  if (Number(check.result?.value ?? 0) === 0) return [];
  await send.send("DOM.enable");
  await send.send("CSS.enable");
  const document = await send.send<{ root?: { nodeId?: number } }>("DOM.getDocument", { depth: 0 });
  const rootId = document.root?.nodeId;
  if (typeof rootId !== "number") return [];
  const found = await send.send<{ nodeIds?: number[] }>("DOM.querySelectorAll", {
    nodeId: rootId,
    selector: `[${HOVER_ATTR}]`,
  });
  return found.nodeIds ?? [];
}

/**
 * Re-applies hover to every marked node. Best effort: a page that has removed the node, or a
 * protocol that refuses the CSS domain, simply captures without the frozen state.
 */
export async function applyPreservedHover(send: CommandSender): Promise<number> {
  try {
    const ids = await markedNodeIds(send);
    let forced = 0;
    const applied: number[] = [];
    for (const nodeId of ids) {
      try {
        await send.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
        applied.push(nodeId);
        forced += 1;
      } catch {
        // Node detached between marking and capture.
      }
    }
    forcedNodeIds.set(send, applied);
    return forced;
  } catch {
    return 0;
  }
}

/** Removes marker attributes only. Used at attach time, where a previous session's force is gone. */
export async function clearStaleHoverMarks(send: CommandSender): Promise<void> {
  await send.send("Runtime.evaluate", { expression: CLEAR_MARKS_EXPRESSION, returnByValue: true }).catch(
    () => undefined,
  );
}

/** Clears forced hover, then every marker attribute. Safe to call more than once. */
export async function clearPreservedHover(send: CommandSender): Promise<void> {
  const ids = new Set<number>(forcedNodeIds.get(send) ?? []);
  // When no force was applied, the markers may still be present after a cancelled pick; find them
  // only in that case, so the normal post-capture cleanup costs just the attribute removal.
  if (ids.size === 0) {
    try {
      for (const nodeId of await markedNodeIds(send)) ids.add(nodeId);
    } catch {
      // Domain unavailable; attribute cleanup below still runs and detach clears any force.
    }
  }
  for (const nodeId of ids) {
    await send.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] }).catch(() => undefined);
  }
  forcedNodeIds.delete(send);
  await clearStaleHoverMarks(send);
}
