/**
 * Square range control for the annotation inspector.
 *
 * A transparent native `<input type="range">` keeps keyboard access, pointer mapping and value
 * semantics; a painted rail, notch ticks, filled track and hard-shadow thumb sit underneath it.
 * This avoids re-implementing slider semantics while replacing the inconsistent native chrome.
 */

export function enhanceRange(input: HTMLInputElement): void {
  if (input.dataset.rangeUi === "on") return;
  input.dataset.rangeUi = "on";
  const wrap = document.createElement("span");
  wrap.className = "sc-slider";
  input.parentNode?.insertBefore(wrap, input);
  const rail = document.createElement("span");
  rail.className = "sc-slider__rail";
  rail.setAttribute("aria-hidden", "true");
  const fill = document.createElement("span");
  fill.className = "sc-slider__fill";
  const thumb = document.createElement("span");
  thumb.className = "sc-slider__thumb";
  rail.append(fill, thumb);
  wrap.append(rail, input);
  input.addEventListener("input", () => paintRange(input));
  input.addEventListener("change", () => paintRange(input));
  paintRange(input);
}

/** Repaints the decorative layers after a programmatic value change. */
export function paintRange(input: HTMLInputElement): void {
  const wrap = input.closest<HTMLElement>(".sc-slider");
  if (!wrap) return;
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const value = Number(input.value);
  const ratio = (value - min) / Math.max(1, max - min);
  // A unitless ratio: the fill and thumb then map onto the track the same way the native input's
  // hidden thumb does, so the pointer never sits a few pixels away from the painted thumb.
  wrap.style.setProperty("--pct", String(Math.min(1, Math.max(0, ratio))));
}
