/**
 * One custom control system for every button in the popup, the guide and the editor.
 *
 * A control is always a real <button>/<a>: keyboard activation, focus, disabled state and assistive
 * semantics come from the browser. The custom layer adds a press plate and an icon slot; if CSS
 * fails to load the native control still works.
 *
 * The plate is WAAPI-owned and fully self-contained: first/last keyframes are opacity 0, so a
 * finished or cancelled animation always rests at invisible with no snap. Nothing in CSS may set the
 * plate's opacity (an `!important` once made every tab press silently no-op).
 */

const ID = "spectra-press";
const hydrated = new WeakSet<HTMLElement>();

/** Immediate ink-in (fast attack) then a slower release; peak reached by ~24% of the run. */
const PLATE: Keyframe[] = [
  { opacity: 0, offset: 0, easing: "cubic-bezier(.16, 1, .3, 1)" },
  { opacity: 0.28, offset: 0.24, easing: "cubic-bezier(.16, 1, .3, 1)" },
  { opacity: 0, offset: 1 },
];
/** Reduced motion: a brief, movement-free ink flash with the SAME id so it stays cancellable. */
const PLATE_REDUCED: Keyframe[] = [
  { opacity: 0, offset: 0 },
  { opacity: 0.18, offset: 0.25 },
  { opacity: 0, offset: 1 },
];

function motionOff(): boolean {
  return document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function replayPress(host: HTMLElement): void {
  const plate = host.querySelector<HTMLElement>(".ui-btn__press");
  if (!plate) return;
  for (const animation of plate.getAnimations()) {
    if (animation.id === ID) animation.cancel();
  }
  if (motionOff()) {
    plate.animate(PLATE_REDUCED, { id: ID, duration: 140, easing: "linear" });
    return;
  }
  plate.animate(PLATE, { id: ID, duration: 320, composite: "replace" });
}

/** Adds the shared press feedback to one control. Safe to call more than once. */
export function hydrateButton(control: HTMLElement): void {
  if (hydrated.has(control)) return;
  hydrated.add(control);
  control.classList.add("ui-btn");
  if (!control.querySelector(".ui-btn__press")) {
    const press = document.createElement("span");
    press.className = "ui-btn__press";
    press.setAttribute("aria-hidden", "true");
    control.append(press);
  }
  if (control.classList.contains("swap") && !control.querySelector(".ui-btn__icon")) {
    const svg = control.querySelector("svg");
    if (svg) {
      svg.classList.add("ui-btn__icon");
      svg.setAttribute("aria-hidden", "true");
    }
  }
  control.addEventListener("pointerdown", (event) => {
    if ((event as PointerEvent).button === 0) replayPress(control);
  });
  control.addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && !event.repeat) replayPress(control);
  });
}

/** Upgrades all matching controls already in the document. */
export function hydrateButtons(root: ParentNode = document): void {
  const selector = [
    "button.primary", "button.ghost", "button.swap", "button.tab", "button.sub-tab", "button.dd-button",
    "button.tool", "button.swatch", "button.select-ctl", "button.ctl", ".segment button",
    ".btn-row button", "a.help-link", "a.cta",
  ].join(", ");
  for (const control of root.querySelectorAll<HTMLElement>(selector)) hydrateButton(control);
}
