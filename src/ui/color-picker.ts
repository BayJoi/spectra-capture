/**
 * Square colour picker used by the annotation inspector.
 *
 * Saturation/value field, hue strip, hex entry, a wide swatch grid, recents and an eyedropper hook.
 * No native colour input (its OS dialog ignores the product palette), no libraries, no network.
 * One popover instance is reused for every colour control; the page owns the undo transaction.
 */

export interface ColorPickerOptions {
  /** Live value while the user drags; `null` means "no fill". */
  preview: (value: string | null) => void;
  /** The user accepted the colour (Done, click outside, Enter). */
  commit: (value: string | null) => void;
  /** The user pressed Escape or closed without accepting. */
  cancel: () => void;
  /** The user asked to sample a pixel from the screen/image. */
  eyedrop: () => void;
  /** Most recent colours, newest first. */
  recent: () => string[];
}

export interface ColorPickerConfig {
  label: string;
  allowNone?: boolean;
}

const SWATCHES = [
  "#2e2118", "#4a4a4a", "#6b6156", "#8a6f4e", "#b9b2a1", "#ffffff", "#000000", "#f7f2e6",
  "#c2402b", "#e8763e", "#f5d200", "#7b9e6b", "#3e5a2a", "#23406b", "#4a6fa5", "#6f9fc4",
  "#d47ba6", "#8e3b62", "#6b4a10", "#a5331f", "#c9a227", "#2f6157", "#173b3f", "#5d4b7a",
];

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Swatch grids are eight wide, so Down and Up move by eight. */
const GRID_COLUMNS = 8;

interface Rgba { r: number; g: number; b: number; alpha: string }

function parseHex(raw: string): Rgba | null {
  // Short forms (#abc, #abcd) expand per digit, so every 3/4/6/8-digit CSS hex is accepted.
  const match = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(raw.trim());
  if (!match) return null;
  let hex = match[1]!.toLowerCase();
  if (hex.length === 3 || hex.length === 4) hex = hex.split("").map((char) => char + char).join("");
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
    alpha: hex.length === 8 ? hex.slice(6, 8) : "",
  };
}

function toHex(rgba: Rgba): string {
  const part = (n: number): string => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${part(rgba.r)}${part(rgba.g)}${part(rgba.b)}${rgba.alpha}`;
}

function rgbToHsv({ r, g, b }: Rgba): { h: number; s: number; v: number } {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta > 0.00001) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const sector = Math.floor(h / 60) % 6;
  const [r, g, b] = sector === 0 ? [c, x, 0]
    : sector === 1 ? [x, c, 0]
    : sector === 2 ? [0, c, x]
    : sector === 3 ? [0, x, c]
    : sector === 4 ? [x, 0, c]
    : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

export class ColorPicker {
  readonly el: HTMLDivElement;
  private readonly titleEl: HTMLElement;
  private readonly sv: HTMLElement;
  private readonly svDot: HTMLElement;
  private readonly svValue: HTMLElement;
  private readonly hue: HTMLElement;
  private readonly hueDot: HTMLElement;
  private readonly chip: HTMLElement;
  private readonly hexInput: HTMLInputElement;
  private readonly swatchGrid: HTMLElement;
  private readonly recentRow: HTMLElement;
  private readonly recentLabel: HTMLElement;
  private readonly noneBtn: HTMLButtonElement;
  private readonly doneBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly eyeBtn: HTMLButtonElement;

  private anchor: HTMLElement | null = null;
  private hueValue = 0;
  private sat = 0;
  private val = 0;
  private alpha = "";
  private none = false;
  private dragging: "sv" | "hue" | null = null;

  constructor(private readonly options: ColorPickerOptions) {
    this.el = document.createElement("div");
    this.el.id = "color-pop";
    this.el.className = "color-pop";
    this.el.hidden = true;
    this.el.setAttribute("role", "dialog");
    // Named by the title span, which shows the field ("Stroke colour", "Shadow colour").
    this.el.setAttribute("aria-labelledby", "color-pop-title");
    this.el.innerHTML = `
      <div class="color-pop__head">
        <span class="color-pop__title" id="color-pop-title"></span>
        <button type="button" class="color-pop__close" aria-label="Close colour picker">×</button>
      </div>
      <div class="color-pop__sv" tabindex="0" role="application" aria-label="Saturation and brightness" aria-describedby="color-pop-sv-value">
        <i class="color-pop__sv-dot" aria-hidden="true"></i>
      </div>
      <p class="sr-only" id="color-pop-sv-value" aria-live="polite" aria-atomic="true"></p>
      <div class="color-pop__hue" tabindex="0" role="slider" aria-label="Hue" aria-valuemin="0" aria-valuemax="360">
        <i class="color-pop__hue-dot" aria-hidden="true"></i>
      </div>
      <div class="color-pop__readout">
        <span class="color-pop__chip" aria-hidden="true"></span>
        <label class="color-pop__hex"><span class="sr-only">Hex colour</span>
          <input type="text" maxlength="9" spellcheck="false" autocomplete="off" />
        </label>
        <button type="button" class="color-pop__btn color-pop__eye" aria-label="Pick a colour from the screen" title="Pick from screen">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 2l4 4-8 8H2v-4z"/><path d="M8 4l4 4"/></svg>
        </button>
      </div>
      <p class="color-pop__label">SWATCHES</p>
      <div class="color-pop__swatches" id="color-swatches" role="group" aria-label="Colour swatches"></div>
      <p class="color-pop__label color-pop__recent-label">RECENT</p>
      <div class="color-pop__recent" role="group" aria-label="Recent colours"></div>
      <div class="color-pop__foot">
        <button type="button" class="color-pop__btn color-pop__none" hidden>No fill</button>
        <button type="button" class="color-pop__btn color-pop__done">Done</button>
      </div>`;
    this.titleEl = this.el.querySelector(".color-pop__title")!;
    this.sv = this.el.querySelector(".color-pop__sv")!;
    this.svDot = this.el.querySelector(".color-pop__sv-dot")!;
    this.svValue = this.el.querySelector("#color-pop-sv-value")!;
    this.hue = this.el.querySelector(".color-pop__hue")!;
    this.hueDot = this.el.querySelector(".color-pop__hue-dot")!;
    this.chip = this.el.querySelector(".color-pop__chip")!;
    this.hexInput = this.el.querySelector(".color-pop__hex input")!;
    this.swatchGrid = this.el.querySelector(".color-pop__swatches")!;
    this.recentRow = this.el.querySelector(".color-pop__recent")!;
    this.recentLabel = this.el.querySelector(".color-pop__recent-label")!;
    this.noneBtn = this.el.querySelector(".color-pop__none")!;
    this.doneBtn = this.el.querySelector(".color-pop__done")!;
    this.closeBtn = this.el.querySelector(".color-pop__close")!;
    this.eyeBtn = this.el.querySelector(".color-pop__eye")!;
    document.body.append(this.el);
    this.buildSwatches();
    this.bind();
  }

  get isOpen(): boolean { return !this.el.hidden; }
  get anchorElement(): HTMLElement | null { return this.anchor; }

  open(anchor: HTMLElement, value: string | null, config: ColorPickerConfig): void {
    if (this.isOpen) this.close(true);
    this.anchor = anchor;
    this.none = value === null;
    this.titleEl.textContent = config.label;
    this.noneBtn.hidden = config.allowNone !== true;
    this.setValue(value ?? "#f5d200", false);
    this.buildRecent();
    anchor.setAttribute("aria-expanded", "true");
    this.el.hidden = false;
    this.el.classList.remove("is-open");
    this.position();
    requestAnimationFrame(() => { if (!this.el.hidden) this.el.classList.add("is-open"); });
    this.sv.focus({ preventScroll: true });
    document.addEventListener("pointerdown", this.onOutside, true);
    document.addEventListener("keydown", this.onKey, true);
    window.addEventListener("resize", this.reposition);
    window.addEventListener("scroll", this.reposition, true);
  }

  /** Accepts the current colour (or closes without saving). Idempotent. */
  close(commit: boolean): void {
    if (this.el.hidden) return;
    const value = this.none ? null : this.currentHex();
    const anchor = this.anchor;
    this.el.hidden = true;
    this.el.classList.remove("is-open");
    this.anchor = null;
    anchor?.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", this.onOutside, true);
    document.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("resize", this.reposition);
    window.removeEventListener("scroll", this.reposition, true);
    if (commit) this.options.commit(value); else this.options.cancel();
    anchor?.focus({ preventScroll: true });
  }

  refreshRecent(): void {
    if (this.isOpen) this.buildRecent();
  }

  private currentHex(): string {
    const rgb = hsvToRgb(this.hueValue, this.sat, this.val);
    return toHex({ ...rgb, alpha: this.alpha });
  }

  private setValue(raw: string, emit: boolean): void {
    if (emit) this.none = false;
    const rgba = parseHex(raw) ?? { r: 46, g: 33, b: 24, alpha: "" };
    this.alpha = rgba.alpha;
    const hsv = rgbToHsv(rgba);
    // A grey has no meaningful hue; keep the last one so dragging brightness does not reset it.
    if (hsv.s > 0.0001) this.hueValue = hsv.h;
    this.sat = hsv.s;
    this.val = hsv.v;
    this.paint();
    if (emit) this.options.preview(this.currentHex());
  }

  /**
   * Speaks the colour the saturation/brightness field holds. Only while the field has focus, so a
   * mouse drag does not fire a live-region update on every frame.
   */
  private speakSv(): void {
    this.svValue.textContent = document.activeElement === this.sv
      ? `Saturation ${Math.round(this.sat * 100)} percent, brightness ${Math.round(this.val * 100)} percent, colour ${this.currentHex()}`
      : "";
  }

  private paint(): void {
    const hex = this.currentHex();
    this.sv.style.setProperty("--hue", String(Math.round(this.hueValue)));
    this.svDot.style.left = `${this.sat * 100}%`;
    this.svDot.style.top = `${(1 - this.val) * 100}%`;
    this.svDot.style.background = hex;
    this.hueDot.style.left = `${(this.hueValue / 360) * 100}%`;
    this.speakSv();
    this.hue.setAttribute("aria-valuenow", String(Math.round(this.hueValue)));
    this.hue.setAttribute("aria-valuetext", `${Math.round(this.hueValue)} degrees`);
    this.chip.style.background = this.none
      ? "repeating-linear-gradient(45deg,#cfc7b6 0 4px,#fffaf0 4px 8px)"
      : hex;
    if (document.activeElement !== this.hexInput) this.hexInput.value = this.none ? "transparent" : hex;
    const needle = this.none ? "" : hex.slice(0, 7).toLowerCase();
    for (const button of this.swatchGrid.querySelectorAll<HTMLElement>("[data-color]")) {
      button.setAttribute("aria-pressed", String(button.dataset.color === needle));
    }
    for (const button of this.recentRow.querySelectorAll<HTMLElement>("[data-color]")) {
      button.setAttribute("aria-pressed", String(button.dataset.color === needle));
    }
  }

  private buildSwatches(): void {
    this.swatchGrid.replaceChildren();
    for (const color of SWATCHES) this.swatchGrid.append(this.swatchButton(color, "Colour"));
    this.resetStops(this.swatchGrid);
  }

  private buildRecent(): void {
    this.recentRow.replaceChildren();
    const list = this.options.recent().filter((color) => parseHex(color) !== null);
    for (const color of list) this.recentRow.append(this.swatchButton(color, "Recent colour"));
    this.recentLabel.hidden = list.length === 0;
    this.recentRow.hidden = list.length === 0;
    this.resetStops(this.recentRow);
  }

  /** The grid's first swatch is its Tab stop until the user moves inside it. */
  private resetStops(grid: HTMLElement): void {
    for (const button of grid.querySelectorAll<HTMLElement>(".color-pop__swatch")) button.tabIndex = -1;
    const first = grid.querySelector<HTMLElement>(".color-pop__swatch");
    if (first) first.tabIndex = 0;
  }

  /** One Tab stop per grid; the arrows move between swatches and focus moves the Tab stop. */
  private gridKeys(grid: HTMLElement): void {
    const buttons = (): HTMLButtonElement[] => Array.from(grid.querySelectorAll<HTMLButtonElement>(".color-pop__swatch"));
    grid.addEventListener("focusin", (event) => {
      for (const button of buttons()) button.tabIndex = button === event.target ? 0 : -1;
    });
    grid.addEventListener("keydown", (event) => {
      const list = buttons();
      const index = list.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0) return;
      const step = event.key === "ArrowLeft" ? -1
        : event.key === "ArrowRight" ? 1
        : event.key === "ArrowUp" ? -GRID_COLUMNS
        : event.key === "ArrowDown" ? GRID_COLUMNS
        : event.key === "Home" ? -index
        : event.key === "End" ? list.length - 1 - index
        : null;
      if (step === null) return;
      const next = list[clamp(index + step, 0, list.length - 1)];
      if (!next) return;
      event.preventDefault();
      next.focus();
    });
  }

  private swatchButton(color: string, kind: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "color-pop__swatch";
    button.dataset.color = color.toLowerCase();
    button.style.setProperty("--swatch", color);
    button.setAttribute("aria-label", `${kind} ${color}`);
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => this.setValue(color, true));
    return button;
  }

  private bind(): void {
    this.closeBtn.addEventListener("click", () => this.close(false));
    this.doneBtn.addEventListener("click", () => this.close(true));
    this.noneBtn.addEventListener("click", () => {
      this.none = true;
      this.options.preview(null);
      this.close(true);
    });
    this.eyeBtn.addEventListener("click", () => {
      this.close(false);
      this.options.eyedrop();
    });

    for (const grid of [this.swatchGrid, this.recentRow]) this.gridKeys(grid);

    this.hexInput.addEventListener("change", () => this.commitHex());
    this.hexInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); this.commitHex(); }
    });

    // Entering the field announces the colour it holds, before any key moves it.
    this.sv.addEventListener("focus", () => { this.paint(); });
    this.sv.addEventListener("blur", () => { this.svValue.textContent = ""; });

    this.sv.addEventListener("pointerdown", (event) => this.startDrag("sv", event));
    this.hue.addEventListener("pointerdown", (event) => this.startDrag("hue", event));
    this.sv.addEventListener("pointermove", (event) => { if (this.dragging === "sv") this.dragTo(event); });
    this.hue.addEventListener("pointermove", (event) => { if (this.dragging === "hue") this.dragTo(event); });
    const end = (event: PointerEvent): void => {
      if (!this.dragging) return;
      const target = event.currentTarget as HTMLElement;
      this.dragging = null;
      this.sv.classList.remove("is-dragging");
      this.hue.classList.remove("is-dragging");
      if (target.hasPointerCapture?.(event.pointerId)) target.releasePointerCapture(event.pointerId);
    };
    this.sv.addEventListener("pointerup", end);
    this.sv.addEventListener("pointercancel", end);
    this.hue.addEventListener("pointerup", end);
    this.hue.addEventListener("pointercancel", end);

    this.sv.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? 0.1 : 0.01;
      let handled = true;
      switch (event.key) {
        case "ArrowLeft": this.sat = clamp(this.sat - step, 0, 1); break;
        case "ArrowRight": this.sat = clamp(this.sat + step, 0, 1); break;
        case "ArrowUp": this.val = clamp(this.val + step, 0, 1); break;
        case "ArrowDown": this.val = clamp(this.val - step, 0, 1); break;
        case "Home": this.sat = 0; break;
        case "End": this.sat = 1; break;
        default: handled = false;
      }
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
      this.paint();
      this.options.preview(this.currentHex());
    });

    this.hue.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? 10 : 1;
      let handled = true;
      switch (event.key) {
        case "ArrowLeft": case "ArrowDown": this.hueValue = (this.hueValue - step + 360) % 360; break;
        case "ArrowRight": case "ArrowUp": this.hueValue = (this.hueValue + step) % 360; break;
        case "PageDown": this.hueValue = (this.hueValue - 30 + 360) % 360; break;
        case "PageUp": this.hueValue = (this.hueValue + 30) % 360; break;
        case "Home": this.hueValue = 0; break;
        case "End": this.hueValue = 359; break;
        default: handled = false;
      }
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
      this.paint();
      this.options.preview(this.currentHex());
    });
  }

  private commitHex(): void {
    if (this.hexInput.value.trim().toLowerCase() === "transparent") {
      this.none = true;
      this.options.preview(null);
      this.paint();
      return;
    }
    const parsed = parseHex(this.hexInput.value);
    if (!parsed) {
      this.hexInput.value = this.none ? "transparent" : this.currentHex();
      return;
    }
    this.hexInput.value = toHex(parsed);
    this.setValue(toHex(parsed), true);
  }

  private startDrag(kind: "sv" | "hue", event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.dragging = kind;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    (kind === "sv" ? this.sv : this.hue).classList.add("is-dragging");
    this.dragTo(event);
  }

  private dragTo(event: PointerEvent): void {
    const target = this.dragging === "hue" ? this.hue : this.sv;
    const rect = target.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    if (this.dragging === "hue") {
      this.hueValue = clamp((event.clientX - rect.left) / rect.width, 0, 1) * 360;
    } else {
      this.sat = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      this.val = clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1);
    }
    this.paint();
    this.options.preview(this.currentHex());
  }

  private position(): void {
    if (!this.anchor) return;
    const width = 276;
    const margin = 8;
    const rect = this.anchor.getBoundingClientRect();
    const available = this.el.offsetHeight || 340;
    const left = clamp(rect.right - width, margin, Math.max(margin, window.innerWidth - width - margin));
    let top = rect.bottom + 6;
    if (top + available > window.innerHeight - margin) top = Math.max(margin, rect.top - available - 6);
    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
    this.el.style.transformOrigin = `${Math.round(clamp(rect.left + rect.width / 2 - left, 12, width - 12))}px ${top < rect.top ? available : 0}px`;
  }

  private readonly reposition = (): void => {
    if (!this.isOpen) return;
    this.position();
  };

  private readonly onOutside = (event: PointerEvent): void => {
    const target = event.target as Node;
    if (this.el.contains(target)) return;
    if (this.anchor?.contains(target)) return;
    this.close(true);
  };

  /** The popover's focusable controls, in tab order. Hidden ones drop out. */
  private focusables(): HTMLElement[] {
    const nodes = this.el.querySelectorAll<HTMLElement>("button, input, [tabindex='0']");
    return Array.from(nodes).filter((node) => node.tabIndex >= 0 && !node.hidden && !(node as HTMLButtonElement).disabled && node.getClientRects().length > 0);
  }

  private readonly onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.close(false);
      return;
    }
    if (event.key === "Tab") {
      // Keep focus in the dialog: the last control wraps to the first and the first to the last.
      const list = this.focusables();
      const first = list[0];
      const last = list[list.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (!this.el.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
      return;
    }
    // Enter accepts only from the two colour fields. On a button it belongs to that button.
    if (event.key === "Enter" && (document.activeElement === this.sv || document.activeElement === this.hue)) {
      event.preventDefault();
      event.stopPropagation();
      this.close(true);
    }
  };
}
