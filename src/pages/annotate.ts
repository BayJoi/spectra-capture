/**
 * Annotate page: a full-resolution canvas editor over the pending capture.
 *
 * Marks are live objects (geometry + Style), never flattened pixels. The inspector is
 * context-sensitive: with a selection it edits the selected marks (multi-select aware, with a
 * "Mixed" state), otherwise it edits the active tool's remembered options. Control changes preview
 * live and commit exactly one undo step on release; Escape cancels. No libraries, no network.
 */

import { pulse } from "../popup/motion";
import { closeCountdown } from "../shared/auto-close";
import { saveBlob } from "../shared/download-wait";
import { applyMotionPreference } from "../shared/motion-pref";
import { el, onResize } from "../shared/dom";
import { readPendingImage, type PendingImage } from "../shared/pending-image";
import { hydrateButtons, hydrateButton } from "../ui/button";
import { ColorPicker } from "../ui/color-picker";
import { enhanceRange, paintRange } from "../ui/range";
import { safeDownloadPath } from "../validation/filename";
import {
  clampPercent,
  DEFAULT_PREVIEW,
  parsePreviewSetting,
  PREVIEW_CHOICES,
  previewScaleFor,
  previewSummary,
  type PreviewChoice,
  type PreviewSetting,
} from "../shared/preview-scale";
import type { ImageFormat } from "../shared/types";
import { isLargeEditorImage } from "../shared/editor";
import { readImageInfoFromBlob } from "../capture/image-validation";

const MAX_UNDO = 50;
const MIXED = Symbol("mixed");
const ZOOM_MIN = 0.03;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.2;
/** A click this close to a hairline selects it; the distance is in screen pixels at any zoom. */
const HIT_SLOP = 8;
/** Snapping pulls a point onto a guide within this screen distance. */
const SNAP_SLOP = 7;

type Tool = "select" | "pen" | "line" | "arrow" | "rect" | "ellipse" |
  "highlight" | "blur" | "pixelate" | "text" | "eraser";
type StatusState = "idle" | "done" | "error";
type Blend =
  | "source-over" | "multiply" | "darken" | "color-burn" | "lighten" | "screen" | "color-dodge"
  | "overlay" | "soft-light" | "hard-light" | "difference" | "exclusion" | "hue" | "saturation"
  | "color" | "luminosity";
type ArrowHead = "none" | "triangle" | "arrow" | "bar" | "diamond" | "circle";
type Dash = "solid" | "dashed" | "dotted";
type Look = "normal" | "overlay";

interface Point { x: number; y: number }
interface Box { x: number; y: number; w: number; h: number }

interface Style {
  /** "overlay" paints the Area/Element picker look; "normal" is a plain stroke and fill. */
  look: Look;
  /** 0–1 veil alpha for a rectangle/ellipse; 0 leaves the capture untouched. */
  dim: number;
  /** Whether the veil covers the surround ("outside") or the box itself ("inside"). */
  dimTarget: "outside" | "inside";
  /** Veil colour. Kept separate from the stroke so a dim can be tinted without moving the frame. */
  dimColor: string;
  stroke: string;
  fill: string | null;   // null = no fill (transparent); a string is a CSS colour
  width: number;
  opacity: number;
  blend: Blend;
  dash: Dash;
  headStart: ArrowHead;
  headEnd: ArrowHead;
  headSize: number;
  fontSize: number;
  /** A built-in alias ("sans", "serif", "mono") or an installed family name. */
  fontFamily: string;
  fontWeight: "400" | "700";
  textAlign: "left" | "center" | "right";
  shadowOn: boolean;
  shadowX: number;
  shadowY: number;
  shadowBlur: number;
  /** 0–1. The hex field stays a plain colour; alpha is applied when the shadow is painted. */
  shadowOpacity: number;
  shadowColor: string;
}
type ShadowStyle = Pick<Style, "shadowOn" | "shadowX" | "shadowY" | "shadowBlur" | "shadowOpacity">;
type ColorField = "stroke" | "fill" | "shadowColor" | "dimColor";
const FONT_STACK: Record<"sans" | "serif" | "mono", string> = {
  sans: "Inter, system-ui, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  mono: "ui-monospace, 'SFMono-Regular', Consolas, monospace",
};
/**
 * A family name is used as a quoted CSS family followed by the bundled fallbacks. The name is
 * stripped of quotes, semicolons and braces so a stored preset can never inject CSS; installed
 * fonts then resolve locally, and anything missing falls back to Inter.
 */
function fontStack(family: string): string {
  const preset = (FONT_STACK as Record<string, string | undefined>)[family];
  if (preset) return preset;
  const safe = family.replace(/["\\;{}<>]/g, "").trim().slice(0, 64);
  return `"${safe}", ${FONT_STACK.sans}`;
}
interface FontChoice { id: string; label: string; tag?: string }
/** Built-in aliases first, then families that ship with Windows, macOS and Linux desktops. */
const FONT_CHOICES: readonly FontChoice[] = [
  { id: "sans", label: "Inter Sans", tag: "bundled" },
  { id: "serif", label: "Serif", tag: "stack" },
  { id: "mono", label: "Mono", tag: "stack" },
  { id: "Segoe UI", label: "Segoe UI", tag: "system" },
  { id: "Arial", label: "Arial", tag: "system" },
  { id: "Calibri", label: "Calibri", tag: "system" },
  { id: "Cambria", label: "Cambria", tag: "system" },
  { id: "Georgia", label: "Georgia", tag: "system" },
  { id: "Times New Roman", label: "Times New Roman", tag: "system" },
  { id: "Verdana", label: "Verdana", tag: "system" },
  { id: "Tahoma", label: "Tahoma", tag: "system" },
  { id: "Trebuchet MS", label: "Trebuchet MS", tag: "system" },
  { id: "Courier New", label: "Courier New", tag: "system" },
  { id: "Consolas", label: "Consolas", tag: "system" },
  { id: "Comic Sans MS", label: "Comic Sans MS", tag: "system" },
  { id: "Impact", label: "Impact", tag: "system" },
];
let localFonts: FontChoice[] = [];
let fontsScanned = false;

interface ShapeBase { id: number; style: Style; visible: boolean; locked: boolean; name: string }
interface PathShape extends ShapeBase {
  kind: "path"; tool: "pen" | "highlight" | "eraser"; points: Point[];
  /** Indices where a merged stroke starts again, so two strokes never join. */
  cuts?: number[];
}
interface LineShape extends ShapeBase { kind: "line"; tool: "line" | "arrow"; start: Point; end: Point }
interface BoxShape extends ShapeBase { kind: "box"; tool: "rect" | "ellipse" | "blur" | "pixelate"; start: Point; end: Point }
interface TextShape extends ShapeBase { kind: "text"; tool: "text"; at: Point; text: string }
type Shape = PathShape | LineShape | BoxShape | TextShape;
type StyleField = keyof Style;

const BLEND_GROUPS: Array<[string, Blend[]]> = [
  ["Normal", ["source-over"]],
  ["Darken", ["multiply", "darken", "color-burn"]],
  ["Lighten", ["screen", "lighten", "color-dodge"]],
  ["Contrast", ["overlay", "soft-light", "hard-light"]],
  ["Comparison", ["difference", "exclusion"]],
  ["Component", ["hue", "saturation", "color", "luminosity"]],
];
const BLEND_LABEL: Record<Blend, string> = {
  "source-over": "Normal", multiply: "Multiply", darken: "Darken", "color-burn": "Color burn",
  screen: "Screen", lighten: "Lighten", "color-dodge": "Color dodge", overlay: "Overlay",
  "soft-light": "Soft light", "hard-light": "Hard light", difference: "Difference", exclusion: "Exclusion",
  hue: "Hue", saturation: "Saturation", color: "Color", luminosity: "Luminosity",
};
const HEADS: ArrowHead[] = ["none", "triangle", "arrow", "bar", "diamond", "circle"];
const DASHES: Dash[] = ["solid", "dashed", "dotted"];
const DASH_LABEL: Record<Dash, string> = { solid: "Solid", dashed: "Dashed", dotted: "Dotted" };
const FIELD_LABEL: Partial<Record<StyleField, string>> = {
  look: "Mark style", dim: "Dim amount", dimTarget: "Dim area", dimColor: "Dim colour", stroke: "Stroke colour", fill: "Fill",
  width: "Size", opacity: "Opacity", blend: "Blend",
  dash: "Stroke style", headStart: "Start head", headEnd: "End head", headSize: "Head size",
  fontSize: "Font size", fontFamily: "Font", fontWeight: "Weight", textAlign: "Alignment",
  shadowOn: "Text shadow", shadowX: "Shadow X", shadowY: "Shadow Y", shadowBlur: "Shadow blur",
  shadowOpacity: "Shadow opacity", shadowColor: "Shadow colour",
};
const TOOLS: readonly Tool[] = ["select", "pen", "line", "arrow", "rect", "ellipse", "highlight", "blur", "pixelate", "text", "eraser"];
const TOOL_LABEL: Record<Tool, string> = {
  select: "Select", pen: "Pen", line: "Line", arrow: "Arrow", rect: "Rectangle", ellipse: "Ellipse",
  highlight: "Highlight", blur: "Blur", pixelate: "Pixelate", text: "Text", eraser: "Eraser",
};
/** Tools that complete one mark and can hand control back to Select. */
const ONE_SHOT = new Set<Tool>(["line", "arrow", "rect", "ellipse", "blur", "pixelate", "text"]);
const HIGHLIGHT_COLOR = "#f5d200";
const HIGHLIGHT_ALPHA = 1;
/** Sumi ink: the palette's ink, used by presets, shadows and text. */
const INK = "#2e2118";
/** Aizome indigo and washi paper, the other two palette colours presets use. */
const INDIGO = "#23406b";
const PAPER = "#fffdf6";
/** Wells show this hatch when a value is "no fill"... */
const NO_COLOUR_SWATCH = "repeating-linear-gradient(45deg,#cfc7b6 0 4px,#fffaf0 4px 8px)";
/** ...and this one when a multi-selection disagrees. */
const MIXED_SWATCH = "repeating-linear-gradient(45deg,#bbb 0 4px,#ddd 4px 8px)";
/** The picker overlay's veil colour; a mark's DIM amount supplies the alpha. */
const OVERLAY_VEIL = "#14100c";
const OVERLAY_TINT = "rgba(194, 64, 43, 0.04)";
/** A new rectangle or ellipse dims its surround at the picker's original veil strength. */
const DEFAULT_DIM = 0.34;
/** Text can be a headline, not just a label: an 8K capture needs very large type. */
const MAX_FONT_SIZE = 2400;
const OVERLAY_ACCENT = "#c2402b";
/** Picker geometry in capture pixels: shadow offset, bracket gap, thickness and arm length. */
const OVERLAY_SHADOW = 4;
const OVERLAY_GAP = 4;
const OVERLAY_TICK = 3;
const OVERLAY_ARM = 16;
/** One-click shadow looks, defined in capture pixels and scaled like the remembered defaults. */
interface Preset {
  id: string;
  label: string;
  tools: readonly Tool[];
  style: Partial<Style>;
  custom?: boolean;
}
/**
 * Named looks in the Spectra palette (sumi ink, shu vermilion, aizome indigo, washi paper), defined in
 * capture pixels at 1600 px and scaled with the capture exactly like the remembered defaults.
 */
const BUILT_IN_PRESETS: readonly Preset[] = [
  { id: "ink", label: "Ink", tools: ["pen", "line", "arrow", "rect", "ellipse"], style: { look: "normal", dim: 0, stroke: INK, width: 3, dash: "solid", fill: null, blend: "source-over", opacity: 1 } },
  { id: "brush", label: "Brush", tools: ["pen"], style: { stroke: INK, width: 9, dash: "solid", blend: "source-over", opacity: 1 } },
  { id: "shu", label: "Shu", tools: ["pen", "line", "arrow", "rect", "ellipse"], style: { look: "normal", dim: 0, stroke: OVERLAY_ACCENT, width: 4, dash: "solid", fill: null, opacity: 1 } },
  { id: "aizome", label: "Aizome", tools: ["pen", "line", "arrow", "rect", "ellipse"], style: { look: "normal", dim: 0, stroke: INDIGO, width: 3, dash: "solid", fill: null, opacity: 1 } },
  { id: "dot", label: "Dotted", tools: ["pen", "line", "rect", "ellipse"], style: { dim: 0, stroke: INK, width: 3, dash: "dotted", opacity: 1 } },
  { id: "hairline", label: "Hairline", tools: ["line", "arrow"], style: { stroke: INK, width: 1, dash: "solid", headStart: "none", headEnd: "none" } },
  { id: "callout", label: "Callout", tools: ["line", "arrow"], style: { stroke: OVERLAY_ACCENT, width: 3, headEnd: "triangle", headSize: 18 } },
  { id: "pointer", label: "Pointer", tools: ["line", "arrow"], style: { stroke: INK, width: 2, headEnd: "arrow", headSize: 14 } },
  { id: "dimension", label: "Dimension", tools: ["line", "arrow"], style: { stroke: INDIGO, width: 1, headStart: "bar", headEnd: "bar", headSize: 14 } },
  { id: "sketch", label: "Sketch", tools: ["pen", "line", "arrow"], style: { stroke: INK, width: 2, dash: "dashed", opacity: 0.75 } },
  { id: "sumi", label: "Sumi wash", tools: ["pen"], style: { stroke: INK, width: 18, dash: "solid", blend: "multiply", opacity: 0.45 } },
  { id: "link", label: "Link", tools: ["line", "arrow"], style: { stroke: INDIGO, width: 2, dash: "dotted", headEnd: "arrow", headSize: 12 } },
  { id: "spotlight", label: "Spotlight", tools: ["rect", "ellipse"], style: { look: "overlay", dimTarget: "outside", dim: DEFAULT_DIM, stroke: OVERLAY_ACCENT, width: 2, opacity: 1 } },
  { id: "inset", label: "Inset dim", tools: ["rect", "ellipse"], style: { look: "normal", dimTarget: "inside", dim: DEFAULT_DIM, stroke: OVERLAY_ACCENT, width: 2, dash: "solid", fill: null, opacity: 1 } },
  { id: "outline", label: "Outline", tools: ["rect", "ellipse"], style: { look: "normal", dim: 0, stroke: OVERLAY_ACCENT, width: 2, dash: "solid", fill: null, opacity: 1 } },
  { id: "card", label: "Card", tools: ["rect", "ellipse"], style: { look: "normal", dim: 0, stroke: INK, width: 2, dash: "solid", fill: PAPER, opacity: 1 } },
  { id: "stamp", label: "Stamp", tools: ["rect", "ellipse"], style: { look: "normal", dim: 0, stroke: OVERLAY_ACCENT, width: 7, dash: "solid", fill: null, opacity: 1 } },
  { id: "blueprint", label: "Blueprint", tools: ["rect", "ellipse"], style: { look: "normal", dim: 0, stroke: INDIGO, width: 2, dash: "dashed", fill: null, opacity: 1 } },
  { id: "frame", label: "Frame", tools: ["rect", "ellipse"], style: { look: "normal", dim: 0, stroke: INK, width: 6, dash: "solid", fill: null, opacity: 1 } },
  { id: "tint", label: "Tint box", tools: ["rect", "ellipse"], style: { look: "normal", dim: 0, stroke: OVERLAY_ACCENT, width: 2, dash: "solid", fill: "#c2402b26", opacity: 1 } },
  { id: "marker", label: "Marker", tools: ["highlight"], style: { stroke: HIGHLIGHT_COLOR, width: 28, dash: "solid", blend: "difference", opacity: 1 } },
  { id: "wash", label: "Wide wash", tools: ["highlight"], style: { stroke: HIGHLIGHT_COLOR, width: 64, dash: "solid", blend: "multiply", opacity: 0.6 } },
  { id: "shu-wash", label: "Shu wash", tools: ["highlight"], style: { stroke: OVERLAY_ACCENT, width: 36, dash: "solid", blend: "multiply", opacity: 0.45 } },
  { id: "focus", label: "Focus bar", tools: ["highlight"], style: { stroke: HIGHLIGHT_COLOR, width: 14, dash: "solid", blend: "multiply", opacity: 0.9 } },
  // Text looks are combinations, not one knob: family, weight, alignment and shadow all differ.
  { id: "hero", label: "Hero", tools: ["text"], style: { fontSize: 72, fontWeight: "700", fontFamily: "sans", stroke: PAPER, textAlign: "left", shadowOn: true, shadowX: 4, shadowY: 4, shadowBlur: 0, shadowOpacity: 1, shadowColor: OVERLAY_ACCENT, opacity: 1 } },
  { id: "poster", label: "Poster", tools: ["text"], style: { fontSize: 120, fontWeight: "700", fontFamily: "sans", stroke: PAPER, textAlign: "center", shadowOn: true, shadowX: 0, shadowY: 10, shadowBlur: 18, shadowOpacity: 0.55, shadowColor: INK, opacity: 1 } },
  { id: "title", label: "Title", tools: ["text"], style: { fontSize: 44, fontWeight: "700", fontFamily: "sans", stroke: INK, textAlign: "left", shadowOn: false } },
  { id: "heading", label: "Heading", tools: ["text"], style: { fontSize: 30, fontWeight: "700", fontFamily: "sans", stroke: INK, textAlign: "left", shadowOn: false } },
  { id: "label", label: "Label", tools: ["text"], style: { fontSize: 18, fontWeight: "700", fontFamily: "mono", stroke: PAPER, textAlign: "left", shadowOn: true, shadowX: 2, shadowY: 2, shadowBlur: 0, shadowOpacity: 1, shadowColor: OVERLAY_ACCENT } },
  { id: "stamp", label: "Stamp", tools: ["text"], style: { fontSize: 28, fontWeight: "700", fontFamily: "mono", stroke: OVERLAY_ACCENT, textAlign: "left", shadowOn: false } },
  { id: "quote", label: "Quote", tools: ["text"], style: { fontSize: 20, fontWeight: "400", fontFamily: "serif", stroke: INDIGO, textAlign: "center", shadowOn: false } },
  { id: "note", label: "Note", tools: ["text"], style: { fontSize: 22, fontWeight: "400", fontFamily: "serif", stroke: INK, textAlign: "left", shadowOn: false } },
  { id: "caption", label: "Caption", tools: ["text"], style: { fontSize: 15, fontWeight: "400", fontFamily: "sans", stroke: INK, textAlign: "left", shadowOn: false } },
  { id: "footnote", label: "Footnote", tools: ["text"], style: { fontSize: 12, fontWeight: "400", fontFamily: "sans", stroke: INK, textAlign: "left", shadowOn: false } },
  { id: "soft-blur", label: "Soft blur", tools: ["blur"], style: { width: 8, opacity: 0.9 } },
  { id: "heavy-blur", label: "Heavy blur", tools: ["blur"], style: { width: 40, opacity: 1 } },
  { id: "redact", label: "Redact", tools: ["blur", "pixelate"], style: { width: 60, opacity: 1 } },
  { id: "pixel-light", label: "Light pixel", tools: ["pixelate"], style: { width: 12, opacity: 1 } },
  { id: "pixel-coarse", label: "Coarse pixel", tools: ["pixelate"], style: { width: 24, opacity: 1 } },
  { id: "pixel-strong", label: "Strong pixel", tools: ["pixelate"], style: { width: 36, opacity: 1 } },
];
const PRESET_LIMIT = 24;
const SHADOW_PRESETS: ReadonlyArray<{ id: string; label: string; value: ShadowStyle }> = [
  { id: "off", label: "Off", value: { shadowOn: false, shadowX: 4, shadowY: 4, shadowBlur: 0, shadowOpacity: 1 } },
  { id: "hard", label: "Hard", value: { shadowOn: true, shadowX: 4, shadowY: 4, shadowBlur: 0, shadowOpacity: 1 } },
  { id: "soft", label: "Soft", value: { shadowOn: true, shadowX: 3, shadowY: 4, shadowBlur: 10, shadowOpacity: 0.45 } },
  { id: "lift", label: "Lift", value: { shadowOn: true, shadowX: 0, shadowY: 8, shadowBlur: 16, shadowOpacity: 0.5 } },
  { id: "glow", label: "Glow", value: { shadowOn: true, shadowX: 0, shadowY: 0, shadowBlur: 18, shadowOpacity: 0.9 } },
];

/** Which controls each tool exposes. Selection mode derives its own union from the marks. */
type ControlId = "presets" | "look" | "dim" | "stroke" | "width" | "dash" | "fill" | "opacity" | "blend" | "heads" | "size" | "font" | "shadow";
const CONTROL_ORDER: ControlId[] = ["presets", "look", "dim", "stroke", "width", "dash", "fill", "opacity", "blend", "heads", "size", "font", "shadow"];
/** DIM has two directions plus an off chip; a slider sets the amount. */
const DIM_SEGMENTS: ReadonlyArray<["outside" | "inside" | "off", string]> = [
  ["outside", "Outside"], ["inside", "Inside"], ["off", "Off"],
];
const TOOL_CONTROLS: Record<Tool, ControlId[]> = {
  select: [],
  pen: ["presets", "stroke", "width", "dash", "opacity", "blend"],
  line: ["presets", "stroke", "width", "dash", "opacity", "blend", "heads", "size"],
  arrow: ["presets", "stroke", "width", "dash", "opacity", "blend", "heads", "size"],
  rect: ["presets", "look", "dim", "stroke", "width", "dash", "fill", "opacity", "blend"],
  ellipse: ["presets", "look", "dim", "stroke", "width", "dash", "fill", "opacity", "blend"],
  highlight: ["presets", "stroke", "width", "dash", "opacity", "blend"],
  blur: ["presets", "width", "opacity"],
  pixelate: ["presets", "width", "opacity"],
  text: ["presets", "stroke", "font", "opacity", "shadow", "blend"],
  eraser: ["width", "opacity"],
};

/** The same slider is reconfigured per tool: distinct label, unit and range. */
const SIZE_CONFIG: Record<Tool, { label: string; unit: string; min: number; max: number; default: number }> = {
  select: { label: "Size", unit: "px", min: 1, max: 64, default: 3 },
  pen: { label: "Pen size", unit: "px", min: 1, max: 120, default: 3 },
  line: { label: "Stroke weight", unit: "px", min: 1, max: 120, default: 3 },
  arrow: { label: "Stroke weight", unit: "px", min: 1, max: 120, default: 3 },
  rect: { label: "Stroke weight", unit: "px", min: 1, max: 120, default: 3 },
  ellipse: { label: "Stroke weight", unit: "px", min: 1, max: 120, default: 3 },
  highlight: { label: "Highlight size", unit: "px", min: 8, max: 260, default: 24 },
  blur: { label: "Blur radius", unit: "px", min: 2, max: 200, default: 16 },
  pixelate: { label: "Block size", unit: "px", min: 2, max: 160, default: 12 },
  text: { label: "Font size", unit: "px", min: 8, max: MAX_FONT_SIZE, default: 24 },
  eraser: { label: "Eraser size", unit: "px", min: 4, max: 300, default: 24 },
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
/**
 * Canvas shadows need an alpha the hex field cannot express. A 3/4/6/8-digit hex keeps any alpha it
 * already carries and the shadow-opacity slider scales it, so the slider always changes the shadow.
 */
function withAlpha(color: string, alpha: number): string {
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim())?.[1]?.toLowerCase();
  if (!hex) return color;
  const full = hex.length <= 4 ? hex.split("").map((c) => c + c).join("") : hex;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const own = full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1;
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha * own, 0, 1).toFixed(3)})`;
}

const app = el<HTMLElement>("app");
const largeGate = el<HTMLElement>("large-gate");
const largeTitle = el<HTMLElement>("large-title");
const largeText = el<HTMLElement>("large-text");
const largeNext = el<HTMLButtonElement>("large-next");
const largeCancel = el<HTMLButtonElement>("large-cancel");
const stage = el<HTMLElement>("stage");
const canvas = el<HTMLCanvasElement>("canvas");
const ctx = canvas.getContext("2d")!;
const wrap = el<HTMLElement>("canvas-wrap");
const overlay = el<HTMLElement>("sel-overlay");
const frame = el<HTMLElement>("sel-frame");
const sizeLabel = el<HTMLElement>("sel-size");
const dims = el<HTMLElement>("dims");
const statusEl = el<HTMLElement>("status");
const statusText = el<HTMLElement>("status-text");
const statusLive = el<HTMLElement>("status-live");
const undoBtn = el<HTMLButtonElement>("undo");
const redoBtn = el<HTMLButtonElement>("redo");
const clearBtn = el<HTMLButtonElement>("clear");
const saveBtn = el<HTMLButtonElement>("save");
const keepOpen = el<HTMLInputElement>("keep-open");
const closeIn = el<HTMLElement>("close-in");
const mastExport = el<HTMLElement>("mast-export");
const exportFormatSelect = el<HTMLSelectElement>("export-format");
const exportQuality = el<HTMLInputElement>("export-quality");
const zoomOut = el<HTMLButtonElement>("zoom-out");
const zoomIn = el<HTMLButtonElement>("zoom-in");
const zoomFit = el<HTMLButtonElement>("zoom-fit");
const zoomLevel = el<HTMLOutputElement>("zoom-level");
const toolButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".tool[data-tool]"));
type ToolPane = "tools" | "effects";
const toolTabs = Array.from(document.querySelectorAll<HTMLButtonElement>(".tool-tab[data-pane]"));
const toolTabsGroup = el<HTMLElement>("tool-tabs");
const toolPanes = Array.from(document.querySelectorAll<HTMLElement>("[data-pane-panel]"));

const inspTitle = el<HTMLElement>("insp-title");
const inspKind = el<HTMLElement>("insp-kind");
const inspEmpty = el<HTMLElement>("insp-empty");
const ctrlSections = new Map<ControlId, HTMLElement>();
for (const id of CONTROL_ORDER) {
  const node = document.getElementById(`ctrl-${id}`);
  if (node) ctrlSections.set(id, node);
}
const strokeWell = el<HTMLButtonElement>("stroke-well");
const strokeHex = el<HTMLInputElement>("stroke-hex");
const eyedrop = el<HTMLButtonElement>("eyedrop");
const widthRange = el<HTMLInputElement>("width-range");
const widthOut = el<HTMLOutputElement>("width-out");
const sizeTitle = el<HTMLElement>("size-title");
const dashSeg = el<HTMLElement>("dash-seg");
const lookSeg = el<HTMLElement>("look-seg");
const dimSeg = el<HTMLElement>("dim-seg");
const dimRange = el<HTMLInputElement>("dim");
const dimOut = el<HTMLOutputElement>("dim-out");
const dimWell = el<HTMLButtonElement>("dim-well");
const dimHex = el<HTMLInputElement>("dim-hex");
const presetRow = el<HTMLElement>("preset-row");
const presetName = el<HTMLInputElement>("preset-name");
const presetSave = el<HTMLButtonElement>("preset-save");
const presetSaveRow = el<HTMLElement>("preset-save-row");
const opacity = el<HTMLInputElement>("opacity");
const opacityOut = el<HTMLOutputElement>("opacity-out");
const fillWell = el<HTMLButtonElement>("fill-well");
const fillHex = el<HTMLInputElement>("fill-hex");
const fillClear = el<HTMLButtonElement>("fill-clear");
const blendBtn = el<HTMLButtonElement>("blend-btn");
const blendValue = el<HTMLElement>("blend-value");
const blendList = el<HTMLUListElement>("blend-list");
const headEndSeg = el<HTMLElement>("head-end");
const headStartSeg = el<HTMLElement>("head-start");
const headSize = el<HTMLInputElement>("head-size");
const headSizeOut = el<HTMLOutputElement>("head-size-out");
const fontBtn = el<HTMLButtonElement>("font-btn");
const fontValue = el<HTMLElement>("font-value");
const fontPanel = el<HTMLElement>("font-panel");
const fontOptions = el<HTMLElement>("font-options");
const fontSearch = el<HTMLInputElement>("font-search");
const fontNote = el<HTMLElement>("font-note");
const fontSample = el<HTMLElement>("font-sample");
const weightSeg = el<HTMLElement>("weight-seg");
const alignSeg = el<HTMLElement>("align-seg");
const fontSize = el<HTMLInputElement>("font-size");
const fontSizeOut = el<HTMLOutputElement>("font-size-out");
const shadowOn = el<HTMLInputElement>("shadow-on");
const shadowControls = el<HTMLElement>("shadow-controls");
const shadowX = el<HTMLInputElement>("shadow-x");
const shadowXOut = el<HTMLOutputElement>("shadow-x-out");
const shadowY = el<HTMLInputElement>("shadow-y");
const shadowYOut = el<HTMLOutputElement>("shadow-y-out");
const previewBtn = el<HTMLButtonElement>("preview-btn");
const previewChoiceText = el<HTMLElement>("preview-value");
const previewList = el<HTMLUListElement>("preview-list");
const previewPercent = el<HTMLInputElement>("preview-percent");
const shadowBlur = el<HTMLInputElement>("shadow-blur");
const shadowBlurOut = el<HTMLOutputElement>("shadow-blur-out");
const shadowOpacity = el<HTMLInputElement>("shadow-opacity");
const shadowOpacityOut = el<HTMLOutputElement>("shadow-opacity-out");
const shadowPreset = el<HTMLElement>("shadow-preset");
const shadowWell = el<HTMLButtonElement>("shadow-well");
const shadowHex = el<HTMLInputElement>("shadow-hex");
const oneShotBox = el<HTMLInputElement>("one-shot");
const mergeStrokesBox = el<HTMLInputElement>("merge-strokes");
const guidesBox = el<HTMLInputElement>("guides-on");
const rulerH = el<HTMLCanvasElement>("ruler-h");
const rulerV = el<HTMLCanvasElement>("ruler-v");
const snapGuides = el<HTMLElement>("snap-guides");
const guideV = snapGuides.querySelector<HTMLElement>(".guide-v")!;
const guideH = snapGuides.querySelector<HTMLElement>(".guide-h")!;
const layerUp = el<HTMLButtonElement>("layer-up");
const layerDown = el<HTMLButtonElement>("layer-down");
const layerDup = el<HTMLButtonElement>("layer-dup");
const layerDel = el<HTMLButtonElement>("layer-del");
const layerAll = el<HTMLButtonElement>("layer-all");
const layerNone = el<HTMLButtonElement>("layer-none");
const layerInvert = el<HTMLButtonElement>("layer-invert");
const layerList = el<HTMLElement>("layer-list");
const selCountEl = el<HTMLElement>("sel-count");

// The editor's entrance animation leaves a transform on .editor-body, which would make it the
// containing block for a fixed menu and offset it by the header height. Portalling the two menus
// to <body> keeps them in viewport coordinates, above the inspector and clear of its scrolling.
document.body.append(blendList, fontPanel);

let pending: PendingImage | null = null;
/** The editor's own export choice. Only shown when the setting is on. */
let exportChoices = false;
/** Copy instead of saving, when "Copy only" was set with clipboard copy. */
let copyOnlyAction = false;
let exportFormat: ImageFormat = "png";
let exportQualityValue = 92;
let baseImage: HTMLImageElement | null = null;
let baseCanvas: CanvasImageSource | null = null;
/**
 * The capture drawn once at the on-screen size, so a repaint blits 1:1 instead of scaling the whole
 * image again. One base path at every size: a quarter of the pixels at the default 1/2 preview, and
 * the same pixels a full-size copy made, so a repaint is byte-identical with or without the cache.
 */
let basePreview: HTMLCanvasElement | null = null;
let imageUrl: string | null = null;
let pixel: HTMLCanvasElement | null = null;
let layerBuffer: HTMLCanvasElement | null = null;
/** Bumped whenever the marks below an effect change, so a cached blur knows it is stale. */
let sceneEpoch = 0;
let tool: Tool = "select";
let shapes: Shape[] = [];
/** Single source of truth for selection — canvas and layer rows both read this. */
const selected = new Set<number>();
let anchor: number | null = null;
let nextId = 1;
let pickingColor = false;
let recent: string[] = [];
/** User presets, saved from the current style and persisted in chrome.storage.local. */
interface StoredPreset { id: string; label: string; tool: Tool; style: Partial<Style> }
let customPresets: Preset[] = [];
let presetSeq = 0;
/** Key of the preset chips currently in the DOM, so unchanged lists are not rebuilt. */
let renderedPresets = "";
/** One undo step: the marks and every tool's remembered options. */
interface Snapshot { shapes: Shape[]; defaults: Record<Tool, Style> }
const undoStack: Snapshot[] = [];
const redoStack: Snapshot[] = [];
let viewScale = 1;
let zoomMode: "fit" | "manual" = "fit";
/**
 * The capture in image pixels. The on-screen canvas can be smaller than this (see previewScale), so
 * every geometry question — bounds, clips, snapping, the overlay — asks these, never the canvas.
 */
let imageW = 0;
let imageH = 0;
/** How much smaller the on-screen canvas is than the capture; 1 is full resolution. */
let previewScale = 1;
/**
 * The scale of the paint in progress. It is the canvas' own `previewScale` while the editor repaints,
 * and 1 while Save or Copy renders the full capture, so an effect must sample with this and never
 * with `previewScale`: sampling a full-size export through the preview divisor reads the wrong area.
 */
let paintScale = 1;
let previewSetting: PreviewSetting = DEFAULT_PREVIEW;
/** Middle-button pan state for the stage. */
let pan: { pointerId: number; x: number; y: number; left: number; top: number } | null = null;
/** Density factor applied to remembered defaults and shadow presets on load. */
let contentScale = 1;

const defaultStyle = (): Style => ({
  look: "normal", dim: 0, dimTarget: "outside", dimColor: OVERLAY_VEIL, stroke: OVERLAY_ACCENT, fill: null, width: 3, opacity: 1,
  blend: "source-over", dash: "solid", headStart: "none", headEnd: "triangle", headSize: 14,
  fontSize: 24, fontFamily: "sans", fontWeight: "700", textAlign: "left",
  shadowOn: false, shadowX: 4, shadowY: 4, shadowBlur: 0, shadowOpacity: 1, shadowColor: INK,
});
/** Per-tool remembered settings; tool switches save/restore these (GIMP/Krita pattern). */
const toolDefaults: Record<Tool, Style> = Object.fromEntries(
  TOOLS.map((t) => [t, defaultStyle()]),
) as Record<Tool, Style>;
for (const t of TOOLS) toolDefaults[t].width = SIZE_CONFIG[t].default;
toolDefaults.line.headEnd = "none";
toolDefaults.highlight.stroke = HIGHLIGHT_COLOR;
toolDefaults.highlight.opacity = HIGHLIGHT_ALPHA;
toolDefaults.highlight.blend = "difference";
// Text starts in the Spectra signature: paper-white words over a hard vermilion shadow.
toolDefaults.text.stroke = PAPER;
toolDefaults.text.shadowOn = true;
toolDefaults.text.shadowX = 4;
toolDefaults.text.shadowY = 4;
toolDefaults.text.shadowBlur = 0;
toolDefaults.text.shadowOpacity = 1;
toolDefaults.text.shadowColor = OVERLAY_ACCENT;
// Rect and Ellipse draw the picker overlay by default: vermilion frame on a dimmed surround.
for (const t of ["rect", "ellipse"] as const) {
  toolDefaults[t].look = "overlay";
  toolDefaults[t].dim = DEFAULT_DIM;
  toolDefaults[t].stroke = OVERLAY_ACCENT;
  toolDefaults[t].width = 2;
}
let oneShot = true;
/** Whether a pen, highlight or erase stroke continues the last mark of the same tool. */
let mergeStrokes = true;
/** Rulers and snapping are one toggle: off leaves the stage plain. */
let guidesOn = true;
/** Which colour field the open picker or the canvas eyedropper is writing to. */
let colorField: ColorField | null = null;
let pickField: ColorField = "stroke";
const colorPicker = new ColorPicker({
  preview: (value) => {
    if (!colorField) return;
    previewValue(colorField, value as Style[StyleField]);
    paintWell(colorField, value);
  },
  commit: () => {
    if (!colorField) return;
    const field = colorField;
    const value = tx?.value ?? null;
    commitTx();
    if (typeof value === "string") rememberColor(value);
    colorField = null;
    paintWell(field, typeof value === "string" ? value : null);
  },
  cancel: () => {
    if (!colorField) return;
    cancelTx();
    colorField = null;
  },
  eyedrop: () => {
    const field = colorField;
    colorField = null;
    if (field) void pickColor(field);
  },
  recent: () => recent,
});

type Gesture =
  | { type: "none" }
  | { type: "draw"; shape: Shape; original: Snapshot; pushed: boolean }
  | { type: "move"; ids: number[]; pointer: Point; original: Snapshot; moved: boolean; pushed: boolean }
  | {
    type: "resize"; id: number; corner: string; original: Snapshot; moved: boolean; pushed: boolean;
    /** Text resizes from the ink box captured on press, so its own resizing cannot feed back into it. */
    base: { box: Box; fontSize: number } | null;
  };
let gesture: Gesture = { type: "none" };
/** Redo stack as it was when a gesture began, so an aborted gesture can put it back. */
let redoBefore: Snapshot[] = [];
let textInput: HTMLTextAreaElement | null = null;
/** Top-left of the block being edited, so the words commit where the canvas painted them. */
let textEntryAt: Point | null = null;
let editingTextId: number | null = null;
let renderFrame = 0;
let dirty: Box | null = null;
let fullDirty = false;

/* Live-preview transaction: input events preview without touching history; change commits once. */
type Tx = {
  field: StyleField;
  before: Map<number, Style[StyleField]>;
  beforeTool: Style[StyleField];
  value: Style[StyleField];
  done: boolean;
  /** Painted bounds before the preview started, so a commit only repaints what changed. */
  box: Box | null;
  /** Shared-veil identity before the preview started; the preview itself must not hide it. */
  veil: string;
};
let tx: Tx | null = null;
let keyTimer = 0;
/** True while arrow keys scrub a slider, so its per-press change events do not commit. */
let keyScrubbing = false;
/** Preview overrides applied at render time only; the real shapes stay untouched until commit. */
let preview: Partial<Style> | null = null;
/** Every box a live preview has painted since the last full repaint. */
let previewTrail: Box | null = null;

function isTool(value: string | undefined): value is Tool { return TOOLS.includes(value as Tool); }
function setStatus(message: string, state: StatusState = "idle"): void {
  statusText.textContent = message;
  statusLive.textContent = message;
  statusEl.classList.toggle("is-done", state === "done");
  statusEl.classList.toggle("is-error", state === "error");
  statusEl.classList.remove("flash");
  if (message && document.documentElement.dataset.motion === "on") {
    void statusEl.offsetWidth;
    statusEl.classList.add("flash");
  }
}
function clone(list: Shape[]): Shape[] { return list.map((s) => structuredClone(s)); }
function snapshot(): Snapshot {
  return { shapes: clone(shapes), defaults: structuredClone(toolDefaults) };
}
function applySnapshot(state: Snapshot): void {
  sceneEpoch += 1;
  shapes = state.shapes;
  for (const t of TOOLS) Object.assign(toolDefaults[t], state.defaults[t]);
}
function pushHistory(state: Snapshot = snapshot()): void {
  sceneEpoch += 1;
  undoStack.push(state);
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0;
  updateHistoryButtons();
}
function updateHistoryButtons(): void {
  undoBtn.disabled = undoStack.length === 0;
  redoBtn.disabled = redoStack.length === 0;
  clearBtn.disabled = shapes.length === 0;
}
/** Moves one step between the two stacks; undo and redo differ only in direction and message. */
function stepHistory(from: typeof undoStack, to: typeof undoStack, message: string): void {
  if (colorPicker.isOpen) colorPicker.close(false);
  if (tx && !tx.done) cancelTx();
  const previous = from.pop();
  if (!previous) return;
  to.push(snapshot());
  applySnapshot(previous);
  pruneSelection();
  renderLayers();
  syncInspector();
  render();
  updateHistoryButtons();
  setStatus(message);
}
function undo(): void { stepHistory(undoStack, redoStack, "Undid last change"); }
function redo(): void { stepHistory(redoStack, undoStack, "Redid last change"); }
function pruneSelection(): void {
  const valid = new Set(shapes.map((s) => s.id));
  for (const id of selected) if (!valid.has(id)) selected.delete(id);
  if (anchor !== null && !valid.has(anchor)) anchor = null;
}
function restoreRedo(): void {
  redoStack.splice(0, redoStack.length, ...redoBefore);
  updateHistoryButtons();
}

function toCanvasPoint(event: PointerEvent | MouseEvent): Point {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (imageW / Math.max(1, rect.width)),
    y: (event.clientY - rect.top) * (imageH / Math.max(1, rect.height)),
  };
}
function boxOf(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
function inflate(box: Box, pad: number): Box {
  return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
}
function union(a: Box | null, b: Box): Box {
  if (!a) return b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.w, b.x + b.w);
  const bottom = Math.max(a.y + a.h, b.y + b.h);
  return { x, y, w: right - x, h: bottom - y };
}
function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
/** The part of a box inside the capture, or null when the mark lies wholly outside it. */
function clipToCapture(box: Box): Box | null {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const right = Math.min(imageW, box.x + box.w);
  const bottom = Math.min(imageH, box.y + box.h);
  if (right - x < 1 || bottom - y < 1) return null;
  return { x, y, w: right - x, h: bottom - y };
}

interface TextLayout {
  lines: string[];
  /** Measured width of each line, so the canvas places it with the same helper as the editor. */
  widths: number[];
  width: number; height: number; lineHeight: number; ink: Box;
}
/** Measuring text every pointermove is measurable work on 4K captures; the style key invalidates it. */
const textLayoutCache = new WeakMap<Shape, { key: string; layout: TextLayout }>();
function textLayout(shape: TextShape, style: Style): TextLayout {
  const key = `${shape.text}\u0000${style.fontSize}\u0000${style.fontWeight}\u0000${style.fontFamily}\u0000${style.textAlign}`;
  const cached = textLayoutCache.get(shape);
  if (cached?.key === key) return cached.layout;
  const lineHeight = style.fontSize * 1.25;
  const lines = shape.text.split("\n");
  ctx.save();
  ctx.font = `${style.fontWeight} ${style.fontSize}px ${fontStack(style.fontFamily)}`;
  ctx.textBaseline = "top";
  const measured = lines.map((line) => ctx.measureText(line));
  const widths = measured.map((metrics) => metrics.width);
  const width = Math.max(0, ...widths);
  // Every line starts from the one helper the inline editor uses too: left starts at the
  // anchor, centre is centred on it and right ends at it, so several lines share one block.
  let inkLeft = Infinity, inkTop = Infinity, inkRight = -Infinity, inkBottom = -Infinity;
  measured.forEach((metrics, i) => {
    const lineLeft = lineStart(style, widths[i]!);
    inkLeft = Math.min(inkLeft, lineLeft - metrics.actualBoundingBoxLeft);
    inkRight = Math.max(inkRight, lineLeft + metrics.actualBoundingBoxRight);
    inkTop = Math.min(inkTop, i * lineHeight - metrics.actualBoundingBoxAscent);
    inkBottom = Math.max(inkBottom, i * lineHeight + metrics.actualBoundingBoxDescent);
  });
  ctx.restore();
  const height = lines.length * lineHeight;
  const ink = Number.isFinite(inkLeft) && inkRight > inkLeft && inkBottom > inkTop
    ? { x: inkLeft, y: inkTop, w: inkRight - inkLeft, h: inkBottom - inkTop }
    : { x: 0, y: 0, w: width, h: height };
  const layout = { lines, widths, width, height, lineHeight, ink };
  textLayoutCache.set(shape, { key, layout });
  return layout;
}
/**
 * The painted glyph ink in canvas space. The layout box is what the font advances; installed
 * display faces can carry their ascenders far above it, so the selection frame, the hit area and
 * the erase box all follow the ink instead of a box the letters visibly escape.
 */
function textInkBox(shape: TextShape, style: Style): Box {
  const layout = textLayout(shape, style);
  return { x: shape.at.x + layout.ink.x, y: shape.at.y + layout.ink.y, w: Math.max(1, layout.ink.w), h: Math.max(1, layout.ink.h) };
}
function boundsOf(shape: Shape, style: Style): Box {
  if (shape.kind === "path") {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of shape.points) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
    const pad = Math.max(2, style.width) / 2;
    return inflate({ x: minX, y: minY, w: maxX - minX, h: maxY - minY }, pad);
  }
  if (shape.kind === "line") {
    const pad = Math.max(2, style.width) / 2 + (shape.tool === "arrow" || style.headEnd !== "none" || style.headStart !== "none" ? style.headSize : 0);
    return inflate(boxOf(shape.start, shape.end), pad);
  }
  if (shape.kind === "box") {
    const pad = shape.tool === "rect" || shape.tool === "ellipse" ? Math.max(1, style.width / 2) : 0;
    return inflate(boxOf(shape.start, shape.end), pad);
  }
  const shadowPad = style.shadowOn
    ? Math.max(Math.abs(style.shadowX), Math.abs(style.shadowY)) + style.shadowBlur
    : 0;
  return inflate(textInkBox(shape, style), shadowPad);
}
function bounds(shape: Shape): Box { return boundsOf(shape, styleOf(shape)); }

/** Squared distance from a point to a segment, used for precise line/highlight hit-testing. */
function distanceSq(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return (point.x - a.x) ** 2 + (point.y - a.y) ** 2;
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1);
  const x = a.x + t * dx, y = a.y + t * dy;
  return (point.x - x) ** 2 + (point.y - y) ** 2;
}
function hitShape(shape: Shape, point: Point): boolean {
  const style = styleOf(shape);
  // The slop is a screen distance converted to image pixels. A fixed image-pixel slop meant a
  // fitted 4K/8K capture was a sub-pixel target, so a hairline had to be clicked exactly.
  const slop = HIT_SLOP / Math.max(viewScale, 0.0001);
  const tolerance = style.width / 2 + slop;
  if (shape.kind === "path") {
    const cuts = shape.cuts ?? [];
    if (shape.points.length === 1) return distanceSq(point, shape.points[0]!, shape.points[0]!) <= tolerance ** 2;
    for (let i = 1; i < shape.points.length; i += 1) {
      // The segment that crosses a cut is not drawn, so it must not catch a click either.
      if (cuts.includes(i)) continue;
      if (distanceSq(point, shape.points[i - 1]!, shape.points[i]!) <= tolerance ** 2) return true;
    }
    return false;
  }
  if (shape.kind === "line") {
    return distanceSq(point, shape.start, shape.end) <= (tolerance + (style.headEnd !== "none" || style.headStart !== "none" ? style.headSize : 0)) ** 2;
  }
  const b = inflate(bounds(shape), slop);
  return point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h;
}

function hitTest(point: Point): Shape | null {
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const shape = shapes[i]!;
    if (!shape.visible || shape.locked) continue;
    if (hitShape(shape, point)) return shape;
  }
  // Once a line, arrow or pen stroke is selected, its whole box is a grab target too — the same
  // way a highlight's is — so a hairline is easy to move. Only selected marks get this pass: an
  // unselected diagonal stroke's large box would otherwise swallow clicks on empty canvas. An
  // unselected stroke is still picked up by the 8 px ink tolerance above. This pass also runs
  // after every precise hit, so a box never takes a click from another mark's stroke or area.
  const slop = HIT_SLOP / Math.max(viewScale, 0.0001);
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const shape = shapes[i]!;
    if (!shape.visible || shape.locked || !selected.has(shape.id)) continue;
    if (shape.kind !== "path" && shape.kind !== "line") continue;
    const b = inflate(bounds(shape), slop);
    if (point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h) return shape;
  }
  return null;
}

/* ---------- selection model ---------- */

const layerOrder = (): number[] => [...shapes].reverse().map((s) => s.id);
function selectOnly(id: number | null): void {
  selected.clear();
  if (id !== null) selected.add(id);
  anchor = id;
  syncSelection();
}
function toggleSelect(id: number): void {
  if (selected.has(id)) selected.delete(id); else selected.add(id);
  anchor = id;
  syncSelection();
}
function selectRange(id: number): void {
  const order = layerOrder();
  const a = order.indexOf(anchor ?? id);
  const b = order.indexOf(id);
  if (a < 0 || b < 0) { selectOnly(id); return; }
  selected.clear();
  for (let i = Math.min(a, b); i <= Math.max(a, b); i += 1) selected.add(order[i]!);
  syncSelection();
}
function selectAll(): void {
  selected.clear();
  for (const s of shapes) selected.add(s.id);
  anchor = shapes[shapes.length - 1]?.id ?? null;
  syncSelection();
  setStatus(`Selected ${shapes.length} mark${shapes.length === 1 ? "" : "s"}`);
}
function deselectAll(): void {
  selected.clear();
  anchor = null;
  syncSelection();
}
function invertSelection(): void {
  const next = new Set<number>();
  for (const s of shapes) if (!selected.has(s.id)) next.add(s.id);
  selected.clear();
  for (const id of next) selected.add(id);
  syncSelection();
  setStatus(`Inverted selection: ${selected.size} mark${selected.size === 1 ? "" : "s"}`);
}
function onRowPointer(id: number, event: MouseEvent): void {
  if (event.shiftKey) selectRange(id);
  else if (event.ctrlKey || event.metaKey) toggleSelect(id);
  else selectOnly(id);
}
function syncSelection(): void {
  updateOverlay();
  updateLayerSelection();
  syncInspector();
}
function selectedShapes(): Shape[] { return shapes.filter((s) => selected.has(s.id)); }
function primaryShape(): Shape | null {
  const list = selectedShapes();
  return list.length ? list[0]! : null;
}

function fieldValue<K extends StyleField>(field: K): Style[K] | typeof MIXED {
  const list = selectedShapes();
  if (!list.length) return toolDefaults[tool][field];
  const first = list[0]!.style[field];
  return list.every((s) => JSON.stringify(s.style[field]) === JSON.stringify(first)) ? first : MIXED;
}
function displayValue<K extends StyleField>(field: K): string {
  const v = fieldValue(field);
  return v === MIXED ? "Mixed" : String(v ?? "");
}
function styleOf(shape: Shape): Style {
  return preview && selected.has(shape.id) ? { ...shape.style, ...preview } : shape.style;
}

/* ---------- transaction: preview / commit / cancel ---------- */

function beginTx(field: StyleField): void {
  if (tx && !tx.done) commitTx();
  const targets = selectedShapes();
  tx = {
    field,
    before: new Map(targets.map((s) => [s.id, s.style[field]])),
    beforeTool: toolDefaults[tool][field],
    value: fieldValue(field) === MIXED ? targets[0]?.style[field] ?? toolDefaults[tool][field] : fieldValue(field) as Style[StyleField],
    done: false,
    box: selectionPaintBox(),
    veil: veilKey(),
  };
  preview = null;
  // A radius scrub previews at display resolution; the commit rebuilds the exact blur.
  if (field === "width") {
    const blur = selectedBlur();
    if (blur) startBlurPreview(blur);
  }
}
/** Union of the painted bounds of the selected marks; the live preview is ignored. */
function selectionPaintBox(): Box | null {
  let box: Box | null = null;
  for (const shape of selectedShapes()) box = union(box, paintBounds(shape, shape.style));
  return box;
}
/**
 * Everything the shared veil depends on: which boxes dim, in which direction, and how strongly.
 * Frames, widths and fills are painted per mark, so they repaint only their own box.
 */
function veilKey(): string {
  let key = "";
  for (const shape of shapes) {
    if (!shape.visible) continue;
    const style = styleOf(shape);
    if (!isDimmed(shape, style)) continue;
    key += `${shape.id}:${style.dimTarget}:${style.dim}:${style.dimColor}|`;
  }
  return key;
}
/**
 * A style change only touches its marks, so repaint their before/after bounds. Only a change to the
 * shared veil (a mark becoming or leaving an overlay, or a different strongest opacity) needs the
 * whole capture repainted.
 */
function repaintAfterStyle(before: Box | null, hasTargets: boolean, veilChanged: boolean): void {
  if (veilChanged) { render(); return; }
  if (!hasTargets) return;
  const after = selectionPaintBox();
  const box = before && after ? union(before, after) : before ?? after;
  if (!box) return;
  // Paint at commit time, not on the next frame: a pixel read, Save or export right after a click
  // must never see the previous frame.
  flushRender();
  paintRegion(ctx, inflate(box, 8), previewScale);
}
/** Paints the pending frame immediately; pixel readers must never see a stale canvas. */
function flushRender(): void {
  if (!renderFrame) return;
  cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  const region = fullDirty ? null : dirty;
  dirty = null;
  fullDirty = false;
  paintRegion(ctx, region, previewScale);
}
function previewValue(field: StyleField, value: Style[StyleField]): void {
  if (!tx || tx.done || tx.field !== field) beginTx(field);
  tx!.value = value;
  preview = { [field]: value };
  // A dim scrub uses the display-resolution preview instead of repainting 8K every frame.
  if (field === "dim" || field === "dimTarget" || field === "dimColor") {
    const target = dimPreviewShape();
    if (target) {
      const next = { ...target.style, ...(preview ?? {}) };
      if (isDimmed(target, next) || field === "dimColor") {
        if (!dimPreview || dimPreview.shape !== target) startDimPreview(target);
        else if (field === "dimTarget" || field === "dimColor") rebuildDimMask(dimPreview);
        renderDimPreview();
        updateControlReadouts();
        updateOverlay();
        return;
      }
    }
    stopDimPreview();
  }
  // Dimming everything outside a mark covers the whole frame, so that preview cannot be partial.
  const veilAffected = (field === "dim" || field === "dimTarget")
    && selectedShapes().some((shape) => {
      const next = { ...shape.style, ...(preview ?? {}) };
      return isDimmed(shape, next) && next.dimTarget === "outside";
    });
  if (blurPreview) {
    renderBlurPreview();
  } else if (veilAffected) {
    previewTrail = null;
    scheduleRender(null);
  } else {
    repaintPreview();
  }
  updateControlReadouts();
  // Moving the frame over the 8K canvas re-composites that whole layer in software, which
  // costs far more than the preview frame itself; the commit places it exactly.
  if (!blurPreview) updateOverlay();
}
function commitTx(): void {
  if (!tx || tx.done) return;
  stopDimPreview();
  // The committed frame must carry the exact full-resolution blur.
  stopBlurPreview();
  const { field, value, box: before, veil: veilBefore } = tx;
  const targets = selectedShapes();
  const changed = targets.some((shape) => JSON.stringify(shape.style[field]) !== JSON.stringify(value));
  const defaultChanged = JSON.stringify(toolDefaults[tool][field]) !== JSON.stringify(value);
  if ((targets.length && changed) || defaultChanged) pushHistory();
  if (targets.length && changed) {
    for (const shape of targets) (shape.style[field] as Style[StyleField]) = value;
    setStatus(`${FIELD_LABEL[field] ?? "Style"} applied to ${targets.length} mark${targets.length === 1 ? "" : "s"}`);
  }
  toolDefaults[tool][field] = value as never;
  if (targets.length && changed) sceneEpoch += 1;
  tx.done = true;
  preview = null;
  // The pending frame already carries every preview box from this transaction.
  previewTrail = null;
  tx = null;
  renderLayers();
  syncInspector();
  repaintAfterStyle(before, targets.length > 0 && changed, veilBefore !== veilKey());
  // A preview schedules an unclipped frame; if it already ran, the partial repaint above can differ
  // by a pixel along a soft shadow's clip edge. Repaint the whole frame, so the committed picture is
  // identical to any full repaint that follows.
  render();
}
function cancelTx(): void {
  if (!tx || tx.done) return;
  stopDimPreview();
  for (const shape of selectedShapes()) {
    (shape.style[tx.field] as Style[StyleField]) = tx.before.get(shape.id) ?? toolDefaults[tool][tx.field];
  }
  (toolDefaults[tool][tx.field] as Style[StyleField]) = tx.beforeTool;
  tx.done = true;
  preview = null;
  tx = null;
  syncInspector();
  render();
  setStatus("Change cancelled");
}

function applyStyleField<K extends StyleField>(field: K, value: Style[K]): void {
  beginTx(field);
  previewValue(field, value as Style[StyleField]);
  commitTx();
}

/** One-click shadow looks follow the capture's density, like the remembered defaults. */
function scaledShadow(value: ShadowStyle): ShadowStyle {
  return {
    ...value,
    shadowX: clamp(Math.round(value.shadowX * contentScale), -80, 80),
    shadowY: clamp(Math.round(value.shadowY * contentScale), -80, 80),
    shadowBlur: clamp(Math.round(value.shadowBlur * contentScale), 0, 60),
  };
}
function shadowMatches(value: ShadowStyle): boolean {
  const target = scaledShadow(value);
  return (Object.keys(target) as Array<keyof ShadowStyle>).every((key) => fieldValue(key) === target[key]);
}
/** Applies several style fields as one undo step; used by the preset buttons. */
function applyStylePatch(patch: Partial<Style>, message: string): void {
  if (tx && !tx.done) commitTx();
  const fields = Object.keys(patch) as StyleField[];
  const targets = selectedShapes();
  const changed = targets.some((shape) =>
    fields.some((field) => JSON.stringify(shape.style[field]) !== JSON.stringify(patch[field])));
  const defaultChanged = fields.some((field) =>
    JSON.stringify(toolDefaults[tool][field]) !== JSON.stringify(patch[field]));
  if (!changed && !defaultChanged) return;
  const before = selectionPaintBox();
  const veilBefore = veilKey();
  pushHistory();
  for (const shape of targets) Object.assign(shape.style, patch);
  Object.assign(toolDefaults[tool], patch);
  preview = null;
  renderLayers();
  syncInspector();
  repaintAfterStyle(before, changed, veilBefore !== veilKey());
  setStatus(message);
}

/** Opens the shared picker for one colour field; a second click on the same well closes it. */
function openColorPicker(field: ColorField, anchor: HTMLElement): void {
  if (colorPicker.isOpen) {
    const same = colorPicker.anchorElement === anchor;
    colorPicker.close(true);
    if (same) return;
  }
  const current = fieldValue(field);
  const value: string | null = typeof current === "string" && current.startsWith("#")
    ? current
    : field === "fill" ? null : INK;
  colorField = field;
  beginTx(field);
  colorPicker.open(anchor, value, { label: FIELD_LABEL[field] ?? "Colour", allowNone: field === "fill" });
}

/* ---------- marks ---------- */

/** True when an eraser stroke covers a mark below it, so it actually changes the image. */
function erasedAnyMark(path: PathShape): boolean {
  const box = boundsOf(path, path.style);
  for (let i = 0; i < shapes.indexOf(path); i += 1) {
    const shape = shapes[i]!;
    if (!shape.visible || shape.tool === "eraser") continue;
    if (isDimmed(shape, shape.style) || intersects(boundsOf(shape, shape.style), box)) return true;
  }
  return false;
}
/** Per-tool numbering for layer rows and the inspector: "Pen 1", "Text 2". */
function nextName(tool: Tool): string {
  return `${TOOL_LABEL[tool]} ${shapes.filter((s) => s.tool === tool).length + 1}`;
}
function makeShape(at: Point): Shape {
  const style = { ...toolDefaults[tool] };
  const base = { id: nextId++, style, visible: true, locked: false, name: nextName(tool) };
  if (tool === "pen" || tool === "highlight" || tool === "eraser") return { ...base, kind: "path", tool, points: [at] };
  if (tool === "line" || tool === "arrow") return { ...base, kind: "line", tool, start: at, end: at };
  if (tool === "rect" || tool === "ellipse" || tool === "blur" || tool === "pixelate") return { ...base, kind: "box", tool, start: at, end: at };
  return { ...base, kind: "text", tool: "text", at, text: "" };
}

function setDash(context: CanvasRenderingContext2D, dash: Dash, width: number): void {
  context.setLineDash(dash === "dashed" ? [width * 3, width * 2] : dash === "dotted" ? [width, width * 2] : []);
}

/** One outline of the mark's box; rectangles and ellipses share the overlay geometry. */
function traceShape(context: CanvasRenderingContext2D, tool: "rect" | "ellipse", b: Box): void {
  if (tool === "ellipse") {
    context.ellipse(b.x + b.w / 2, b.y + b.h / 2, Math.max(0.5, b.w / 2), Math.max(0.5, b.h / 2), 0, 0, Math.PI * 2);
  } else {
    context.rect(b.x, b.y, b.w, b.h);
  }
}
function isOverlay(shape: Shape, style: Style): boolean {
  return style.look === "overlay" && (shape.tool === "rect" || shape.tool === "ellipse");
}
/** Only boxes can dim: the veil follows the shape that defines it. */
function isDimmed(shape: Shape, style: Style): boolean {
  return (shape.tool === "rect" || shape.tool === "ellipse") && style.dim > 0;
}
/** The overlay paints outside its box (hard shadow, brackets), so repaints must cover that ring. */
function paintPad(style: Style): number {
  if (style.look !== "overlay") return 0;
  return Math.ceil(Math.max(OVERLAY_SHADOW, OVERLAY_GAP + OVERLAY_ARM) * contentScale);
}
function paintBounds(shape: Shape, style: Style = styleOf(shape)): Box {
  if (shape.kind === "text") {
    // Repaint the glyph ink, not just the advance-width box: swashes and display ascenders can
    // overhang it, and clearing only the logical box leaves bands of the previous frame when the
    // text is dragged. The shadow needs its offset and a little blur room around the ink.
    const shadowPad = style.shadowOn
      ? Math.max(Math.abs(style.shadowX), Math.abs(style.shadowY)) + style.shadowBlur * 2 + 2
      : 2;
    return inflate(textInkBox(shape, style), shadowPad + paintPad(style));
  }
  return inflate(boundsOf(shape, style), paintPad(style));
}

/**
 * The Area/Element picker as a mark: an offset ink shadow, a tinted interior, an accent frame and
 * four corner brackets. The veil is painted once per frame by paintRegion, shared by every mark.
 */
function paintOverlayFrame(context: CanvasRenderingContext2D, tool: "rect" | "ellipse", b: Box, s: Style): void {
  const shadow = Math.max(1, Math.round(OVERLAY_SHADOW * contentScale));
  const gap = Math.max(1, Math.round(OVERLAY_GAP * contentScale));
  const tick = Math.max(1, Math.round(OVERLAY_TICK * contentScale));
  const arm = Math.max(6, Math.round(OVERLAY_ARM * contentScale));
  context.save();
  context.setLineDash([]);
  context.lineJoin = "miter";
  context.lineCap = "butt";
  // The visible part of a box-shadow is the offset silhouette minus the box itself.
  context.beginPath();
  traceShape(context, tool, { x: b.x + shadow, y: b.y + shadow, w: b.w, h: b.h });
  traceShape(context, tool, b);
  context.fillStyle = INK;
  context.fill("evenodd");
  context.beginPath();
  traceShape(context, tool, b);
  context.fillStyle = OVERLAY_TINT;
  context.fill();
  context.strokeStyle = s.stroke;
  context.lineWidth = Math.max(1, s.width);
  context.stroke();
  if (b.w > arm && b.h > arm) {
    context.lineWidth = tick;
    const corners: Array<[number, number, number, number]> = [
      [b.x, b.y, -1, -1], [b.x + b.w, b.y, 1, -1], [b.x, b.y + b.h, -1, 1], [b.x + b.w, b.y + b.h, 1, 1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      context.beginPath();
      context.moveTo(cx + dx * gap, cy + dy * (gap + arm));
      context.lineTo(cx + dx * gap, cy + dy * gap);
      context.lineTo(cx + dx * (gap + arm), cy + dy * gap);
      context.stroke();
    }
  }
  context.restore();
}

function drawShape(context: CanvasRenderingContext2D, shape: Shape): void {
  const s = styleOf(shape);
  context.save();
  context.strokeStyle = s.stroke;
  context.fillStyle = s.fill ?? "transparent";
  context.lineWidth = shape.kind === "text" ? 1 : s.width;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.globalAlpha = s.opacity;
  setDash(context, s.dash, s.width);

  if (shape.kind === "path") {
    if (shape.tool === "highlight") context.lineCap = "square";
    if (shape.tool === "eraser") {
      // The capture itself is the pattern, so the stroke removes every mark below it instead of
      // copying them back. Previously it sampled the live scene, and a pen stroke under the
      // eraser stayed visible.
      // The pattern comes from the same base as the repaint; the transform below maps its pixels.
      const patternFrom = paintScale === previewScale && basePreview ? basePreview : baseCanvas;
      const pattern = patternFrom ? context.createPattern(patternFrom, "no-repeat") : null;
      if (pattern && paintScale !== 1) pattern.setTransform(new DOMMatrix([paintScale, 0, 0, paintScale, 0, 0]));
      context.strokeStyle = pattern ?? s.stroke;
      context.lineWidth = Math.max(s.width, 2);
      context.setLineDash([]);
    }
    context.beginPath();
    tracePath(context, shape.points, shape.cuts);
    context.stroke();
  } else if (shape.kind === "line") {
    paintLine(context, shape, s);
  } else if (shape.kind === "box") {
    const b = boxOf(shape.start, shape.end);
    // Blur and pixelate read the scene below them and are painted by paintMark, in layer order.
    if (shape.tool === "blur" || shape.tool === "pixelate") { /* painted by paintMark */ }
    else if (isOverlay(shape, s)) paintOverlayFrame(context, shape.tool, b, s);
    else if (shape.tool === "rect") {
      if (s.fill) { context.fillStyle = s.fill; context.fillRect(b.x, b.y, b.w, b.h); }
      context.strokeRect(b.x, b.y, b.w, b.h);
    } else {
      context.beginPath();
      context.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
      if (s.fill) { context.fillStyle = s.fill; context.fill(); }
      context.stroke();
    }
  } else if (shape.kind === "text" && shape.text) {
    const layout = textLayout(shape, s);
    context.font = `${s.fontWeight} ${s.fontSize}px ${fontStack(s.fontFamily)}`;
    context.fillStyle = s.stroke;
    context.globalAlpha = s.opacity;
    context.textBaseline = "top";
    if (s.shadowOn) {
      context.shadowColor = withAlpha(s.shadowColor, s.shadowOpacity);
      context.shadowBlur = Math.max(0, s.shadowBlur);
      context.shadowOffsetX = s.shadowX;
      context.shadowOffsetY = s.shadowY;
    }
    layout.lines.forEach((line, i) => {
      context.fillText(line, shape.at.x + lineStart(s, layout.widths[i]!), shape.at.y + i * layout.lineHeight);
    });
  }
  context.restore();
}

function paintLine(context: CanvasRenderingContext2D, shape: LineShape, s: Style): void {
  const dx = shape.end.x - shape.start.x;
  const dy = shape.end.y - shape.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len, uy = dy / len;
  const showHeads = shape.tool === "arrow" || shape.tool === "line";
  const startLen = showHeads && s.headStart !== "none" ? Math.min(s.headSize, len * 0.45) : 0;
  const endLen = showHeads && s.headEnd !== "none" ? Math.min(s.headSize, len * 0.45) : 0;
  const a = { x: shape.start.x + ux * startLen, y: shape.start.y + uy * startLen };
  const b = { x: shape.end.x - ux * endLen, y: shape.end.y - uy * endLen };
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  context.stroke();
  if (showHeads) {
    drawHead(context, { x: ux, y: uy }, shape.start, shape.end, s.headStart, true, s, len);
    drawHead(context, { x: ux, y: uy }, shape.start, shape.end, s.headEnd, false, s, len);
  }
}

/** Draws one head at an end. `dir` points from start to end, so the start head is mirrored. */
function drawHead(
  context: CanvasRenderingContext2D,
  direction: Point,
  start: Point,
  end: Point,
  head: ArrowHead,
  atStart: boolean,
  s: Style,
  len: number,
): void {
  if (head === "none") return;
  const L = Math.min(s.headSize, len * 0.45);
  if (L < 2) return;
  const dir = atStart ? { x: -direction.x, y: -direction.y } : { x: direction.x, y: direction.y };
  const tip = atStart ? start : end;
  const base = { x: tip.x - dir.x * L, y: tip.y - dir.y * L };
  const px = -dir.y, py = dir.x;
  const W = Math.max(2, L * 0.42);
  context.save();
  context.setLineDash([]);
  context.fillStyle = s.stroke;
  context.strokeStyle = s.stroke;
  context.lineWidth = Math.max(1, s.width * 0.8);
  context.globalAlpha = s.opacity;
  context.beginPath();
  switch (head) {
    case "triangle":
      context.moveTo(tip.x, tip.y);
      context.lineTo(base.x + px * W, base.y + py * W);
      context.lineTo(base.x - px * W, base.y - py * W);
      context.closePath();
      context.fill();
      break;
    case "arrow":
      context.moveTo(tip.x, tip.y);
      context.lineTo(base.x + px * W, base.y + py * W);
      context.moveTo(tip.x, tip.y);
      context.lineTo(base.x - px * W, base.y - py * W);
      context.stroke();
      break;
    case "bar":
      context.moveTo(base.x + px * W, base.y + py * W);
      context.lineTo(base.x - px * W, base.y - py * W);
      context.stroke();
      break;
    case "diamond": {
      const front = { x: base.x + dir.x * L * 0.45, y: base.y + dir.y * L * 0.45 };
      const back = { x: base.x - dir.x * L * 0.45, y: base.y - dir.y * L * 0.45 };
      context.moveTo(front.x, front.y);
      context.lineTo(base.x + px * W, base.y + py * W);
      context.lineTo(back.x, back.y);
      context.lineTo(base.x - px * W, base.y - py * W);
      context.closePath();
      context.fill();
      break;
    }
    case "circle":
      context.arc(base.x, base.y, W, 0, Math.PI * 2);
      context.fill();
      break;
  }
  context.restore();
}

/**
 * Traces a freehand stroke as subpaths of quadratic curves through the midpoint of each pair of
 * samples. A raw polyline shows a corner at every sample, which is what made a fast pen or
 * highlight stroke look built from short straight pieces; a curve through the midpoints bends.
 * `cuts` are the indices where a merged stroke starts again, so two strokes in one layer never
 * get joined by a line from the end of one to the start of the next.
 */
function tracePath(context: CanvasRenderingContext2D, points: readonly Point[], cuts: readonly number[] = []): void {
  const total = points.length;
  let start = 0;
  let cut = 0;
  while (start < total) {
    const next = cut < cuts.length ? Math.min(total, cuts[cut]!) : total;
    cut += 1;
    if (next <= start) continue;
    const first = points[start]!;
    context.moveTo(first.x, first.y);
    if (next - start === 1) {
      // A single click still draws a dot: a zero-length stroke paints nothing without a nudge.
      context.lineTo(first.x + 0.01, first.y + 0.01);
    } else {
      for (let i = start + 1; i < next - 1; i += 1) {
        const point = points[i]!;
        const after = points[i + 1]!;
        context.quadraticCurveTo(point.x, point.y, (point.x + after.x) / 2, (point.y + after.y) / 2);
      }
      const last = points[next - 1]!;
      context.lineTo(last.x, last.y);
    }
    start = next;
  }
}

/**
 * Cached blur pixels. A blur mark is repainted with every frame it touches, and a 200 px blur over a
 * large area costs hundreds of milliseconds, so the filtered result is kept until its box or radius
 * changes. Only the base pixels and the radius matter; opacity is applied when the cache is drawn.
 *
 * Large areas are filtered at a reduced resolution: a blur carries no fine detail, so rendering it
 * at 1/2–1/4 scale and scaling back is visually equivalent while costing up to 16× less. That keeps
 * the *first* blur of a big mark inside one or two frames even with canvas acceleration disabled,
 * and it also shrinks the cache, which is bounded in bytes below.
 */
interface BlurCache {
  radius: number;
  /** Paint scale the pixels were filtered at; a full-size export cannot reuse a preview's blur. */
  scale: number;
  /** Scene revision the pixels were filtered from; a change below the mark invalidates them. */
  epoch: number;
  /** Source and destination rectangle in canvas pixels. */
  sx: number; sy: number; sw: number; sh: number;
  /** Filtered pixels at the reduced resolution the blur was rendered at. */
  small: HTMLCanvasElement;
  /** Full-resolution copy, so later repaints are plain 1:1 blits; absent when too large to keep. */
  full?: HTMLCanvasElement;
  bytes: number;
}
const blurCache = new Map<number, BlurCache>();
const BLUR_CACHE_ENTRIES = 2;
/** A capture above this many pixels opens at half preview, so editing starts quickly. */
const AUTO_PREVIEW_PIXELS = 32_000_000;
/** Total RGBA budget for cached blur layers; the least recently drawn entry is dropped first. */
const BLUR_CACHE_BYTES = 80 * 1024 * 1024;
/** A single full-resolution copy larger than this is skipped; the reduced copy still serves. */
const BLUR_FULL_MAX_BYTES = 40 * 1024 * 1024;
/** Size one cached blur layer aims for; this is what keeps a first blur fast without acceleration. */
const BLUR_TARGET_PIXELS = 1_200_000;
const BLUR_MAX_SCALE = 4;
/** Pixels the live blur filter may touch during a gesture; commit always uses the exact path. */
const PREVIEW_FILTER_PIXELS = 240_000;
let blurCacheBytes = 0;
/**
 * A display-resolution preview of the whole frame while a blur mark is dragged, resized or its
 * radius is scrubbed. The scene below, the mark and the marks above are composited into an overlay
 * canvas, so the 8K capture is not repainted for every frame; releasing commits one exact repaint.
 */
interface BlurPreview {
  shape: Shape;
  el: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  below: HTMLCanvasElement;
  above: HTMLCanvasElement;
  scale: number;
}
let blurPreview: BlurPreview | null = null;
/** True only while the preview canvas paints, so the main canvas keeps the exact blur. */
let paintingBlurPreview = false;
/** Scratch canvas for one preview frame; reusing it keeps the frame free of allocations. */
let blurScratch: HTMLCanvasElement | null = null;

/** Releases pixels immediately instead of waiting for the canvas to be collected. */
function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Drops a mark's cached blur (and releases its pixels) as soon as the mark is gone. */
function forgetBlur(id: number): void {
  const entry = blurCache.get(id);
  if (!entry) return;
  blurCache.delete(id);
  blurCacheBytes -= entry.bytes;
  releaseCanvas(entry.small);
  if (entry.full) releaseCanvas(entry.full);
}

function clearBlurCache(): void {
  for (const id of [...blurCache.keys()]) forgetBlur(id);
}

function stopBlurPreview(): void {
  if (!blurPreview) return;
  blurPreview.el.remove();
  canvas.style.visibility = "";
  releaseCanvas(blurPreview.below);
  releaseCanvas(blurPreview.above);
  blurPreview = null;
  paintingBlurPreview = false;
  if (blurScratch) { releaseCanvas(blurScratch); blurScratch = null; }
}
/** The preview scale for a blur mark, or 1 when the direct full-resolution path is fine. */
function blurPreviewScale(shape: Shape): number {
  return shape.kind === "box" && shape.tool === "blur"
    ? blurScaleFor(imageW * imageH, Math.max(2, shape.style.width), 6)
    : 1;
}
function startBlurPreview(shape: Shape): void {
  stopBlurPreview();
  if (!baseCanvas || shape.kind !== "box" || shape.tool !== "blur") return;
  const scale = blurPreviewScale(shape);
  if (scale < 2) return;
  const width = Math.max(1, Math.ceil(imageW / scale));
  const height = Math.max(1, Math.ceil(imageH / scale));
  const surface = (): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    return ctx ? { canvas, ctx } : null;
  };
  const below = surface();
  const above = surface();
  const el = document.createElement("canvas");
  el.className = "dim-preview";
  el.width = width;
  el.height = height;
  const ctx = el.getContext("2d");
  if (!below || !above || !ctx) return;
  const index = shapes.indexOf(shape);
  const base = index < 0 ? shapes.length : index;
  const sctx = below.ctx;
  sctx.drawImage(baseCanvas, 0, 0, width, height);
  sctx.setTransform(1 / scale, 0, 0, 1 / scale, 0, 0);
  for (let i = 0; i < base; i += 1) {
    const under = shapes[i]!;
    if (!under.visible) continue;
    // Effects and erasers below would sample a surface in image coordinates; the preview skips
    // them, and the exact repaint at commit restores them.
    if (under.tool === "blur" || under.tool === "pixelate" || under.tool === "eraser") continue;
    const style = styleOf(under);
    if (isDimmed(under, style)) paintVeil(sctx, under, style);
    paintMark(sctx, under, style);
  }
  const actx = above.ctx;
  actx.setTransform(1 / scale, 0, 0, 1 / scale, 0, 0);
  for (let i = base + 1; i < shapes.length; i += 1) {
    const over = shapes[i]!;
    if (!over.visible) continue;
    if (over.tool === "blur" || over.tool === "pixelate" || over.tool === "eraser") continue;
    const style = styleOf(over);
    if (isDimmed(over, style)) paintVeil(actx, over, style);
    paintMark(actx, over, style);
  }
  el.style.width = `${canvas.clientWidth}px`;
  el.style.height = `${canvas.clientHeight}px`;
  wrap.append(el);
  // With acceleration off the compositor blends the 8K layer at full size every frame; hiding it
  // during the gesture leaves only this display-resolution canvas, and the commit shows it again.
  canvas.style.visibility = "hidden";
  blurPreview = { shape, el, ctx, below: below.canvas, above: above.canvas, scale };
  renderBlurPreview();
}
/** Composites one display-resolution frame: the scene below, the mark, then the marks above. */
function renderBlurPreview(): void {
  if (!blurPreview) return;
  const { ctx, below, above } = blurPreview;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(below, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  const scale = blurPreview.scale;
  ctx.setTransform(1 / scale, 0, 0, 1 / scale, 0, 0);
  const shape = blurPreview.shape;
  const style = styleOf(shape);
  if (isDimmed(shape, style)) paintVeil(ctx, shape, style);
  paintingBlurPreview = true;
  paintMark(ctx, shape, style);
  paintingBlurPreview = false;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(above, 0, 0);
}
/** The selected blur mark for a radius scrub, so the slider can start its preview. */
function selectedBlur(): Shape | null {
  const list = selectedShapes().filter((shape) => shape.kind === "box" && shape.tool === "blur");
  return list.length === 1 ? list[0]! : null;
}

/** Draws cached blur pixels into a rectangle; the full copy is blitted 1:1 when it exists. */
function drawBlurCache(
  context: CanvasRenderingContext2D,
  entry: BlurCache,
  sx: number, sy: number, sw: number, sh: number,
): void {
  if (entry.full) {
    context.drawImage(entry.full, sx, sy);
    return;
  }
  context.drawImage(entry.small, 0, 0, entry.small.width, entry.small.height, sx, sy, sw, sh);
}

/**
 * Filter resolution for an area: 1× while it is small, then the smallest integer reduction that fits
 * the target budget. The radius is kept at 2 px or more at the reduced scale, so the result stays a
 * blur rather than a smear of single pixels.
 */
function blurScaleFor(area: number, radius: number, max = BLUR_MAX_SCALE): number {
  let scale = 1;
  while (scale < max && area / (scale * scale) > BLUR_TARGET_PIXELS && radius / (scale + 1) >= 2) {
    scale += 1;
  }
  return scale;
}

/**
 * Blur samples the canvas that is actually below the mark, not the bare capture. A dim, an earlier
 * shape or a tinted box underneath is therefore blurred together with the screenshot, which is what
 * a layer stack should do. paintRegion paints bottom to top, so that scene is already on the canvas
 * when the effect paints; no copy of the region is made.
 */
function paintBlur(
  context: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  s: Style,
  id: number,
  rect: Box,
): void {
  if (!baseCanvas || rect.w < 1 || rect.h < 1) return;
  const sx = rect.x, sy = rect.y, sw = rect.w, sh = rect.h;
  const radius = Math.max(2, s.width);
  // A gesture or radius scrub filters the pre-scaled scene below at display resolution, so an 8K
  // mark does not resample the capture every frame. The exact blur is rebuilt on commit.
  if (blurPreview && paintingBlurPreview) {
    // The preview surface is display-sized, so the ratio comes from its own width, not the canvas.
    const ratio = Math.max(1, blurPreview.el.width) / Math.max(1, imageW);
    if (!blurScratch) blurScratch = document.createElement("canvas");
    const small = blurScratch;
    // The preview blur is further reduced to a small surface: the filter cost scales with pixels,
    // and a live drag only needs the shape of the blur, not its exact grain.
    const f = Math.max(1, Math.sqrt((sw * sh) / (PREVIEW_FILTER_PIXELS * ratio * ratio)));
    const bw = Math.max(1, Math.ceil(sw / (ratio * f)));
    const bh = Math.max(1, Math.ceil(sh / (ratio * f)));
    small.width = bw;
    small.height = bh;
    const sctx = small.getContext("2d");
    if (sctx) {
      sctx.clearRect(0, 0, bw, bh);
      sctx.filter = `blur(${Math.max(1, radius / (ratio * f))}px)`;
      sctx.drawImage(blurPreview.below, sx / ratio, sy / ratio, sw / ratio, sh / ratio, 0, 0, bw, bh);
      sctx.filter = "none";
      context.globalAlpha = s.opacity;
      context.drawImage(small, 0, 0, bw, bh, sx, sy, sw, sh);
      return;
    }
  }
  const entry = blurCache.get(id);
  const exact = entry !== undefined && entry.radius === radius && entry.epoch === sceneEpoch
    && entry.scale === paintScale && entry.sx === sx && entry.sy === sy && entry.sw === sw && entry.sh === sh;
  context.globalAlpha = s.opacity;
  if (exact && entry) {
    // Refresh the entry's position in the map so the least recently drawn mark is evicted first.
    blurCache.delete(id);
    blurCache.set(id, entry);
    drawBlurCache(context, entry, sx, sy, sw, sh);
    return;
  }
  // While a mark is drawn, dragged, resized or its dim amount is scrubbed, the scene below is in
  // flux; reusing the last blurred pixels keeps the gesture at full speed and the exact result is
  // rebuilt on the frame after the gesture commits.
  const gesturing = gesture.type === "draw" || gesture.type === "move" || gesture.type === "resize";
  if ((gesturing || tx !== null) && entry && entry.radius === radius) {
    drawBlurCache(context, entry, sx, sy, sw, sh);
    return;
  }

  const scale = blurScaleFor(sw * sh, radius);
  const bw = Math.max(1, Math.round(sw / scale));
  const bh = Math.max(1, Math.round(sh / scale));
  // Fresh canvases: the previous entry may still be the one being drawn, and caching forgets it.
  const small = document.createElement("canvas");
  small.width = bw;
  small.height = bh;
  const sctx = small.getContext("2d");
  if (!sctx) {
    // No 2D context at all: filter the marked area directly, limited to its padding.
    context.filter = `blur(${radius}px)`;
    context.drawImage(source, sx / paintScale, sy / paintScale, sw / paintScale, sh / paintScale, sx, sy, sw, sh);
    context.filter = "none";
    return;
  }
  sctx.filter = `blur(${Math.max(1, radius / scale)}px)`;
  // The scene is sampled from the canvas itself, which may be smaller than the capture.
  sctx.drawImage(source, sx / paintScale, sy / paintScale, sw / paintScale, sh / paintScale, 0, 0, bw, bh);
  sctx.filter = "none";

  const fullBytes = sw * sh * 4;
  const smallBytes = bw * bh * 4;
  let full: HTMLCanvasElement | undefined;
  if (fullBytes <= BLUR_FULL_MAX_BYTES && fullBytes + smallBytes <= BLUR_CACHE_BYTES / 2) {
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const fctx = canvas.getContext("2d");
    if (fctx) {
      fctx.drawImage(small, 0, 0, bw, bh, 0, 0, sw, sh);
      full = canvas;
    }
  }
  const bytes = smallBytes + (full ? fullBytes : 0);
  // Paint what was just built, then keep it if it fits the budget.
  if (full) context.drawImage(full, sx, sy);
  else context.drawImage(small, 0, 0, bw, bh, sx, sy, sw, sh);
  if (bytes > BLUR_CACHE_BYTES) {
    releaseCanvas(small);
    if (full) releaseCanvas(full);
    return;
  }
  forgetBlur(id);
  while (blurCache.size >= BLUR_CACHE_ENTRIES || blurCacheBytes + bytes > BLUR_CACHE_BYTES) {
    const oldest = blurCache.keys().next().value;
    if (oldest === undefined) break;
    forgetBlur(oldest);
  }
  blurCache.set(id, { radius, scale: paintScale, epoch: sceneEpoch, sx, sy, sw, sh, small, full, bytes });
  blurCacheBytes += bytes;
}

/** Captures the part of the current canvas an eraser reads as its pattern source. */
function paintEffect(
  context: CanvasRenderingContext2D,
  kind: "blur" | "pixelate",
  area: Box,
  s: Style,
  id: number,
  source: HTMLCanvasElement,
): void {
  if (!baseCanvas || area.w < 1 || area.h < 1) return;
  context.save();
  context.beginPath();
  context.rect(area.x, area.y, area.w, area.h);
  context.clip();
  if (kind === "blur") {
    // Blur only the marked area plus a margin, reading the scene below rather than the capture.
    // The margin is clipped to the capture and is itself the destination, so edge pixels keep
    // their place instead of the filtered pixels stretching near the capture edge.
    const pad = Math.ceil(Math.max(2, s.width) * 3);
    const sample = clipToCapture(inflate(area, pad));
    if (sample) paintBlur(context, source, s, id, sample);
  } else {
    const block = Math.max(2, Math.round(s.width));
    const bw = Math.max(1, Math.ceil(area.w / block));
    const bh = Math.max(1, Math.ceil(area.h / block));
    if (!pixel) pixel = document.createElement("canvas");
    pixel.width = bw; pixel.height = bh;
    const pctx = pixel.getContext("2d");
    if (pctx) {
      pctx.clearRect(0, 0, bw, bh);
      pctx.imageSmoothingEnabled = true;
      pctx.drawImage(source, area.x / paintScale, area.y / paintScale, area.w / paintScale, area.h / paintScale, 0, 0, bw, bh);
      context.imageSmoothingEnabled = false;
      context.globalAlpha = s.opacity;
      context.drawImage(pixel, 0, 0, bw, bh, area.x, area.y, area.w, area.h);
    }
  }
  context.restore();
}

/* ---------- rendering ---------- */

/** The veil at a DIM amount and colour; the alpha is the whole effect. */
function veilFill(alpha: number, color: string): string {
  return withAlpha(color, clamp(alpha, 0, 1));
}
/**
 * A veil paints at its own place in the layer stack. Outside covers the frame except the box's
 * interior; inside covers only the box. Marks above the dim therefore stay bright, while marks
 * below it are dimmed, exactly as their order says.
 */
function paintVeil(context: CanvasRenderingContext2D, shape: Shape, style: Style): void {
  if (shape.kind !== "box") return;
  const b = boxOf(shape.start, shape.end);
  context.save();
  context.beginPath();
  if (style.dimTarget === "outside") {
    context.rect(0, 0, imageW, imageH);
    traceShape(context, shape.tool === "ellipse" ? "ellipse" : "rect", b);
    context.fillStyle = veilFill(style.dim, style.dimColor);
    context.fill("evenodd");
  } else {
    traceShape(context, shape.tool === "ellipse" ? "ellipse" : "rect", b);
    context.fillStyle = veilFill(style.dim, style.dimColor);
    context.fill();
  }
  context.restore();
}

/** Draws one mark at its layer: effects sample what is beneath, blends use an isolated buffer. */
function paintMark(context: CanvasRenderingContext2D, shape: Shape, style: Style): void {
  // The eraser paints the capture back; see drawShape, where its pattern is made.
  if (shape.kind === "box" && (shape.tool === "blur" || shape.tool === "pixelate")) {
    // A mark can be dragged or resized past the capture edge. The visible part is both the sample
    // and the destination rectangle, so the effect stays exactly under its frame instead of being
    // squeezed and shifted along whichever edge the mark crosses.
    const area = clipToCapture(boxOf(shape.start, shape.end));
    if (!area) return;
    // Sample the canvas itself: paintRegion paints marks bottom to top, so everything below this
    // effect is already there. This removes a full-resolution copy of the marked area every frame,
    // which on a 4K/8K capture was the expensive part of dragging or resizing a redaction.
    paintEffect(context, shape.tool, area, style, shape.id, context.canvas);
    return;
  }
  const isolatedBlend = shape.tool !== "eraser" && shape.tool !== "blur" && shape.tool !== "pixelate";
  const mode = isolatedBlend ? style.blend : "source-over";
  if (mode === "source-over") { drawShape(context, shape); return; }
  // A highlight should mix with the screenshot and earlier marks, so it blends in place rather
  // than being flattened into its own transparent buffer (where multiply has no backdrop).
  if (shape.tool === "highlight") {
    context.save();
    context.globalCompositeOperation = mode;
    drawShape(context, shape);
    context.restore();
    return;
  }
  const b = bounds(shape);
  const pad = 24;
  const x = Math.max(0, Math.floor(b.x - pad));
  const y = Math.max(0, Math.floor(b.y - pad));
  const w = Math.min(imageW - x, Math.ceil(b.w + pad * 2));
  const h = Math.min(imageH - y, Math.ceil(b.h + pad * 2));
  if (w < 1 || h < 1) return;
  if (!layerBuffer) layerBuffer = document.createElement("canvas");
  layerBuffer.width = w; layerBuffer.height = h;
  const lctx = layerBuffer.getContext("2d");
  if (!lctx) return;
  lctx.clearRect(0, 0, w, h);
  lctx.save();
  lctx.translate(-x, -y);
  drawShape(lctx, shape);
  lctx.restore();
  context.save();
  context.globalCompositeOperation = mode;
  context.drawImage(layerBuffer, x, y);
  context.restore();
}

function paintRegion(context: CanvasRenderingContext2D, region: Box | null, scale = 1): void {
  if (!baseCanvas) return;
  // The scene is always drawn in capture coordinates; a reduced preview canvas is scaled instead.
  context.setTransform(1 / scale, 0, 0, 1 / scale, 0, 0);
  paintScale = scale;
  const clip = region ? {
    x: Math.max(0, Math.floor(region.x)),
    y: Math.max(0, Math.floor(region.y)),
    w: 0, h: 0,
  } : null;
  if (clip) {
    clip.w = Math.min(imageW - clip.x, Math.ceil(region!.w));
    clip.h = Math.min(imageH - clip.y, Math.ceil(region!.h));
    if (clip.w < 1 || clip.h < 1) return;
  } else if (blurCache.size) {
    // Drop cached blur pixels for marks that no longer exist (deleted, cleared or undone).
    const live = new Set(shapes.map((shape) => shape.id));
    for (const id of [...blurCache.keys()]) if (!live.has(id)) forgetBlur(id);
  }
  context.save();
  // The capture is drawn with no filter, shadow or alpha of its own. A mark that leaked one of
  // those into the context would otherwise tint the base's edge on the next repaint, which is what
  // put a faint pink column beside a text shadow after a scrub.
  context.filter = "none";
  context.shadowColor = "transparent";
  context.shadowBlur = 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;
  context.globalAlpha = 1;
  const scaled = scale === previewScale && basePreview ? basePreview : null;
  const source = scaled ?? baseCanvas;
  if (clip) {
    context.beginPath();
    context.rect(clip.x, clip.y, clip.w, clip.h);
    context.clip();
    context.clearRect(clip.x, clip.y, clip.w, clip.h);
    const sx = scaled ? clip.x / scale : clip.x;
    const sy = scaled ? clip.y / scale : clip.y;
    const sw = scaled ? clip.w / scale : clip.w;
    const sh = scaled ? clip.h / scale : clip.h;
    context.drawImage(source, sx, sy, sw, sh, clip.x, clip.y, clip.w, clip.h);
  } else {
    // A full repaint replaces every pixel in one blit; clearing first would double the read/write.
    context.globalCompositeOperation = "copy";
    context.drawImage(source, 0, 0, scaled ? scaled.width : imageW, scaled ? scaled.height : imageH, 0, 0, imageW, imageH);
    context.globalCompositeOperation = "source-over";
  }
  // Bottom to top. Each veil paints at its own depth, so a text layer above a dimmed shape is not
  // dimmed, and a blur added above a dim sees the dimmed pixels underneath it.
  for (const shape of shapes) {
    if (!shape.visible) continue;
    const style = styleOf(shape);
    const dimmed = isDimmed(shape, style);
    const inClip = !clip || intersects(paintBounds(shape, style), clip);
    if (dimmed) {
      const outside = style.dimTarget === "outside";
      if (!outside && !inClip) continue;
      paintVeil(context, shape, style);
      if (!inClip) continue;
    } else if (!inClip) continue;
    paintMark(context, shape, style);
  }
  context.restore();
  updateOverlay();
}
/*
 * DIM scrub preview. Repainting an 8K capture (base blit + veil) costs ~40 ms with canvas
 * acceleration off, which makes the amount slider trail the pointer. While the slider is down, a
 * display-resolution copy of the layers below the dim, a mask and the layers above are composited
 * into a small overlay canvas: three blits per frame, so the scrub stays at screen speed. The
 * full-resolution canvas is repainted once on commit.
 */
interface DimPreview {
  shape: Shape;
  el: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  below: HTMLCanvasElement;
  above: HTMLCanvasElement;
  mask: HTMLCanvasElement;
  maskCtx: CanvasRenderingContext2D;
  scaleX: number;
  scaleY: number;
}
let dimPreview: DimPreview | null = null;

function previewSurface(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  return ctx ? { canvas, ctx } : null;
}

/** Repaints the veil mask for the preview's current direction and colour. */
function rebuildDimMask(preview: DimPreview): void {
  const style = styleOf(preview.shape);
  const mctx = preview.maskCtx;
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.clearRect(0, 0, preview.mask.width, preview.mask.height);
  mctx.setTransform(preview.scaleX, 0, 0, preview.scaleY, 0, 0);
  if (preview.shape.kind !== "box") return;
  const b = boxOf(preview.shape.start, preview.shape.end);
  mctx.beginPath();
  if (style.dimTarget === "outside") {
    mctx.rect(0, 0, imageW, imageH);
    traceShape(mctx, preview.shape.tool === "ellipse" ? "ellipse" : "rect", b);
    mctx.fillStyle = style.dimColor;
    mctx.fill("evenodd");
  } else {
    traceShape(mctx, preview.shape.tool === "ellipse" ? "ellipse" : "rect", b);
    mctx.fillStyle = style.dimColor;
    mctx.fill();
  }
}

function startDimPreview(shape: Shape): void {
  stopDimPreview();
  if (!baseCanvas || !canvas.clientWidth || !canvas.clientHeight) return;
  const width = Math.max(1, Math.min(4096, Math.round(canvas.clientWidth)));
  const height = Math.max(1, Math.min(4096, Math.round(canvas.clientHeight)));
  const below = previewSurface(width, height);
  const above = previewSurface(width, height);
  const mask = previewSurface(width, height);
  const el = document.createElement("canvas");
  el.className = "dim-preview";
  el.width = width;
  el.height = height;
  const ctx = el.getContext("2d");
  if (!below || !above || !mask || !ctx) return;
  const scaleX = width / Math.max(1, imageW);
  const scaleY = height / Math.max(1, imageH);
  const index = shapes.indexOf(shape);
  const bctx = below.ctx;
  bctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  bctx.drawImage(baseCanvas, 0, 0);
  for (let i = 0; i < index; i += 1) {
    const under = shapes[i]!;
    if (!under.visible) continue;
    const style = styleOf(under);
    if (isDimmed(under, style)) paintVeil(bctx, under, style);
    drawShape(bctx, under);
  }
  const actx = above.ctx;
  actx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  for (let i = index; i < shapes.length; i += 1) {
    const over = shapes[i]!;
    if (over.visible) drawShape(actx, over);
  }
  const preview: DimPreview = {
    shape, el, ctx, below: below.canvas, above: above.canvas,
    mask: mask.canvas, maskCtx: mask.ctx, scaleX, scaleY,
  };
  rebuildDimMask(preview);
  el.style.width = `${canvas.clientWidth}px`;
  el.style.height = `${canvas.clientHeight}px`;
  wrap.append(el);
  dimPreview = preview;
}

function renderDimPreview(): void {
  if (!dimPreview) return;
  const { ctx, el, below, above, mask, shape } = dimPreview;
  const style = styleOf(shape);
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(below, 0, 0, el.width, el.height);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = clamp(style.dim, 0, 1);
  ctx.drawImage(mask, 0, 0, el.width, el.height);
  ctx.globalAlpha = 1;
  ctx.drawImage(above, 0, 0, el.width, el.height);
}

function stopDimPreview(): void {
  if (!dimPreview) return;
  dimPreview.el.remove();
  dimPreview = null;
}

function dimPreviewShape(): Shape | null {
  return selectedShapes().find((shape) => shape.kind === "box"
    && (shape.tool === "rect" || shape.tool === "ellipse")) ?? null;
}

function render(): void {
  stopDimPreview();
  stopBlurPreview();
  // The preview hides the capture for compositing, so a frame never leaves it hidden.
  if (canvas.style.visibility) canvas.style.visibility = "";
  if (renderFrame) { cancelAnimationFrame(renderFrame); renderFrame = 0; }
  dirty = null;
  fullDirty = false;
  previewTrail = null;
  paintRegion(ctx, null, previewScale);
}
function scheduleRender(region: Box | null): void {
  if (region) dirty = union(dirty, region);
  else fullDirty = true;
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    if (fullDirty) { fullDirty = false; dirty = null; paintRegion(ctx, null, previewScale); return; }
    if (dirty) { const next = dirty; dirty = null; paintRegion(ctx, next, previewScale); }
  });
}
/**
 * Repaints the selected marks for the current preview, including every box an earlier preview
 * painted. A preview knows only the committed style and its current value, so scrubbing a slider
 * back down — or hovering through families of different widths — would leave the widest frame.
 */
function repaintPreview(): void {
  let box: Box | null = null;
  for (const shape of selectedShapes()) {
    // The committed and the preview bounds, so shrinking a width or font leaves no stale pixels.
    box = union(box, inflate(paintBounds(shape, shape.style), 8));
    box = union(box, inflate(paintBounds(shape, styleOf(shape)), 8));
  }
  if (!box) return;
  previewTrail = union(previewTrail, box);
  scheduleRender(previewTrail);
}
/** Restores the committed style after a hover preview and erases every box that preview touched. */
function clearPreview(): void {
  preview = null;
  const box = previewTrail;
  previewTrail = null;
  if (box) scheduleRender(box);
}

function updateOverlay(): void {
  const drawing = gesture.type === "draw" ? gesture.shape : null;
  const creating = drawing !== null;
  const activeId = gesture.type === "resize" ? gesture.id : gesture.type === "move" ? gesture.ids[0] : null;
  const shape = drawing ?? shapes.find((s) => s.id === (activeId ?? (selected.size === 1 ? [...selected][0] : null)));
  const freehand = shape?.kind === "path";
  const showFrame = shape !== undefined && (!freehand || !creating)
    && (creating || selected.size === 1 || gesture.type === "resize" || gesture.type === "move");
  const showLabel = showFrame || (creating && !freehand);
  overlay.hidden = !showFrame && !showLabel;
  if (!shape || overlay.hidden) return;
  frame.hidden = !showFrame;
  frame.classList.toggle("is-creating", creating);
  frame.classList.toggle("is-hairline", freehand && !creating);
  overlay.dataset.creating = String(creating);
  sizeLabel.hidden = !showLabel;
  const b = bounds(shape);
  const px = (n: number, size: number): string => `${((n / Math.max(1, size)) * 100).toFixed(4)}%`;
  frame.style.left = px(b.x, imageW);
  frame.style.top = px(b.y, imageH);
  frame.style.width = px(Math.max(1, b.w), imageW);
  frame.style.height = px(Math.max(1, b.h), imageH);
  sizeLabel.textContent = `${Math.round(b.w)} × ${Math.round(b.h)}`;
  const scaleX = canvas.clientWidth / Math.max(1, imageW);
  const scaleY = canvas.clientHeight / Math.max(1, imageH);
  const cx = (b.x + b.w / 2) * scaleX;
  const cy = (b.y + b.h) * scaleY;
  sizeLabel.style.left = `${Math.max(30, Math.min(canvas.clientWidth - 30, cx))}px`;
  sizeLabel.style.top = `${cy + 12}px`;
}

/* ---------- zoom ---------- */

function fitScale(): number {
  if (!baseImage) return 1;
  const availableW = Math.max(120, stage.clientWidth - 48);
  const availableH = Math.max(120, stage.clientHeight - 48);
  return clamp(Math.min(availableW / imageW, availableH / imageH, 1), ZOOM_MIN, 1);
}
function applyZoom(next: number): void {
  // A preview is sized and scaled for the previous zoom, so a zoom starts from the exact frame.
  stopBlurPreview();
  viewScale = clamp(next, ZOOM_MIN, ZOOM_MAX);
  if (baseImage) {
    canvas.style.width = `${Math.max(1, Math.round(imageW * viewScale))}px`;
    canvas.style.height = `${Math.max(1, Math.round(imageH * viewScale))}px`;
  }
  zoomOut.disabled = viewScale <= ZOOM_MIN + 0.0001;
  zoomIn.disabled = viewScale >= ZOOM_MAX - 0.0001;
  zoomLevel.textContent = `${Math.round(viewScale * 100)}%`;
  updateOverlay();
  drawRulers();
}
function fitView(): void {
  zoomMode = "fit";
  applyZoom(fitScale());
}

/* ---------- rulers and snapping ---------- */

const RULER_SIZE = 18;
/** Tick spacing in image pixels: the first nice step that is at least 64 screen pixels apart. */
const RULER_STEPS: readonly number[] = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
function rulerStep(): number {
  const wanted = 64 / Math.max(viewScale, 0.0001);
  return RULER_STEPS.find((step) => step >= wanted) ?? RULER_STEPS[RULER_STEPS.length - 1]!;
}
/** Repaints both rulers for the current zoom; rulers only change when the view does. */
function drawRulers(): void {
  if (!baseImage) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
  const ink = getComputedStyle(document.documentElement).getPropertyValue("--line").trim() || INK;
  const step = rulerStep();
  const paint = (ruler: HTMLCanvasElement, w: number, h: number, horizontal: boolean): void => {
    ruler.width = Math.round(w * dpr);
    ruler.height = Math.round(h * dpr);
    const rctx = ruler.getContext("2d");
    if (!rctx) return;
    rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rctx.clearRect(0, 0, w, h);
    rctx.fillStyle = "rgba(247, 242, 230, 0.9)";
    rctx.fillRect(0, 0, w, h);
    rctx.strokeStyle = ink;
    rctx.fillStyle = ink;
    rctx.lineWidth = 1;
    rctx.font = "700 8px Inter, sans-serif";
    rctx.textBaseline = "top";
    const length = horizontal ? w : h;
    const image = horizontal ? imageW : imageH;
    for (let value = 0; value <= image; value += step) {
      const at = Math.round((value / Math.max(1, image)) * length) + 0.5;
      if (at < 0 || at > length) continue;
      rctx.beginPath();
      if (horizontal) { rctx.moveTo(at, h - 6); rctx.lineTo(at, h); }
      else { rctx.moveTo(w - 6, at); rctx.lineTo(w, at); }
      rctx.stroke();
      if (horizontal && at + 16 < length) rctx.fillText(String(value), at + 2, 1);
      else if (!horizontal && at > 14) rctx.fillText(String(value), 1, at - 10);
    }
  };
  paint(rulerH, width, RULER_SIZE, true);
  paint(rulerV, RULER_SIZE, height, false);
}
/** Guide values of everything a snap can land on: the capture edges and centre, and every mark. */
function snapTargets(ignore: ReadonlySet<number>): { xs: number[]; ys: number[] } {
  const xs = [0, imageW / 2, imageW];
  const ys = [0, imageH / 2, imageH];
  for (const shape of shapes) {
    if (!shape.visible || ignore.has(shape.id)) continue;
    const b = bounds(shape);
    xs.push(b.x, b.x + b.w / 2, b.x + b.w);
    ys.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  return { xs, ys };
}
/** The nearest guide value, or null when nothing is within the screen-distance slop. */
function snapValue(value: number, values: number[], slop: number): number | null {
  let best: number | null = null;
  let distance = slop;
  for (const candidate of values) {
    const d = Math.abs(candidate - value);
    if (d <= distance) { best = candidate; distance = d; }
  }
  return best;
}
function showGuides(x: number | null, y: number | null): void {
  snapGuides.hidden = x === null && y === null;
  guideV.hidden = x === null;
  guideH.hidden = y === null;
  if (x !== null) guideV.style.left = `${(x / Math.max(1, imageW)) * 100}%`;
  if (y !== null) guideH.style.top = `${(y / Math.max(1, imageH)) * 100}%`;
}
function hideGuides(): void { snapGuides.hidden = true; }
function ignoreOf(...ids: number[]): ReadonlySet<number> { return new Set(ids); }
/** Snaps a free point on both axes and shows the guide it landed on. */
function snapPoint(point: Point, ignore: ReadonlySet<number>): Point {
  if (!guidesOn) return point;
  const slop = SNAP_SLOP / Math.max(viewScale, 0.0001);
  const targets = snapTargets(ignore);
  const x = snapValue(point.x, targets.xs, slop);
  const y = snapValue(point.y, targets.ys, slop);
  showGuides(x, y);
  return { x: x ?? point.x, y: y ?? point.y };
}
/** Nudges a move so an edge or centre of the moving box lands on a guide. */
function snapMove(box: Box, dx: number, dy: number, ignore: ReadonlySet<number>): { dx: number; dy: number } {
  if (!guidesOn) return { dx, dy };
  const slop = SNAP_SLOP / Math.max(viewScale, 0.0001);
  const targets = snapTargets(ignore);
  const next = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const nearest = (edges: number[], values: number[]): { delta: number; guide: number } | null => {
    let best: { delta: number; guide: number } | null = null;
    for (const edge of edges) {
      const guide = snapValue(edge, values, slop);
      if (guide === null) continue;
      const delta = guide - edge;
      if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { delta, guide };
    }
    return best;
  };
  const x = nearest([next.x, next.x + next.w / 2, next.x + next.w], targets.xs);
  const y = nearest([next.y, next.y + next.h / 2, next.y + next.h], targets.ys);
  showGuides(x?.guide ?? null, y?.guide ?? null);
  return { dx: dx + (x?.delta ?? 0), dy: dy + (y?.delta ?? 0) };
}
function setManualZoom(value: number): void {
  zoomMode = "manual";
  applyZoom(value);
}
function zoomAt(factor: number, clientX?: number, clientY?: number): void {
  if (!baseImage) return;
  const before = canvas.getBoundingClientRect();
  const x = clientX ?? before.left + before.width / 2;
  const y = clientY ?? before.top + before.height / 2;
  const imageX = (x - before.left) / viewScale;
  const imageY = (y - before.top) / viewScale;
  setManualZoom(viewScale * factor);
  const after = canvas.getBoundingClientRect();
  stage.scrollLeft += after.left + imageX * viewScale - x;
  stage.scrollTop += after.top + imageY * viewScale - y;
  updateOverlay();
}

/* ---------- pointer gestures ---------- */

function onPointerDown(event: PointerEvent): void {
  if (!baseImage || event.button !== 0) return;
  if (textInput) { closeTextEntry(true, textInput.value); return; }
  if (pickingColor) { sampleColor(event); return; }
  const at = toCanvasPoint(event);
  if (tool === "select") {
    const hit = hitTest(at);
    if (hit) {
      const additive = event.ctrlKey || event.metaKey || event.shiftKey;
      if (additive) {
        if (event.shiftKey) selectRange(hit.id); else toggleSelect(hit.id);
        return;
      }
      if (!selected.has(hit.id)) selectOnly(hit.id);
      redoBefore = [...redoStack];
      gesture = { type: "move", ids: [...selected], pointer: at, original: snapshot(), moved: false, pushed: false };
      try { canvas.setPointerCapture(event.pointerId); } catch { /* best effort */ }
      // Selecting keeps the exact frame; a blur starts its display-resolution preview only once
      // the mark actually moves, so clicking a redaction never softens the whole capture.
      render();
      stopBlurPreview();
      return;
    }
    if (!(event.ctrlKey || event.metaKey || event.shiftKey)) selectOnly(null);
    stopBlurPreview();
    return;
  }
  if (tool === "text") {
    openTextEntry(at);
    return;
  }
  stopBlurPreview();
  const shape = makeShape(at);
  // Merging appends a pen, highlight or erase stroke to the last mark of the same tool and style,
  // so a series of quick strokes stays one layer. The footer toggle turns this off and gives every
  // stroke its own layer.
  const last = shapes[shapes.length - 1];
  const merge = mergeStrokes && (tool === "pen" || tool === "highlight" || tool === "eraser")
    && last !== undefined && last.tool === shape.tool && last.visible && !last.locked
    && selected.size === 0 && JSON.stringify(last.style) === JSON.stringify(shape.style);
  const drawing = merge ? last! : shape;
  if (merge) {
    // The merged layer holds several strokes; the cut keeps the new stroke's first point from being
    // joined by a line to the last point of the stroke before it.
    if (drawing.kind === "path" && drawing.points.length > 0) {
      drawing.cuts = [...(drawing.cuts ?? []), drawing.points.length];
    }
  } else {
    shapes.push(shape);
  }
  const original = snapshot();
  redoBefore = [...redoStack];
  gesture = { type: "draw", shape: drawing, original, pushed: false };
  selected.clear();
  anchor = null;
  syncInspector();
  updateLayerSelection();
  renderLayers();
  try { canvas.setPointerCapture(event.pointerId); } catch { /* best effort */ }
  if (drawing.tool === "blur") {
    // The new mark is empty, so the committed frame is still correct: preview at display
    // resolution instead of repainting the whole 8K capture for every drag frame.
    startBlurPreview(drawing);
    updateOverlay();
  } else {
    render();
  }
}

/**
 * A handle press only becomes a resize after a few pixels of movement. Small marks, text above all,
 * are mostly covered by their own handles, and the old immediate capture swallowed the tap, which
 * made a small text mark impossible to select or to open with a double click.
 */
interface PendingHandle { id: number; corner: string; pointerId: number; startX: number; startY: number; original: Snapshot }
let pendingHandle: PendingHandle | null = null;
/** Last handled tap on a handle, so a double tap on a small mark opens its text editor. */
let lastHandleTap = { id: 0, at: 0 };
const HANDLE_SLOP = 3;
/** Handles live on the overlay sibling, so their pointerdown must be handled explicitly. */
function onHandleDown(event: PointerEvent): void {
  if (gesture.type !== "none" || selected.size !== 1) return;
  const shape = shapes.find((s) => s.id === [...selected][0]);
  if (!shape || shape.locked) return;
  const corner = (event.target as HTMLElement).closest<HTMLElement>(".sel-handle")?.dataset.corner;
  if (!corner) return;
  event.preventDefault();
  pendingHandle = {
    id: shape.id, corner, pointerId: event.pointerId,
    startX: event.clientX, startY: event.clientY, original: snapshot(),
  };
  try { overlay.setPointerCapture(event.pointerId); } catch { /* best effort */ }
}
function onHandleMove(event: PointerEvent): void {
  if (gesture.type !== "resize") {
    const pending = pendingHandle;
    if (!pending || pending.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY) < HANDLE_SLOP) return;
    pendingHandle = null;
    const shape = shapes.find((s) => s.id === pending.id);
    if (!shape || shape.locked || !selected.has(pending.id)) return;
    redoBefore = [...redoStack];
    const base = shape.kind === "text"
      ? { box: textInkBox(shape, shape.style), fontSize: shape.style.fontSize }
      : null;
    gesture = { type: "resize", id: pending.id, corner: pending.corner, original: pending.original, base, moved: false, pushed: false };
    if (shape.tool === "blur") startBlurPreview(shape); else stopBlurPreview();
}
  const g = gesture;
  if (g.type !== "resize") return;
  const shape = shapes.find((s) => s.id === g.id);
  if (!shape || shape.locked) return;
  const at = toCanvasPoint(event);
  const before = paintBounds(shape);
  if (!g.moved) { pushHistory(g.original); g.moved = true; g.pushed = true; }
  resize(shape, g.corner, at, g.base);
  if (blurPreview) renderBlurPreview();
  else scheduleRender(union(inflate(before, 10), inflate(paintBounds(shape), 10)));
  updateOverlay();
}
function onHandleUp(event: PointerEvent): void {
  const pending = pendingHandle;
  if (pending) {
    pendingHandle = null;
    try { overlay.releasePointerCapture(pending.pointerId); } catch { /* best effort */ }
    // A tap: for text, a second tap within half a second opens the words instead of a no-op.
    const shape = shapes.find((s) => s.id === pending.id);
    if (shape?.kind === "text") {
      const now = performance.now();
      if (lastHandleTap.id === shape.id && now - lastHandleTap.at < 450) {
        lastHandleTap = { id: 0, at: 0 };
        selectOnly(shape.id);
        openTextEntry(shape.at, shape);
      } else {
        lastHandleTap = { id: shape.id, at: now };
      }
    }
  }
  const g = gesture;
  if (g.type !== "resize") return;
  try { overlay.releasePointerCapture(event.pointerId); } catch { /* best effort */ }
  gesture = { type: "none" };
  if (g.moved) { sceneEpoch += 1; setStatus("Mark resized"); renderLayers(); }
  // A text resize changes the font size, so the inspector has to show the new value.
  if (g.moved) syncInspector();
  render();
}

function onPointerMove(event: PointerEvent): void {
  const g = gesture;
  if (g.type === "none" || g.type === "resize") return;
  const at = toCanvasPoint(event);
  if (g.type === "draw") {
    const shape = g.shape;
    const before = paintBounds(shape);
    if (!g.pushed) { pushHistory(g.original); g.pushed = true; }
    if (shape.kind === "path") {
      // Chromium batches pointer moves; keeping the coalesced samples removes the visible corners
      // a fast pen/highlight stroke would otherwise get.
      const samples = event.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length ? samples : [event]) shape.points.push(toCanvasPoint(sample));
    } else if (shape.kind === "line") {
      shape.end = event.shiftKey ? constrainAngle(shape.start, at) : snapPoint(at, ignoreOf(shape.id));
    } else if (shape.kind === "box") {
      shape.end = event.shiftKey ? constrainSquare(shape.start, at) : snapPoint(at, ignoreOf(shape.id));
    }
    if (blurPreview) renderBlurPreview();
    else scheduleRender(union(inflate(before, 12), inflate(paintBounds(shape), 12)));
    updateOverlay();
    return;
  }
  const dx = at.x - g.pointer.x, dy = at.y - g.pointer.y;
  if (!g.moved && Math.abs(dx) + Math.abs(dy) < 0.5) return;
  if (!g.moved) {
    pushHistory(g.original);
    g.moved = true;
    g.pushed = true;
    // The drag now moves the mark, so a blur can preview at display resolution; a plain selection
    // click never did.
    const blur = selectedShapes().find((shape) => shape.tool === "blur");
    if (blur) startBlurPreview(blur);
  }
  // One lookup per mark, then two passes: the union needs the old and the new bounds, so a mark
  // that moved out of view still repaints its previous pixels.
  const moving: Shape[] = [];
  for (const id of g.ids) {
    const shape = shapes.find((s) => s.id === id);
    if (shape) moving.push(shape);
  }
  let box: Box | null = null;
  for (const shape of moving) box = union(box, inflate(paintBounds(shape), 8));
  // Snap the moved box to a guide by moving the pointer with it, so the next step stays in
  // sync with where the marks really are instead of drifting by the snap correction.
  const snapped = box ? snapMove(box, dx, dy, ignoreOf(...g.ids)) : { dx, dy };
  g.pointer = { x: g.pointer.x + snapped.dx, y: g.pointer.y + snapped.dy };
  for (const shape of moving) translate(shape, snapped.dx, snapped.dy);
  for (const shape of moving) box = union(box, inflate(paintBounds(shape), 8));
  if (blurPreview) renderBlurPreview();
  else if (box) scheduleRender(box);
  updateOverlay();
}
function onPointerUp(event: PointerEvent): void {
  const g = gesture;
  if (g.type === "none" || g.type === "resize") return;
  gesture = { type: "none" };
  hideGuides();
  try { canvas.releasePointerCapture(event.pointerId); } catch { /* best effort */ }
  if (g.type === "draw") {
    const shape = g.shape;
    const size = bounds(shape);
    const empty = (shape.kind === "box" || shape.kind === "line") && size.w < 3 && size.h < 3;
    // An eraser stroke that covered no mark would only add an empty layer, so it is dropped here
    // instead of piling a layer for every click on nothing.
    const useless = shape.kind === "path" && shape.tool === "eraser" && !erasedAnyMark(shape);
    if (empty || useless) {
      forgetBlur(shape.id);
      shapes = shapes.filter((s) => s.id !== shape.id);
      if (g.pushed) undoStack.pop();
      selectOnly(null);
      renderLayers();
      restoreRedo();
      render();
      return;
    }
    if (oneShot && ONE_SHOT.has(shape.tool)) {
      setTool("select");
      selectOnly(shape.id);
      setStatus(`${TOOL_LABEL[shape.tool]} added · Select`);
    } else {
      setStatus(`${TOOL_LABEL[shape.tool]} added`);
    }
  } else {
    if (!g.moved) { render(); return; }
    setStatus("Mark moved");
  }
  sceneEpoch += 1;
  renderLayers();
  updateHistoryButtons();
  syncInspector();
  render();
}
function onPointerCancel(): void {
  if (pendingHandle) {
    try { overlay.releasePointerCapture(pendingHandle.pointerId); } catch { /* best effort */ }
    pendingHandle = null;
  }
  const g = gesture;
  if (g.type === "none") return;
  if (g.pushed) undoStack.pop();
  applySnapshot(g.original);
  gesture = { type: "none" };
  hideGuides();
  pruneSelection();
  restoreRedo();
  renderLayers();
  syncInspector();
  render();
}

/** Shift snaps a line or arrow to the nearest 45° while keeping its length. */
function constrainAngle(start: Point, at: Point): Point {
  const dx = at.x - start.x, dy = at.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return at;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
}
/** Shift makes a rect or ellipse square, growing from the same anchor corner. */
function constrainSquare(start: Point, at: Point): Point {
  const size = Math.max(Math.abs(at.x - start.x), Math.abs(at.y - start.y));
  return {
    x: start.x + (at.x < start.x ? -size : size),
    y: start.y + (at.y < start.y ? -size : size),
  };
}

function translate(shape: Shape, dx: number, dy: number): void {
  if (shape.kind === "path") shape.points = shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  else if (shape.kind === "text") shape.at = { x: shape.at.x + dx, y: shape.at.y + dy };
  else { shape.start = { x: shape.start.x + dx, y: shape.start.y + dy }; shape.end = { x: shape.end.x + dx, y: shape.end.y + dy }; }
}
function resize(shape: Shape, corner: string, at: Point, base: { box: Box; fontSize: number } | null = null): void {
  const b = bounds(shape);
  if (shape.kind === "path") {
    const anchorX = corner.includes("w") ? b.x + b.w : b.x;
    const anchorY = corner.includes("n") ? b.y + b.h : b.y;
    const sx = Math.abs(at.x - anchorX) / Math.max(1, b.w);
    const sy = Math.abs(at.y - anchorY) / Math.max(1, b.h);
    const scale = clamp(Math.min(sx, sy), 0.05, 20);
    shape.points = shape.points.map((p) => ({ x: anchorX + (p.x - anchorX) * scale, y: anchorY + (p.y - anchorY) * scale }));
    return;
  }
  if (shape.kind === "text") {
    // Scale from the ink box captured on press. Reading the box back after each change fed the new
    // size into the next measurement, so a north or west drag grew faster than the pointer moved.
    const box = base?.box ?? textInkBox(shape, shape.style);
    const startSize = base?.fontSize ?? shape.style.fontSize;
    const anchorX = corner.includes("w") ? box.x + box.w : box.x;
    const anchorY = corner.includes("n") ? box.y + box.h : box.y;
    const dx = Math.abs(at.x - anchorX) / Math.max(1, box.w);
    const dy = Math.abs(at.y - anchorY) / Math.max(1, box.h);
    shape.style.fontSize = clamp(Math.round(startSize * clamp(Math.max(dx, dy), 0.02, 20)), 8, MAX_FONT_SIZE);
    // Keep the corner opposite the handle where it was, measured on the new glyph ink.
    const ink = textLayout(shape, shape.style).ink;
    const x = corner.includes("w") ? anchorX - ink.w : anchorX;
    const y = corner.includes("n") ? anchorY - ink.h : anchorY;
    shape.at = { x: x - ink.x, y: y - ink.y };
    return;
  }
  if (corner.includes("w")) shape.start = { ...shape.start, x: at.x };
  if (corner.includes("e")) shape.end = { ...shape.end, x: at.x };
  if (corner.includes("n")) shape.start = { ...shape.start, y: at.y };
  if (corner.includes("s")) shape.end = { ...shape.end, y: at.y };
}

/* ---------- text entry ---------- */

function openTextEntry(at: Point, existing?: TextShape): void {
  closeTextEntry(false);
  editingTextId = existing?.id ?? null;
  const style = existing?.style ?? toolDefaults.text;
  // The editor covers the widest line: its text box starts where that line starts (the 2 px
  // border plus the 4 px padding of .text-entry are compensated here), so the words do not
  // jump between typing and painting, and centre or right alignment edits in place.
  const insetX = 6, insetY = 4;
  const origin = { x: existing?.at.x ?? at.x, y: existing?.at.y ?? at.y };
  textEntryAt = origin;
  const input = document.createElement("textarea");
  input.className = "text-entry";
  input.setAttribute("aria-label", existing ? "Edit text on the image" : "Text to place on the image");
  input.placeholder = "Type text · Esc or click away = finish · Ctrl+Enter = finish";
  const scale = viewScale;
  const fit = (value: string): void => {
    const width = measureEntry(value, style);
    // The editor uses the same line-start helper as the canvas: left starts at the click,
    // centre straddles it and right ends there, and the box grows while typing.
    input.style.left = `${(origin.x + lineStart(style, width)) * scale - insetX}px`;
    input.style.width = `${Math.max(100, width * scale + insetX * 2)}px`;
  };
  input.style.top = `${origin.y * scale - insetY}px`;
  input.style.font = `${style.fontWeight} ${Math.max(10, style.fontSize * scale)}px ${fontStack(style.fontFamily)}`;
  input.style.color = style.stroke;
  input.style.textAlign = style.textAlign;
  input.style.lineHeight = "1.25";
  if (style.shadowOn) {
    input.style.textShadow = `${style.shadowX * scale}px ${style.shadowY * scale}px ${Math.max(0, style.shadowBlur * scale)}px ${withAlpha(style.shadowColor, style.shadowOpacity)}`;
  }
  fit(existing?.text ?? "");
  input.value = existing?.text ?? "";
  wrap.append(input);
  textInput = input;
  const openedAt = performance.now();
  requestAnimationFrame(() => { if (textInput === input) { input.focus(); input.select(); } });
  input.addEventListener("input", () => {
    fit(input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      // Esc keeps the words: finish exactly like clicking away. An empty entry creates nothing.
      event.preventDefault();
      event.stopPropagation();
      closeTextEntry(true, input.value);
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.stopPropagation();
      closeTextEntry(true, input.value);
    }
  });
  input.addEventListener("blur", () => {
    if (textInput !== input || performance.now() - openedAt < 120) return;
    closeTextEntry(true, input.value);
  });
}
/** Left edge of one line relative to the anchor: where the alignment puts it. */
function lineStart(style: Pick<Style, "textAlign">, width: number): number {
  return style.textAlign === "center" ? -width / 2 : style.textAlign === "right" ? -width : 0;
}
/** The block width of the words, matching what the canvas paints, for the inline editor. */
function measureEntry(value: string, style: Style): number {
  ctx.save();
  ctx.font = `${style.fontWeight} ${style.fontSize}px ${fontStack(style.fontFamily)}`;
  let width = 0;
  for (const line of value.split("\n")) width = Math.max(width, ctx.measureText(line).width);
  ctx.restore();
  return width;
}
function closeTextEntry(commit: boolean, value = ""): void {
  const input = textInput;
  if (!input) return;
  textInput = null;
  const text = value.trim();
  const at = textEntryAt ?? { x: (parseFloat(input.style.left) || 0) / viewScale, y: (parseFloat(input.style.top) || 0) / viewScale };
  textEntryAt = null;
  input.remove();
  const existing = editingTextId !== null ? shapes.find((s) => s.id === editingTextId) : null;
  editingTextId = null;
  if (commit && text) {
    if (existing && existing.kind === "text") {
      const moved = existing.at.x !== at.x || existing.at.y !== at.y;
      if (existing.text !== text || moved) {
        pushHistory();
        existing.text = text;
        existing.at = at;
      }
      if (oneShot) setTool("select");
      selectOnly(existing.id);
      setStatus(oneShot ? "Text edited · Select" : "Text edited");
    } else {
      pushHistory();
      const shape: TextShape = {
        id: nextId++, kind: "text", tool: "text", at, text,
        style: { ...toolDefaults.text }, visible: true, locked: false, name: nextName("text"),
      };
      shapes.push(shape);
      if (oneShot) setTool("select");
      selectOnly(shape.id);
      setStatus(oneShot ? "Text added · Select · Ctrl+Z removes it" : "Text added · Ctrl+Z removes it");
    }
    renderLayers();
    render();
  } else if (existing && !text) {
    pushHistory();
    forgetBlur(existing.id);
    shapes = shapes.filter((s) => s.id !== existing.id);
    selectOnly(null);
    renderLayers();
    render();
    setStatus("Empty text removed");
  }
}

function sampleColor(event: PointerEvent): void {
  flushRender();
  const at = toCanvasPoint(event);
  let data: Uint8ClampedArray;
  try {
    // The canvas may be smaller than the capture, so the pixel is read in canvas coordinates.
    data = ctx.getImageData(
      clamp(Math.floor(at.x / previewScale), 0, canvas.width - 1),
      clamp(Math.floor(at.y / previewScale), 0, canvas.height - 1),
      1, 1,
    ).data;
  } catch {
    pickingColor = false;
    eyedrop.setAttribute("aria-pressed", "false");
    setStatus("Could not read that pixel; use the hex field instead", "error");
    return;
  }
  const hex = `#${[data[0], data[1], data[2]].map((n) => (n ?? 0).toString(16).padStart(2, "0")).join("")}`;
  pickingColor = false;
  eyedrop.setAttribute("aria-pressed", "false");
  setStatus(`Picked ${hex}`);
  applyStyleField(pickField, hex);
  rememberColor(hex);
}
async function pickFromScreen(): Promise<void> {
  const Eye = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
  if (!Eye) { setStatus("Screen picker unavailable — click a pixel on the image", "error"); pickingColor = true; eyedrop.setAttribute("aria-pressed", "true"); return; }
  try {
    const { sRGBHex } = await new Eye().open();
    applyStyleField(pickField, sRGBHex);
    rememberColor(sRGBHex);
    setStatus(`Picked ${sRGBHex}`);
  } catch { setStatus("Colour pick cancelled"); }
}
async function pickColor(field: ColorField): Promise<void> {
  pickField = field;
  await pickFromScreen();
}

function clearAll(): void {
  if (!baseImage || shapes.length === 0) return;
  pushHistory();
  clearBlurCache();
  shapes = [];
  selected.clear();
  anchor = null;
  renderLayers();
  syncInspector();
  render();
  updateHistoryButtons();
  setStatus("Cleared annotations");
}

/**
 * Counts down to closing the editor. Only an untouched editor is closed: a click or a key cancels
 * the countdown for good, and the checkbox is read again at zero, so the tab never vanishes before
 * "Keep editor open" can be ticked.
 */
const closeTimer = closeCountdown({
  tick: (seconds) => {
    closeIn.textContent = `· Closing in ${seconds} s`;
  },
  stay: () => {
    closeIn.textContent = "";
  },
  keepOpen: () => keepOpen.checked,
});

/** Starts counting down to closing the editor, unless the user asked to keep it open. */
function closeWhenDone(): void {
  if (keepOpen.checked) return;
  closeTimer.start();
}

/** The file format and quality for the editor's own save. */
function exportTarget(): { format: ImageFormat; mime: string; quality: number } {
  const format: ImageFormat = exportChoices && exportFormat === "jpeg" ? "jpeg" : "png";
  return { format, mime: format === "jpeg" ? "image/jpeg" : "image/png", quality: exportQualityValue };
}

/** The primary action: Copy when "Copy only" is set, otherwise Save. */
function primaryAction(): void {
  if (copyOnlyAction) copyImage();
  else save();
}

/** Flattens the marks and copies the picture as PNG, the only image type the clipboard takes. */
function copyImage(): void {
  if (!baseImage || !pending || saveBtn.disabled) return;
  flushRender();
  saveBtn.disabled = true;
  setStatus("Copying…");
  exportSurface().toBlob((result) => {
    saveBtn.disabled = false;
    if (!result) { setStatus("Could not copy the image", "error"); return; }
    navigator.clipboard
      .write([new ClipboardItem({ "image/png": result })])
      .then(() => { setStatus("Copied to the clipboard", "done"); closeWhenDone(); })
      .catch(() => setStatus("The browser blocked copying. Save instead.", "error"));
  }, "image/png");
}

function save(): void {
  if (!baseImage || !pending || saveBtn.disabled) return;
  flushRender();
  saveBtn.disabled = true;
  const target = exportTarget();
  setStatus(target.format === "jpeg" ? "Saving JPEG…" : "Saving…");
  // Always the full capture: a reduced preview is a working aid, never the saved picture.
  exportSurface().toBlob((result) => {
    if (!result) { saveBtn.disabled = false; setStatus("Could not save the image", "error"); return; }
    // The name keeps the chosen folder and format; a stored path is re-sanitised before use.
    const base = pending!.filename.replace(/\.(png|jpe?g)$/i, "") + "-annotated";
    const filename = safeDownloadPath(`${base}.${target.format === "jpeg" ? "jpg" : "png"}`);
    void saveBlob(result, filename).then((outcome) => {
      saveBtn.disabled = false;
      if (outcome === "complete") { setStatus("Saved to Downloads", "done"); closeWhenDone(); }
      else setStatus("Download failed", "error");
    });
  }, target.mime, target.format === "jpeg" ? target.quality / 100 : undefined);
}

/** Shows the export choice only when the setting is on, and Copy for "Copy only". */
async function initExportChoice(): Promise<void> {
  let prefs: Record<string, unknown> = {};
  try { prefs = await readPrefs(); } catch { /* defaults */ }
  const clipboard = prefs["copyToClipboard"] === true;
  exportChoices = clipboard && prefs["editorFormatChoice"] === true;
  copyOnlyAction = clipboard && prefs["copyOnly"] === true;
  exportFormat = prefs["format"] === "jpeg" ? "jpeg" : "png";
  const quality = Number(prefs["quality"]);
  exportQualityValue = Number.isFinite(quality) ? Math.min(100, Math.max(30, Math.round(quality))) : 92;
  mastExport.hidden = !exportChoices;
  exportFormatSelect.value = exportFormat;
  exportQuality.value = String(exportQualityValue);
  exportQuality.hidden = exportFormat !== "jpeg";
  if (copyOnlyAction) {
    const label = saveBtn.querySelector("span");
    if (label) label.textContent = "Copy";
    saveBtn.setAttribute("aria-label", "Copy the annotated image to the clipboard");
    saveBtn.title = "Copy (Enter)";
  }
}

async function readPrefs(): Promise<Record<string, unknown>> {
  const stored = await chrome.storage.local.get("prefs");
  const prefs = stored["prefs"] as Record<string, unknown> | undefined;
  return prefs && typeof prefs === "object" ? prefs : {};
}
/* ---------- preview resolution ---------- */

/** The editor's own key: its preview choice never touches the popup's prefs. */
const PREVIEW_KEY = "editorPreview";
/** The menu wording, in the order `PREVIEW_CHOICES` lists them. */
const PREVIEW_LABEL: Record<PreviewChoice, string> = {
  full: "Full", half: "1/2", third: "1/3", quarter: "1/4", custom: "Custom…",
};

/** Sizes the on-screen canvas for the current preview scale, then lets the view follow it. */
function applySurface(): void {
  if (!baseImage || !imageW || !imageH) return;
  canvas.width = Math.max(1, Math.ceil(imageW / previewScale));
  canvas.height = Math.max(1, Math.ceil(imageH / previewScale));
  // One scaled copy of the capture, made when the surface changes, never per frame.
  if (!basePreview) basePreview = document.createElement("canvas");
  if (basePreview.width !== canvas.width || basePreview.height !== canvas.height) {
    basePreview.width = canvas.width;
    basePreview.height = canvas.height;
  }
  const bctx = basePreview.getContext("2d");
  if (bctx) {
    bctx.clearRect(0, 0, basePreview.width, basePreview.height);
    bctx.drawImage(baseImage, 0, 0, imageW, imageH, 0, 0, basePreview.width, basePreview.height);
  }
  // Resizing resets the context, so the capture-to-canvas scale is applied on every surface change.
  ctx.setTransform(1 / previewScale, 0, 0, 1 / previewScale, 0, 0);
  applyZoom(viewScale);
  renderDims();
}

/** The footer size line: the capture size, and the preview reduction while one is on. */
function renderDims(): void {
  dims.textContent = `${imageW} × ${imageH} px${previewScale > 1 ? ` · ${previewSummary(previewSetting)}` : ""}`;
}

/**
 * Changes the preview resolution. The capture and every mark stay as they are; only the on-screen
 * canvas is rebuilt, so this costs one repaint. Save and Copy always render at full size.
 */
function setPreviewScale(scale: number, setting: PreviewSetting): void {
  previewScale = clamp(scale, 1, 8);
  previewSetting = setting;
  syncPreviewControls();
  if (!baseImage) return;
  stopBlurPreview();
  stopDimPreview();
  // Cached blur pixels were filtered at the old scale, so they cannot be drawn at the new one.
  clearBlurCache();
  applySurface();
  render();
}

/** The full capture, for Save and Copy, even while the preview is reduced. */
function exportSurface(): HTMLCanvasElement {
  if (previewScale === 1) return canvas;
  const out = document.createElement("canvas");
  out.width = imageW;
  out.height = imageH;
  const octx = out.getContext("2d");
  if (!octx) return canvas;
  paintRegion(octx, null, 1);
  return out;
}

function syncPreviewControls(): void {
  previewChoiceText.textContent = PREVIEW_LABEL[previewSetting.choice];
  previewPercent.hidden = previewSetting.choice !== "custom";
  previewPercent.value = String(clampPercent(previewSetting.percent));
  previewBtn.title = previewScale === 1
    ? "Full resolution: the editor paints every pixel of the capture"
    : `The editor paints at ${Math.round(100 / previewScale)}% of the capture; Save and Copy still write ${imageW} × ${imageH} px`;
  for (const row of previewList.querySelectorAll<HTMLElement>("[data-preview]")) {
    row.setAttribute("aria-selected", String(row.dataset.preview === previewSetting.choice));
  }
}

/** Reads the saved choice. A value this extension did not write falls back to full resolution. */
async function loadPreview(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get(PREVIEW_KEY);
    previewSetting = parsePreviewSetting(stored[PREVIEW_KEY]);
  } catch {
    previewSetting = DEFAULT_PREVIEW;
  }
  previewScale = previewScaleFor(previewSetting);
}

function onPreviewChange(): void {
  const setting = parsePreviewSetting({ choice: previewSetting.choice, percent: previewPercent.value });
  setPreviewScale(previewScaleFor(setting), setting);
  void chrome.storage.local.set({ [PREVIEW_KEY]: setting }).catch(() => undefined);
  if (!baseImage) return;
  setStatus(previewScale === 1
    ? "Full-resolution preview"
    : `${previewSummary(setting)} · Save still writes ${imageW} × ${imageH} px`);
}

function drawBase(): void {
  if (!baseImage) return;
  imageW = baseImage.naturalWidth;
  imageH = baseImage.naturalHeight;
  // The decoded image is the only base. applySurface() draws it once into a canvas at the on-screen
  // size; repaints blit that canvas, which is smaller than the capture by the preview scale.
  baseCanvas = baseImage;
  pixel = document.createElement("canvas");
  layerBuffer = document.createElement("canvas");
  applySurface();
}

/** Marks at 3 px are invisible on a 2×/4K capture. Scale the remembered defaults once on load. */
function scaleDefaults(): void {
  contentScale = clamp(Math.max(imageW, imageH) / 1600, 1, 4);
  const factor = contentScale;
  if (factor <= 1.01) return;
  for (const t of TOOLS) {
    const config = SIZE_CONFIG[t];
    const style = toolDefaults[t];
    style.width = clamp(Math.round(style.width * factor), config.min, config.max);
    style.fontSize = clamp(Math.round(style.fontSize * factor), 8, MAX_FONT_SIZE);
    style.headSize = clamp(Math.round(style.headSize * factor), 4, 120);
    style.shadowX = clamp(Math.round(style.shadowX * factor), -80, 80);
    style.shadowY = clamp(Math.round(style.shadowY * factor), -80, 80);
    style.shadowBlur = clamp(Math.round(style.shadowBlur * factor), 0, 60);
  }
}

/* ---------- inspector ---------- */

function selectionControls(): ControlId[] {
  const list = selectedShapes();
  if (!list.length) return [];
  const tools = new Set(list.map((s) => s.tool));
  const visible = new Set<ControlId>(["opacity"]);
  if (list.some((s) => s.kind !== "text")) visible.add("width");
  if (list.some((s) => s.tool !== "blur" && s.tool !== "pixelate" && s.tool !== "eraser")) visible.add("stroke");
  if (tools.has("rect") || tools.has("ellipse")) { visible.add("look"); visible.add("dim"); visible.add("fill"); }
  if (tools.has("pen") || tools.has("highlight") || tools.has("line") || tools.has("arrow")
    || tools.has("rect") || tools.has("ellipse")) visible.add("dash");
  if (list.every((s) => s.tool !== "eraser" && s.tool !== "blur" && s.tool !== "pixelate")) visible.add("blend");
  if (tools.has("line") || tools.has("arrow")) { visible.add("heads"); visible.add("size"); }
  if (list.every((s) => s.kind === "text")) { visible.add("font"); visible.add("shadow"); }
  if (presetContext()) visible.add("presets");
  return CONTROL_ORDER.filter((id) => visible.has(id));
}

/* ---------- presets ---------- */

/** Tools that have presets: every drawing tool except the eraser. */
function presetsAvailable(target: Tool): boolean {
  return BUILT_IN_PRESETS.some((p) => p.tools.includes(target));
}
/** The tool a preset applies to: the active tool, or the one shared by every selected mark. */
function presetContext(): Tool | null {
  const list = selectedShapes();
  if (!list.length) return presetsAvailable(tool) ? tool : null;
  const first = list[0]!.tool;
  return list.every((s) => s.tool === first) && presetsAvailable(first) ? first : null;
}
function presetsFor(target: Tool): Preset[] {
  return [
    ...BUILT_IN_PRESETS.filter((p) => p.tools.includes(target)),
    ...customPresets.filter((p) => p.tools.includes(target)),
  ];
}
const NUMERIC_STYLE_RANGE: Partial<Record<StyleField, [number, number]>> = {
  width: [1, 300], opacity: [0.05, 1], headSize: [4, 120], fontSize: [8, MAX_FONT_SIZE],
  shadowX: [-80, 80], shadowY: [-80, 80], shadowBlur: [0, 60], shadowOpacity: [0, 1], dim: [0, 1],
};
/** Keeps only real style fields with sane values, so a stored preset can never poison the editor. */
function sanitizeStyle(raw: unknown): Partial<Style> {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const style: Record<string, unknown> = {};
  const base = defaultStyle() as unknown as Record<string, unknown>;
  for (const key of Object.keys(base) as StyleField[]) {
    const value = source[key];
    if (value === undefined) continue;
    if (key === "fill") {
      if (value === null) style.fill = null;
      else if (typeof value === "string" && value.length <= 32) style.fill = value;
      continue;
    }
    const range = NUMERIC_STYLE_RANGE[key];
    if (range) {
      if (typeof value === "number" && Number.isFinite(value)) style[key] = clamp(value, range[0], range[1]);
      continue;
    }
    if (typeof value !== typeof base[key]) continue;
    if (typeof value === "string") {
      if (value.length > 64) continue;
      if (key === "stroke" || key === "shadowColor") { style[key] = value; continue; }
      if (key === "look" && value !== "normal" && value !== "overlay") continue;
      if (key === "dimTarget" && value !== "outside" && value !== "inside") continue;
      if (key === "dash" && !DASHES.includes(value as Dash)) continue;
      if (key === "blend" && !(value in BLEND_LABEL)) continue;
      if (key === "fontFamily" && !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(value)) continue;
      if (key === "dimColor") { style[key] = value; continue; }
      if (key === "fontWeight" && value !== "400" && value !== "700") continue;
      if (key === "textAlign" && value !== "left" && value !== "center" && value !== "right") continue;
      if ((key === "headStart" || key === "headEnd") && !HEADS.includes(value as ArrowHead)) continue;
      style[key] = value;
      continue;
    }
    if (key === "shadowOn" && typeof value === "boolean") style[key] = value;
  }
  return style as Partial<Style>;
}
/** Presets are authored at 1600 px, so their sizes follow the capture's density like the defaults. */
function scalePatch(patch: Partial<Style>, target: Tool): Partial<Style> {
  if (contentScale <= 1.01) return { ...patch };
  const out = { ...patch };
  const scale = (key: keyof Style, min: number, max: number): void => {
    const value = out[key];
    if (typeof value === "number") Object.assign(out, { [key]: clamp(Math.round(value * contentScale), min, max) });
  };
  const size = SIZE_CONFIG[target];
  scale("width", size.min, size.max);
  scale("fontSize", 8, MAX_FONT_SIZE);
  scale("headSize", 4, 120);
  scale("shadowX", -80, 80);
  scale("shadowY", -80, 80);
  scale("shadowBlur", 0, 60);
  return out;
}
function applyPreset(preset: Preset, target: Tool): void {
  applyStylePatch(scalePatch(preset.style, target), `Preset: ${preset.label}`);
}
function renderPresets(target: Tool): void {
  const key = `${target}|${customPresets.map((p) => `${p.id}:${p.label}`).join("|")}`;
  if (key === renderedPresets) return;
  renderedPresets = key;
  presetRow.replaceChildren();
  for (const preset of presetsFor(target)) {
    const chip = document.createElement("span");
    chip.className = "preset-chip";
    const use = document.createElement("button");
    use.type = "button"; use.className = "preset-use"; use.textContent = preset.label;
    use.dataset.preset = preset.id;
    use.setAttribute("aria-label", `Apply the ${preset.label} preset`);
    use.addEventListener("click", () => applyPreset(preset, target));
    chip.append(use);
    if (preset.custom) {
      const del = document.createElement("button");
      del.type = "button"; del.className = "preset-del"; del.dataset.presetDel = preset.id;
      del.setAttribute("aria-label", `Delete the ${preset.label} preset`);
      del.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
      del.addEventListener("click", () => deletePreset(preset.id));
      chip.append(del);
    }
    presetRow.append(chip);
  }
  presetSaveRow.hidden = customPresets.length >= PRESET_LIMIT;
}
function persistPresets(): void {
  const stored: StoredPreset[] = customPresets.map((preset) => ({
    id: preset.id,
    label: preset.label,
    tool: (preset.tools[0] ?? "pen") as Tool,
    style: preset.style,
  }));
  void chrome.storage.local.set({ annotatePresets: stored }).catch(() => undefined);
}
/** Saves the current target's style (selection first, otherwise the tool's options) as a preset. */
function savePreset(): void {
  const target = presetContext();
  if (!target) return;
  if (customPresets.length >= PRESET_LIMIT) {
    setStatus(`Preset limit is ${PRESET_LIMIT}`, "error");
    return;
  }
  const typed = presetName.value.trim().slice(0, 24);
  const label = typed || `Preset ${customPresets.length + 1}`;
  const source = primaryShape()?.style ?? toolDefaults[target];
  customPresets.push({
    id: `custom-${Date.now().toString(36)}-${(presetSeq += 1)}`,
    label,
    tools: [target],
    style: sanitizeStyle({ ...source }),
    custom: true,
  });
  presetName.value = "";
  renderedPresets = "";
  persistPresets();
  renderPresets(target);
  setStatus(`Saved preset "${label}"`);
}
function deletePreset(id: string): void {
  const preset = customPresets.find((p) => p.id === id);
  if (!preset) return;
  customPresets = customPresets.filter((p) => p.id !== id);
  renderedPresets = "";
  persistPresets();
  syncInspector();
  setStatus(`Deleted preset "${preset.label}"`);
}
async function loadPresets(): Promise<void> {
  customPresets = [];
  try {
    const stored = await chrome.storage.local.get(["annotatePresets"]);
    const list = stored["annotatePresets"];
    if (!Array.isArray(list)) return;
    for (const entry of list.slice(0, PRESET_LIMIT)) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      const target = item["tool"];
      const id = item["id"];
      const label = item["label"];
      if (typeof id !== "string" || !id || id.length > 40) continue;
      if (typeof label !== "string" || !label || label.length > 24) continue;
      if (!isTool(target as string)) continue;
      if (customPresets.some((p) => p.id === id)) continue;
      customPresets.push({ id, label, tools: [target as Tool], style: sanitizeStyle(item["style"]), custom: true });
    }
  } catch {
    customPresets = [];
  }
  renderedPresets = "";
}

/** True when every target (or the active tool's default) paints the picker-style overlay. */
function overlayLook(): boolean {
  const list = selectedShapes();
  if (!list.length) return (tool === "rect" || tool === "ellipse") && toolDefaults[tool].look === "overlay";
  return list.every((s) => (s.tool === "rect" || s.tool === "ellipse") && s.style.look === "overlay");
}

/** The size presets follow the selected mark's own tool, not whichever tool happens to be active. */
function selectionWidthTool(): Tool {
  const list = selectedShapes();
  if (!list.length) return tool;
  const first = list[0]!.tool;
  return list.every((s) => s.tool === first) ? first : "select";
}

let recentSaveTimer = 0;
function rememberColor(color: string): void {
  if (!/^#[0-9a-f]{6,8}$/i.test(color)) return;
  const key = color.toLowerCase();
  recent = [key, ...recent.filter((c) => c.toLowerCase() !== key)].slice(0, 8);
  colorPicker.refreshRecent();
  window.clearTimeout(recentSaveTimer);
  recentSaveTimer = window.setTimeout(() => {
    void chrome.storage.local.set({ annotateRecent: recent }).catch(() => undefined);
  }, 250);
}
/** Paints a well immediately while a picker/drag previews a value. */
function paintWell(field: StyleField, value: string | null): void {
  const css = value ?? NO_COLOUR_SWATCH;
  if (field === "stroke") strokeWell.style.setProperty("--well", css);
  else if (field === "fill") fillWell.style.setProperty("--well", css);
  else if (field === "shadowColor") shadowWell.style.setProperty("--well", css);
  else if (field === "dimColor") dimWell.style.setProperty("--well", css);
}

let presetsTool: Tool | null = null;
/** Reconfigures the one size slider for the active tool's range and label. */
function renderSizePresets(next: Tool): void {
  presetsTool = next;
  const config = SIZE_CONFIG[next];
  sizeTitle.textContent = config.label.toUpperCase();
  widthRange.min = String(config.min);
  widthRange.max = String(config.max);
  widthRange.step = config.max > 300 ? "5" : "1";
  const value = clamp(Number(widthRange.value) || config.default, config.min, config.max);
  widthRange.value = String(value);
  widthOut.textContent = `${value} ${config.unit}`;
  paintRange(widthRange);
}

function svgMarkup(body: string): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
}
function headMarkup(head: ArrowHead): string {
  switch (head) {
    case "none": return svgMarkup('<path d="M2 8h12"/><path d="M4 4l8 8"/>');
    case "triangle": return svgMarkup('<path class="solid" d="M2 8l12-5v10z"/>');
    case "arrow": return svgMarkup('<path d="M2 8h12M9 3l5 5-5 5"/>');
    case "bar": return svgMarkup('<path d="M2 8h10M12 3v10"/>');
    case "diamond": return svgMarkup('<path class="solid" d="M8 2l5 6-5 6-5-6z"/>');
    case "circle": return svgMarkup('<circle class="solid" cx="9" cy="8" r="4"/>');
  }
}
function alignMarkup(id: Style["textAlign"]): string {
  if (id === "left") return svgMarkup('<path d="M2 4h12M2 8h8M2 12h10"/>');
  if (id === "center") return svgMarkup('<path d="M2 4h12M4 8h8M3 12h10"/>');
  return svgMarkup('<path d="M2 4h12M6 8h8M4 12h10"/>');
}

function buildSegments(): void {
  renderSizePresets(tool);
  lookSeg.replaceChildren();
  for (const [id, label] of [["overlay", "Overlay"], ["normal", "Normal"]] as Array<[Look, string]>) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.dataset.look = id;
    b.setAttribute("aria-label", `${label} mark style`);
    b.addEventListener("click", () => applyStyleField("look", id));
    lookSeg.append(b);
  }
  // Dim works with either look: the frame and the veil are separate choices.
  dimSeg.replaceChildren();
  for (const [id, label] of DIM_SEGMENTS) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.dataset.dim = id;
    b.setAttribute("aria-label", `${label} dim`);
    b.addEventListener("click", () => {
      if (id === "off") { applyStyleField("dim", 0); return; }
      const current = fieldValue("dim");
      // Switching direction on a mark with no dim should dim something, not look like a no-op.
      if (current === MIXED || current <= 0) applyStylePatch({ dimTarget: id, dim: DEFAULT_DIM }, `Dim: ${label.toLowerCase()}`);
      else applyStyleField("dimTarget", id);
    });
    hydrateButton(b);
    dimSeg.append(b);
  }
  shadowPreset.replaceChildren();
  for (const preset of SHADOW_PRESETS) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = preset.label; b.dataset.shadow = preset.id;
    b.setAttribute("aria-label", `${preset.label} shadow`);
    b.addEventListener("click", () => applyStylePatch(scaledShadow(preset.value), `Shadow: ${preset.label}`));
    shadowPreset.append(b);
  }
  dashSeg.replaceChildren();
  for (const d of DASHES) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = DASH_LABEL[d]; b.dataset.dash = d;
    b.addEventListener("click", () => applyStyleField("dash", d));
    dashSeg.append(b);
  }
  headEndSeg.replaceChildren();
  headStartSeg.replaceChildren();
  for (const h of HEADS) {
    const end = document.createElement("button");
    end.type = "button"; end.dataset.head = h; end.innerHTML = headMarkup(h);
    end.setAttribute("aria-label", `End ${h}`); end.title = `End ${h}`;
    end.addEventListener("click", () => applyStyleField("headEnd", h));
    headEndSeg.append(end);
    const start = document.createElement("button");
    start.type = "button"; start.dataset.head = h; start.innerHTML = headMarkup(h);
    start.setAttribute("aria-label", `Start ${h}`); start.title = `Start ${h}`;
    start.addEventListener("click", () => applyStyleField("headStart", h));
    headStartSeg.append(start);
  }
  renderFontOptions();
  weightSeg.replaceChildren();
  for (const [id, label] of [["400", "Reg"], ["700", "Bold"]] as Array<[Style["fontWeight"], string]>) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.dataset.weight = id;
    b.addEventListener("click", () => applyStyleField("fontWeight", id));
    weightSeg.append(b);
  }
  alignSeg.replaceChildren();
  for (const id of ["left", "center", "right"] as Style["textAlign"][]) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.align = id; b.innerHTML = alignMarkup(id);
    b.setAttribute("aria-label", `Align text ${id}`); b.title = `Align text ${id}`;
    b.addEventListener("click", () => applyStyleField("textAlign", id));
    alignSeg.append(b);
  }
}

/* ---------- fonts ---------- */

function fontChoices(): FontChoice[] {
  return [...FONT_CHOICES, ...localFonts];
}
function fontLabel(id: string): string {
  return fontChoices().find((choice) => choice.id === id)?.label ?? id;
}
/** The current face for the sample line; a mixed selection falls back to the bundled sans. */
function currentFontFamily(): string {
  const value = fieldValue("fontFamily");
  return value === MIXED ? "sans" : value;
}
const fontMeasureCanvas = document.createElement("canvas");
const fontMeasureCtx = fontMeasureCanvas.getContext("2d")!;
const fontFitCache = new Map<string, number>();
/**
 * Display and script faces can have huge ascenders, descenders or swashes. Measure the actual ink
 * box and shrink the preview until it fits, instead of clipping a giant glyph in the row.
 */
function fittedFontSize(family: string, text: string, maxSize: number, maxHeight: number, maxWidth = Infinity): number {
  const key = `${family}\u0000${text}\u0000${maxSize}\u0000${maxHeight}\u0000${maxWidth}`;
  const cached = fontFitCache.get(key);
  if (cached !== undefined) return cached;
  fontMeasureCtx.font = `400 ${maxSize}px ${fontStack(family)}`;
  const metrics = fontMeasureCtx.measureText(text);
  const width = Math.max(1, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight);
  const height = Math.max(1, metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent);
  const scale = Math.min(1, maxHeight / height, maxWidth / width);
  const size = Math.max(9, Math.round(maxSize * clamp(scale, 0.45, 1)));
  fontFitCache.set(key, size);
  return size;
}
function setFontSample(family = currentFontFamily()): void {
  fontSample.style.fontFamily = fontStack(family);
  fontSample.style.fontSize = `${fittedFontSize(family, fontSample.textContent ?? "Aa", 22, 34)}px`;
}
/**
 * Only the rows around the visible list get their family painted. Laying out hundreds of local
 * faces in one go was what made the first open stall; the observer fills the rest as they scroll
 * in, and the fit cache keeps each family to one measurement.
 */
const previewFits = new WeakMap<Element, () => void>();
const fontPreviewObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    previewFits.get(entry.target)?.();
    previewFits.delete(entry.target);
    fontPreviewObserver.unobserve(entry.target);
  }
}, { root: fontPanel, rootMargin: "180px 0px" });
function renderFontOptions(query = ""): void {
  const needle = query.trim().toLowerCase();
  const current = fieldValue("fontFamily");
  fontOptions.replaceChildren();
  fontPreviewObserver.disconnect();
  let index = 0;
  for (const choice of fontChoices()) {
    if (needle && !choice.label.toLowerCase().includes(needle) && !choice.id.toLowerCase().includes(needle)) continue;
    const row = document.createElement("div");
    row.className = "dd-option";
    row.setAttribute("role", "option");
    row.dataset.font = choice.id;
    row.id = `font-option-${index}`;
    row.style.setProperty("--i", String(index++));
    row.setAttribute("aria-selected", String(current !== MIXED && current === choice.id));
    // The family name stays in the UI face so every row is readable; a fixed-width "Aa" carries
    // the live preview. Some installed display and symbol faces have enormous or missing glyphs,
    // and drawing the whole name in them made the list look broken.
    const preview = document.createElement("span");
    preview.className = "font-preview";
    preview.textContent = "Aa";
    preview.style.fontSize = "16px";
    const previewIndex = index;
    const fitPreview = (): void => {
      if (!preview.isConnected) return;
      preview.style.fontFamily = fontStack(choice.id);
      preview.style.fontSize = `${fittedFontSize(choice.id, "Aa", 18, 16, 30)}px`;
    };
    if (previewIndex < 12) {
      // The row is not in the document yet, so apply the initial visible previews directly.
      preview.style.fontFamily = fontStack(choice.id);
      preview.style.fontSize = `${fittedFontSize(choice.id, "Aa", 18, 16, 30)}px`;
    }
    else {
      previewFits.set(preview, fitPreview);
      fontPreviewObserver.observe(preview);
    }
    preview.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "font-name";
    name.textContent = choice.label;
    row.append(preview, name);
    if (choice.tag) {
      const tag = document.createElement("span");
      tag.className = "font-tag";
      tag.textContent = choice.tag;
      row.append(tag);
    }
    row.addEventListener("pointerenter", () => {
      setActiveOption(fontOptions, row);
      previewFont(choice.id);
    });
    row.addEventListener("pointerleave", endFontPreview);
    row.addEventListener("click", () => chooseFontRow(row));
    fontOptions.append(row);
  }
  if (!fontOptions.childElementCount) {
    const empty = document.createElement("p");
    empty.className = "font-note";
    empty.textContent = "No font matches that name.";
    fontOptions.append(empty);
  }
  setActiveOption(fontOptions,
    fontOptions.querySelector<HTMLElement>('.dd-option[aria-selected="true"]')
    ?? fontOptions.querySelector<HTMLElement>(".dd-option"));
}
/** Hovering a family previews it on the selected text marks until the pointer leaves. */
function previewFont(id: string): void {
  if (tx) return;
  setFontSample(id);
  if (!selectedShapes().some((shape) => shape.kind === "text")) return;
  preview = { fontFamily: id };
  repaintPreview();
}
function endFontPreview(): void {
  setFontSample();
  if (preview && "fontFamily" in preview) clearPreview();
}
/**
 * The Local Font Access API enumerates installed families. Chromium renders a family by name, so
 * the rows are themselves the preview. chrome.fontSettings is the reliable extension path; the
 * Local Font Access API is the fallback for Chromium builds that do not expose it. Either way the
 * curated list always works and the scan is best effort.
 */
async function scanLocalFonts(): Promise<void> {
  if (fontsScanned) return;
  const seen = new Set(fontChoices().map((choice) => choice.id.toLowerCase()));
  const found: FontChoice[] = [];
  const add = (name: string | undefined): void => {
    // Windows exposes vertical variants with a leading @; they are not useful as text families.
    const family = (name ?? "").replace(/^@/, "").trim();
    if (!family || family.length > 64) return;
    const key = family.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ id: family, label: family, tag: "installed" });
  };
  let listed = false;
  const settings = chrome.fontSettings as typeof chrome.fontSettings | undefined;
  if (settings?.getFontList) {
    try {
      for (const font of await settings.getFontList()) add(font.displayName || font.fontId);
      listed = true;
    } catch {
      // Fall back to the web API below; a missing permission should not hide the curated list.
    }
  }
  if (!listed) {
    const api = (window as unknown as { queryLocalFonts?: () => Promise<Array<{ family: string }>> }).queryLocalFonts;
    if (typeof api !== "function") {
      fontNote.hidden = false;
      fontNote.textContent = "This browser does not list installed fonts; the families above still preview when installed.";
      return;
    }
    try {
      for (const font of await api()) add(font.family);
      listed = true;
    } catch {
      fontNote.hidden = false;
      fontNote.textContent = "Installed fonts are not available. Allow font access, or use the families above.";
      return;
    }
  }
  if (!listed) return;
  found.sort((a, b) => a.label.localeCompare(b.label));
  localFonts = found;
  fontsScanned = true;
  renderFontOptions(fontSearch.value);
  fontNote.hidden = found.length > 0;
  if (!found.length) fontNote.textContent = "No additional installed fonts were found.";
}

const activeMenuOption = new WeakMap<HTMLElement, HTMLElement | null>();
/** One hover rail per menu, matching the popup's dropdown highlight and its easing. */
function setActiveOption(container: HTMLElement, row: HTMLElement | null): void {
  const previous = activeMenuOption.get(container);
  if (previous === row) return;
  previous?.classList.remove("is-active");
  row?.classList.add("is-active");
  activeMenuOption.set(container, row);
}
/**
 * Puts a menu under its trigger, or above it when there is more room there. The panel is fixed to
 * the viewport, so the scrolling inspector cannot clip it and later controls cannot cover it.
 */
function placeMenu(trigger: HTMLElement, panel: HTMLElement, maxHeight: number): void {
  const box = trigger.getBoundingClientRect();
  const margin = 8;
  const gap = 4;
  const below = window.innerHeight - box.bottom - gap - margin;
  const above = box.top - gap - margin;
  const openUp = below < Math.min(maxHeight, 220) && above > below;
  const width = Math.min(Math.max(box.width, 220), window.innerWidth - margin * 2);
  panel.style.width = `${Math.round(width)}px`;
  panel.style.left = `${Math.round(clamp(box.left, margin, window.innerWidth - width - margin))}px`;
  panel.style.maxHeight = `${Math.round(Math.min(maxHeight, Math.max(80, openUp ? above : below)))}px`;
  panel.dataset.side = openUp ? "up" : "down";
  if (openUp) {
    panel.style.top = "auto";
    panel.style.bottom = `${Math.round(window.innerHeight - box.top + gap)}px`;
  } else {
    panel.style.bottom = "auto";
    panel.style.top = `${Math.round(box.bottom + gap)}px`;
  }
}
/**
 * One dropdown: a trigger, its panel, and the open flag. Blend, Font and Preview were opened and
 * closed by three copies of the same statements (close the others, unhide, place, flag, animate, and
 * later hide), so that sequence lives here once. Each menu keeps only what it does itself.
 */
interface Dropdown {
  btn: HTMLButtonElement;
  panel: HTMLElement;
  /** The element that holds the option rows; its rows are what the keyboard moves through. */
  list: HTMLElement;
  maxHeight: number;
  /** How long the panel's close animation runs before it is hidden. */
  hideDelay: number;
  open: boolean;
  /** Runs on close, before the panel animates away. */
  onClose?: () => void;
}
const dropdowns: Dropdown[] = [];
function openDropdown(menu: Dropdown): void {
  if (menu.open) return;
  for (const other of dropdowns) closeDropdown(other);
  menu.open = true;
  menu.panel.hidden = false;
  placeMenu(menu.btn, menu.panel, menu.maxHeight);
  menu.btn.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => { if (menu.open) menu.panel.classList.add("is-open"); });
}
function closeDropdown(menu: Dropdown): void {
  if (!menu.open) return;
  menu.open = false;
  menu.onClose?.();
  menu.panel.classList.remove("is-open");
  menu.btn.setAttribute("aria-expanded", "false");
  menu.btn.removeAttribute("aria-activedescendant");
  const { panel } = menu;
  window.setTimeout(() => { if (!menu.open) panel.hidden = true; }, menu.hideDelay);
}

const blendMenu: Dropdown = { btn: blendBtn, panel: blendList, list: blendList, maxHeight: 280, hideDelay: 260, open: false, onClose: endBlendPreview };
const fontMenu: Dropdown = { btn: fontBtn, panel: fontPanel, list: fontOptions, maxHeight: 330, hideDelay: 280, open: false, onClose: endFontPreview };
const previewMenu: Dropdown = { btn: previewBtn, panel: previewList, list: previewList, maxHeight: 220, hideDelay: 260, open: false };
dropdowns.push(blendMenu, fontMenu, previewMenu);

/** Every row a menu can offer the keyboard, in visual order. */
const dropdownRows = (menu: Dropdown): HTMLElement[] => [...menu.list.querySelectorAll<HTMLElement>(".dd-option")];
const activeRow = (menu: Dropdown): HTMLElement | null => menu.list.querySelector<HTMLElement>(".dd-option.is-active");
/** Moves the hover rail and names the row for a screen reader; focus stays on the trigger. */
function highlightRow(menu: Dropdown, row: HTMLElement | null): void {
  setActiveOption(menu.list, row);
  if (row?.id) menu.btn.setAttribute("aria-activedescendant", row.id);
  else menu.btn.removeAttribute("aria-activedescendant");
}
/** Moves the highlight by a step, or to the first or last row, and returns the row it landed on. */
function moveHighlight(menu: Dropdown, to: number | "first" | "last"): HTMLElement | null {
  const rows = dropdownRows(menu);
  if (!rows.length) return null;
  const index = rows.indexOf(activeRow(menu) ?? rows[0]!);
  const next = to === "first" ? 0 : to === "last" ? rows.length - 1 : clamp(index + to, 0, rows.length - 1);
  const row = rows[next] ?? rows[0]!;
  highlightRow(menu, row);
  return row;
}

interface MenuKeys {
  /** Opens the menu when an arrow is pressed on its closed trigger. */
  open: () => void;
  /** Applies the highlighted row. */
  choose: (row: HTMLElement) => void;
  /** Previews the highlighted row, the way hover does. */
  peek?: (row: HTMLElement) => void;
  /** Steps a closed trigger's value, as the select the Preview menu replaced did. */
  step?: (delta: number) => void;
}
/**
 * Keyboard for a menu that behaves like a listbox: Up/Down move the highlight (or open a closed
 * trigger), Home/End jump to the ends, Enter applies and Escape closes without applying. Focus stays
 * on the trigger, which carries `aria-activedescendant` so the highlight is announced.
 */
function menuKey(event: KeyboardEvent, menu: Dropdown, keys: MenuKeys): void {
  const key = event.key;
  if (key === "ArrowDown" || key === "ArrowUp") {
    event.preventDefault();
    const delta = key === "ArrowDown" ? 1 : -1;
    if (!menu.open) {
      if (keys.step) keys.step(delta);
      else keys.open();
      return;
    }
    const row = moveHighlight(menu, delta);
    if (row) keys.peek?.(row);
    return;
  }
  if (!menu.open) return;
  if (key === "Home" || key === "End") {
    event.preventDefault();
    const row = moveHighlight(menu, key === "Home" ? "first" : "last");
    if (row) keys.peek?.(row);
  } else if (key === "Enter") {
    event.preventDefault();
    const row = activeRow(menu);
    if (row) keys.choose(row);
  } else if (key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeDropdown(menu);
    menu.btn.focus();
  }
}

function chooseFontRow(row: HTMLElement): void {
  const id = row.dataset.font;
  if (!id) return;
  endFontPreview();
  applyStyleField("fontFamily", id);
  closeFontMenu();
}
function openFontMenu(): void {
  if (fontMenu.open) return;
  openDropdown(fontMenu);
  renderFontOptions(fontSearch.value);
  highlightRow(fontMenu, activeRow(fontMenu) ?? fontOptions.querySelector<HTMLElement>(".dd-option"));
  setFontSample();
  requestAnimationFrame(() => fontSearch.focus({ preventScroll: true }));
  if (!fontsScanned) void scanLocalFonts();
}
function closeFontMenu(): void {
  closeDropdown(fontMenu);
}

/** Hovering a blend row previews the mode on the selected marks, whichever tool drew them. */
function previewBlend(mode: Style["blend"]): void {
  if (tx || !selected.size) return;
  preview = { blend: mode };
  repaintPreview();
}
function endBlendPreview(): void {
  if (preview && "blend" in preview) clearPreview();
}

function buildBlendList(): void {
  blendList.replaceChildren();
  let index = 0;
  for (const [group, modes] of BLEND_GROUPS) {
    const label = document.createElement("li");
    label.className = "dd-group"; label.textContent = group;
    label.setAttribute("role", "presentation");
    blendList.append(label);
    for (const mode of modes) {
      const li = document.createElement("li");
      li.className = "dd-option";
      li.textContent = BLEND_LABEL[mode]; li.dataset.blend = mode;
      li.id = `blend-option-${mode}`;
      li.style.setProperty("--i", String(index++));
      li.setAttribute("role", "option");
      li.addEventListener("pointerenter", () => { setActiveOption(blendList, li); previewBlend(mode); });
      li.addEventListener("pointerleave", endBlendPreview);
      li.addEventListener("click", () => chooseBlend(mode));
      blendList.append(li);
    }
  }
}
function chooseBlend(mode: Style["blend"]): void {
  endBlendPreview();
  applyStyleField("blend", mode);
  closeBlend();
}
function openBlend(): void {
  openDropdown(blendMenu);
  const current = String(fieldValue("blend"));
  highlightRow(blendMenu, blendList.querySelector<HTMLElement>(`.dd-option[data-blend="${current}"]`)
    ?? blendList.querySelector<HTMLElement>(".dd-option"));
}
function closeBlend(): void {
  closeDropdown(blendMenu);
}

/** The footer's Preview menu: the same panel, hover rail and open animation as Blend and Font. */
function buildPreviewList(): void {
  previewList.replaceChildren();
  let index = 0;
  for (const choice of PREVIEW_CHOICES) {
    const row = document.createElement("li");
    row.className = "dd-option";
    row.textContent = PREVIEW_LABEL[choice];
    row.dataset.preview = choice;
    row.id = `preview-option-${choice}`;
    row.style.setProperty("--i", String(index++));
    row.setAttribute("role", "option");
    row.addEventListener("pointerenter", () => setActiveOption(previewList, row));
    row.addEventListener("click", () => choosePreview(choice));
    previewList.append(row);
  }
}
/**
 * Applies a choice. Custom leaves nothing to do but type, so the caret moves to the percentage
 * field: the footer's Preview button is the only way into that field.
 */
function choosePreview(choice: PreviewChoice): void {
  previewSetting = { ...previewSetting, choice };
  closePreview();
  onPreviewChange();
  if (choice === "custom") {
    previewPercent.focus();
    previewPercent.select();
  }
}
/** Steps the applied choice, the way arrow keys moved the select this menu replaced. */
function stepPreview(delta: number): void {
  const index = PREVIEW_CHOICES.indexOf(previewSetting.choice);
  const next = PREVIEW_CHOICES[clamp(index + delta, 0, PREVIEW_CHOICES.length - 1)];
  if (next && next !== previewSetting.choice) choosePreview(next);
}
function openPreview(): void {
  openDropdown(previewMenu);
  highlightRow(previewMenu, previewList.querySelector<HTMLElement>(`.dd-option[data-preview="${previewSetting.choice}"]`)
    ?? previewList.querySelector<HTMLElement>(".dd-option"));
}
function closePreview(): void {
  closeDropdown(previewMenu);
}

/** Keep an open menu beside its trigger when the window or the inspector scrolls. */
function placeOpenMenus(): void {
  for (const menu of dropdowns) if (menu.open) placeMenu(menu.btn, menu.panel, menu.maxHeight);
}

function setFill(input: HTMLInputElement): void {
  const isPercent = input.id === "opacity" || input.id === "shadow-opacity" || input.id === "dim";
  input.setAttribute("aria-valuetext", `${input.value}${isPercent ? " percent" : ""}`);
  paintRange(input);
}
function updateControlReadouts(): void {
  const v = tx?.value;
  if (tx?.field === "width") {
    widthOut.textContent = `${v} px`;
    setFill(widthRange);
  }
  if (tx?.field === "opacity") { opacityOut.textContent = `${Math.round(Number(v) * 100)}%`; setFill(opacity); }
  if (tx?.field === "dim") { dimOut.textContent = `${Math.round(Number(v) * 100)}%`; setFill(dimRange); }
  if (tx?.field === "headSize") { headSizeOut.textContent = String(v); setFill(headSize); }
  if (tx?.field === "fontSize") { fontSizeOut.textContent = String(v); setFill(fontSize); }
  if (tx?.field === "shadowX") { shadowXOut.textContent = String(v); setFill(shadowX); }
  if (tx?.field === "shadowY") { shadowYOut.textContent = String(v); setFill(shadowY); }
  if (tx?.field === "shadowBlur") { shadowBlurOut.textContent = String(v); setFill(shadowBlur); }
  if (tx?.field === "shadowOpacity") {
    shadowOpacityOut.textContent = `${Math.round(Number(v) * 100)}%`;
    setFill(shadowOpacity);
  }
}

function syncInspector(): void {
  const count = selected.size;
  const shape = primaryShape();
  const presetTool = presetContext();
  const base = count > 0 ? selectionControls() : TOOL_CONTROLS[tool];
  // An Overlay mark paints its own veil, tint and frame, so fill, dash and blend would do nothing.
  const listed = overlayLook() ? base.filter((id) => id !== "dash" && id !== "fill" && id !== "blend") : base;
  // Presets are filtered by one concrete tool, so a mixed selection offers none.
  const visible = presetTool ? listed : listed.filter((id) => id !== "presets");
  if (presetTool) renderPresets(presetTool);
  inspTitle.textContent = count > 1 ? `${count} SELECTED` : count === 1 ? "SELECTED" : "TOOL OPTIONS";
  inspKind.textContent = count > 1 ? "mixed selection" : shape ? `${shape.name} · ${shape.kind}` : `${tool} tool`;
  for (const [id, section] of ctrlSections) section.hidden = !visible.includes(id);
  const widthTool = count > 0 ? selectionWidthTool() : tool;
  if (presetsTool !== widthTool) renderSizePresets(widthTool);
  inspEmpty.hidden = visible.length > 0;
  if (count === 0 && tool === "select") {
    inspEmpty.textContent = "Select a mark on the image to edit it. Pick a tool above to draw.";
  } else if (visible.length === 0) {
    inspEmpty.textContent = "This tool has no options.";
  }

  const strokeVal = displayValue("stroke");
  const actualStroke = fieldValue("stroke");
  strokeWell.style.setProperty("--well", actualStroke === MIXED ? MIXED_SWATCH : String(actualStroke));
  if (document.activeElement !== strokeHex) strokeHex.value = strokeVal;
  const fillVal = fieldValue("fill");
  const fillText = fillVal === MIXED ? "Mixed" : fillVal === null ? "transparent" : String(fillVal);
  fillWell.style.setProperty("--well", fillVal === MIXED || fillVal === null ? NO_COLOUR_SWATCH : String(fillVal));
  if (document.activeElement !== fillHex) fillHex.value = fillText;
  fillClear.hidden = fillVal === null || fillVal === MIXED;

  const widthVal = fieldValue("width");
  if (widthVal !== MIXED) {
    const config = SIZE_CONFIG[widthTool];
    const clamped = clamp(widthVal, config.min, config.max);
    if (Number(widthRange.value) !== clamped) widthRange.value = String(clamped);
    widthOut.textContent = `${clamped} ${config.unit}`;
    paintRange(widthRange);
  }
  const dashVal = fieldValue("dash");
  for (const b of dashSeg.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(dashVal !== MIXED && b.dataset.dash === dashVal));
  const lookVal = fieldValue("look");
  for (const b of lookSeg.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(lookVal !== MIXED && b.dataset.look === lookVal));
  const dimVal = fieldValue("dim");
  const dimTargetVal = fieldValue("dimTarget");
  const dimOff = dimVal === MIXED || dimVal <= 0;
  for (const b of dimSeg.querySelectorAll<HTMLButtonElement>("button")) {
    b.setAttribute("aria-pressed", String(!dimOff && b.dataset.dim === dimTargetVal));
  }
  dimRange.value = String(Math.round((dimVal === MIXED ? DEFAULT_DIM : dimVal) * 100));
  dimOut.textContent = dimVal === MIXED ? "Mixed" : `${Math.round(dimVal * 100)}%`;
  setFill(dimRange);
  const dimColorVal = fieldValue("dimColor");
  dimWell.style.setProperty("--well", dimColorVal === MIXED ? MIXED_SWATCH : String(dimColorVal));
  if (document.activeElement !== dimHex) dimHex.value = displayValue("dimColor");
  const opVal = fieldValue("opacity");
  opacity.value = opVal === MIXED ? "50" : String(Math.round(opVal * 100));
  opacityOut.textContent = opVal === MIXED ? "Mixed" : `${Math.round(opVal * 100)}%`;
  setFill(opacity);
  const blendVal = fieldValue("blend");
  blendValue.textContent = blendVal === MIXED ? "Mixed" : BLEND_LABEL[blendVal];
  if (!visible.includes("blend")) closeBlend();
  if (!visible.includes("font")) closeFontMenu();
  const selectedBlend = blendVal === MIXED ? null : blendVal;
  for (const li of blendList.querySelectorAll<HTMLElement>("[data-blend]")) {
    li.setAttribute("aria-selected", String(li.dataset.blend === selectedBlend));
  }
  const endVal = fieldValue("headEnd");
  for (const b of headEndSeg.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(endVal !== MIXED && b.dataset.head === endVal));
  const startVal = fieldValue("headStart");
  for (const b of headStartSeg.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(startVal !== MIXED && b.dataset.head === startVal));
  const headVal = fieldValue("headSize");
  headSize.value = headVal === MIXED ? "14" : String(headVal);
  headSizeOut.textContent = headVal === MIXED ? "Mixed" : String(headVal);
  setFill(headSize);
  const fontVal = fieldValue("fontFamily");
  fontValue.textContent = fontVal === MIXED ? "Mixed" : fontLabel(String(fontVal));
  for (const row of fontOptions.querySelectorAll<HTMLElement>("[data-font]")) {
    row.setAttribute("aria-selected", String(fontVal !== MIXED && row.dataset.font === fontVal));
  }
  const weightVal = fieldValue("fontWeight");
  for (const b of weightSeg.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(weightVal !== MIXED && b.dataset.weight === weightVal));
  const alignVal = fieldValue("textAlign");
  for (const b of alignSeg.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(alignVal !== MIXED && b.dataset.align === alignVal));
  const fontSizeVal = fieldValue("fontSize");
  fontSize.value = fontSizeVal === MIXED ? "24" : String(fontSizeVal);
  fontSizeOut.textContent = fontSizeVal === MIXED ? "Mixed" : String(fontSizeVal);
  setFill(fontSize);
  const shadowOnVal = fieldValue("shadowOn");
  shadowOn.checked = shadowOnVal === true;
  shadowOn.indeterminate = shadowOnVal === MIXED;
  shadowControls.hidden = shadowOnVal === false;
  const shadowXVal = fieldValue("shadowX");
  shadowX.value = String(shadowXVal === MIXED ? 4 : shadowXVal);
  shadowXOut.textContent = shadowXVal === MIXED ? "Mixed" : String(shadowXVal);
  setFill(shadowX);
  const shadowYVal = fieldValue("shadowY");
  shadowY.value = String(shadowYVal === MIXED ? 4 : shadowYVal);
  shadowYOut.textContent = shadowYVal === MIXED ? "Mixed" : String(shadowYVal);
  setFill(shadowY);
  const shadowBlurVal = fieldValue("shadowBlur");
  shadowBlur.value = String(shadowBlurVal === MIXED ? 0 : shadowBlurVal);
  shadowBlurOut.textContent = shadowBlurVal === MIXED ? "Mixed" : String(shadowBlurVal);
  setFill(shadowBlur);
  const shadowOpacityVal = fieldValue("shadowOpacity");
  shadowOpacity.value = String(Math.round((shadowOpacityVal === MIXED ? 0.6 : shadowOpacityVal) * 100));
  shadowOpacityOut.textContent = shadowOpacityVal === MIXED ? "Mixed" : `${Math.round(shadowOpacityVal * 100)}%`;
  setFill(shadowOpacity);
  // A preset only reads as pressed when every one of its fields matches the current marks.
  for (const b of shadowPreset.querySelectorAll<HTMLButtonElement>("button")) {
    const preset = SHADOW_PRESETS.find((p) => p.id === b.dataset.shadow);
    b.setAttribute("aria-pressed", String(preset !== undefined && shadowMatches(preset.value)));
  }
  const shadowColorVal = displayValue("shadowColor");
  const actualShadow = fieldValue("shadowColor");
  shadowWell.style.setProperty("--well", actualShadow === MIXED ? MIXED_SWATCH : String(actualShadow));
  if (document.activeElement !== shadowHex) shadowHex.value = shadowColorVal;
}

/* ---------- layers ---------- */

function eyeMarkup(visible: boolean): string {
  return visible
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8s2.5-4.5 6-4.5c1 0 1.9.25 2.7.65M14 8s-2.5 4.5-6 4.5c-1 0-1.9-.25-2.7-.65"/><path d="M3 3l10 10"/></svg>';
}
function lockMarkup(locked: boolean): string {
  return locked
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.8-1"/></svg>';
}
function updateSelCount(): void {
  selCountEl.textContent = String(selected.size);
}
let dragLayerId: number | null = null;
let suppressLayerClick = false;
function clearDropMarks(): void {
  for (const row of layerList.querySelectorAll(".layer-row")) {
    row.classList.remove("drop-before", "drop-after", "is-dragging");
  }
}
/** Reorders the visual top-first list; shapes stays bottom-first, which is paint order. */
function reorderLayer(draggedId: number, targetId: number, after: boolean): void {
  if (draggedId === targetId) return;
  const visual = layerOrder();
  if (!visual.includes(draggedId) || !visual.includes(targetId)) return;
  visual.splice(visual.indexOf(draggedId), 1);
  let insert = visual.indexOf(targetId);
  if (insert < 0) return;
  if (after) insert += 1;
  visual.splice(insert, 0, draggedId);
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));
  pushHistory();
  shapes = visual.reverse().map((id) => byId.get(id)).filter((shape): shape is Shape => shape !== undefined);
  renderLayers();
  syncInspector();
  render();
  updateHistoryButtons();
  setStatus("Layer reordered");
}
function shiftSelected(delta: -1 | 1): boolean {
  if (!selected.size) return false;
  const visual = layerOrder();
  const indexes = visual.map((id, index) => (selected.has(id) ? index : -1)).filter((index) => index >= 0);
  if (!indexes.length) return false;
  if (delta < 0 && indexes.includes(0)) return false;
  if (delta > 0 && indexes.includes(visual.length - 1)) return false;
  pushHistory();
  if (delta < 0) {
    for (const index of indexes) [visual[index - 1], visual[index]] = [visual[index]!, visual[index - 1]!];
  } else {
    for (const index of [...indexes].reverse()) [visual[index + 1], visual[index]] = [visual[index]!, visual[index + 1]!];
  }
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));
  shapes = visual.reverse().map((id) => byId.get(id)).filter((shape): shape is Shape => shape !== undefined);
  return true;
}
function updateLayerSelection(): void {
  const rows = [...layerList.querySelectorAll<HTMLElement>(".layer-row")];
  rows.forEach((row, index) => {
    const id = Number(row.dataset.id);
    const current = selected.has(id);
    row.setAttribute("aria-selected", String(current));
    row.tabIndex = current || (selected.size === 0 && index === 0) ? 0 : -1;
  });
  updateSelCount();
}
function layerSignature(): string {
  let out = "";
  for (const shape of shapes) {
    out += `${shape.id}:${shape.tool}:${shape.name}:${shape.style.stroke}:${shape.style.blend}:${shape.visible ? 1 : 0}${shape.locked ? 1 : 0}|`;
  }
  return out;
}
let layerSignatureKey = "";
function renderLayers(): void {
  // A width, dash, opacity or shadow edit leaves every row identical, so skip the rebuild.
  const signature = layerSignature();
  if (signature === layerSignatureKey && layerList.childElementCount) { updateLayerSelection(); return; }
  layerSignatureKey = signature;
  const scroll = layerList.scrollTop;
  layerList.replaceChildren();
  const ordered = layerOrder();
  if (!ordered.length) {
    const p = document.createElement("p");
    p.className = "layer-empty";
    p.textContent = "No marks yet. Draw something to add a layer.";
    layerList.append(p);
    updateSelCount();
    return;
  }
  for (const id of ordered) {
    const shape = shapes.find((s) => s.id === id);
    if (!shape) continue;
    const row = document.createElement("div");
    row.className = "layer-row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(selected.has(id)));
    row.dataset.hidden = String(!shape.visible);
    row.dataset.id = String(id);
    row.dataset.kind = shape.tool;
    row.tabIndex = selected.has(id) ? 0 : -1;
    row.draggable = true;
    row.title = "Drag to reorder. Alt+Up/Down moves the selected layer.";
    const grip = document.createElement("span");
    grip.className = "layer-grip";
    grip.setAttribute("aria-hidden", "true");
    grip.innerHTML = '<svg viewBox="0 0 10 16"><circle cx="3" cy="3" r="1"/><circle cx="7" cy="3" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="7" cy="8" r="1"/><circle cx="3" cy="13" r="1"/><circle cx="7" cy="13" r="1"/></svg>';
    const chip = document.createElement("span");
    chip.className = "layer-chip";
    chip.style.background = shape.style.stroke;
    const eye = document.createElement("button");
    eye.className = "layer-eye"; eye.innerHTML = eyeMarkup(shape.visible);
    eye.setAttribute("aria-label", shape.visible ? "Hide layer" : "Show layer");
    eye.setAttribute("aria-pressed", String(shape.visible));
    hydrateButton(eye);
    eye.addEventListener("click", (e) => {
      e.stopPropagation();
      pushHistory();
      shape.visible = !shape.visible;
      sceneEpoch += 1;
      renderLayers();
      syncInspector();
      render();
      setStatus(shape.visible ? "Layer shown" : "Layer hidden");
    });
    const lock = document.createElement("button");
    lock.className = "layer-lock"; lock.innerHTML = lockMarkup(shape.locked);
    lock.setAttribute("aria-label", shape.locked ? "Unlock layer" : "Lock layer");
    lock.setAttribute("aria-pressed", String(shape.locked));
    hydrateButton(lock);
    lock.addEventListener("click", (e) => {
      e.stopPropagation();
      pushHistory();
      shape.locked = !shape.locked;
      sceneEpoch += 1;
      renderLayers();
      render();
      setStatus(shape.locked ? "Layer locked" : "Layer unlocked");
    });
    const name = document.createElement("span");
    name.className = "layer-name";
    name.textContent = `${shape.name} · ${BLEND_LABEL[shape.style.blend]}`;
    row.append(grip, chip, eye, lock, name);
    row.addEventListener("click", (e) => {
      if (suppressLayerClick) return;
      onRowPointer(id, e);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        if (event.ctrlKey || event.metaKey) toggleSelect(id); else selectOnly(id);
      } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        if (!selected.has(id)) selectOnly(id);
        layerOp(event.key === "ArrowUp" ? "up" : "down");
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const rows = [...layerList.querySelectorAll<HTMLElement>(".layer-row")];
        const index = rows.indexOf(row);
        const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
        if (next) { next.tabIndex = 0; next.focus(); }
      }
    });
    row.addEventListener("dragstart", (event) => {
      dragLayerId = id;
      row.classList.add("is-dragging");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(id));
      }
    });
    row.addEventListener("dragend", () => {
      dragLayerId = null;
      clearDropMarks();
      suppressLayerClick = true;
      window.setTimeout(() => { suppressLayerClick = false; }, 80);
    });
    row.addEventListener("dragover", (event) => {
      if (dragLayerId === null || dragLayerId === id) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      const rect = row.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      row.classList.toggle("drop-before", !after);
      row.classList.toggle("drop-after", after);
    });
    row.addEventListener("dragleave", () => row.classList.remove("drop-before", "drop-after"));
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      if (dragLayerId === null) return;
      const rect = row.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      const moved = dragLayerId;
      dragLayerId = null;
      clearDropMarks();
      reorderLayer(moved, id, after);
    });
    layerList.append(row);
  }
  layerList.scrollTop = scroll;
  updateSelCount();
}

function layerOp(op: "up" | "down" | "dup" | "del"): void {
  const list = selectedShapes();
  if (!list.length) { setStatus("Select a layer first", "error"); return; }
  if (list.some((s) => s.locked)) { setStatus("A selected layer is locked", "error"); return; }
  if (op === "up" || op === "down") {
    if (!shiftSelected(op === "up" ? -1 : 1)) {
      setStatus(op === "up" ? "Layer is already at the top" : "Layer is already at the bottom", "error");
      return;
    }
  } else {
    pushHistory();
    if (op === "del") {
      for (const id of selected) forgetBlur(id);
      shapes = shapes.filter((s) => !selected.has(s.id));
      selected.clear();
      anchor = null;
    } else {
      const copies = list.map((s) => {
        const copy = structuredClone(s);
        copy.id = nextId++;
        copy.name = `${s.name} copy`;
        return copy;
      });
      shapes.push(...copies);
      selected.clear();
      for (const copy of copies) selected.add(copy.id);
      anchor = copies[0]?.id ?? null;
    }
  }
  renderLayers();
  syncInspector();
  render();
  updateHistoryButtons();
  setStatus(`Layer ${op === "dup" ? "duplicated" : op === "del" ? "deleted" : "moved"}`);
}

/* ---------- wiring ---------- */

function wire(): void {
  for (const button of toolButtons) button.addEventListener("click", () => {
    const v = button.dataset.tool; if (isTool(v)) setTool(v);
  });
  for (const tab of toolTabs) {
    tab.addEventListener("click", () => showToolPane(tab.dataset.pane === "effects" ? "effects" : "tools"));
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const next = tab.dataset.pane === "tools" ? "effects" : "tools";
      showToolPane(next);
      toolTabs.find((item) => item.dataset.pane === next)?.focus();
    });
  }
  strokeWell.addEventListener("click", () => openColorPicker("stroke", strokeWell));
  strokeHex.addEventListener("change", () => {
    const v = strokeHex.value.trim();
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) { rememberColor(v); applyStyleField("stroke", v); }
    else { setStatus("Enter a hex colour such as #c2402b", "error"); syncInspector(); }
  });
  eyedrop.addEventListener("click", () => { pickField = "stroke"; void pickFromScreen(); });
  fillWell.addEventListener("click", () => openColorPicker("fill", fillWell));
  fillHex.addEventListener("change", () => {
    const v = fillHex.value.trim().toLowerCase();
    if (v === "transparent" || v === "none" || v === "" || v === "mixed") applyStyleField("fill", null);
    else if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) { rememberColor(v); applyStyleField("fill", v); }
    else { setStatus("Enter 'transparent' or a hex colour", "error"); syncInspector(); }
  });
  fillClear.addEventListener("click", () => applyStyleField("fill", null));
  dimWell.addEventListener("click", () => openColorPicker("dimColor", dimWell));
  dimHex.addEventListener("change", () => {
    const v = dimHex.value.trim();
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) { rememberColor(v); applyStyleField("dimColor", v); }
    else { setStatus("Enter a hex dim colour such as #14100c", "error"); syncInspector(); }
  });
  fontBtn.addEventListener("click", () => { if (fontMenu.open) closeFontMenu(); else openFontMenu(); });
  fontSearch.addEventListener("input", () => renderFontOptions(fontSearch.value));
  // The font menu puts the caret in its search field, so the list keys live there and on the button.
  const fontKeys: MenuKeys = {
    open: openFontMenu,
    choose: chooseFontRow,
    peek: (row) => { const id = row.dataset.font; if (id) previewFont(id); },
  };
  fontBtn.addEventListener("keydown", (event) => menuKey(event, fontMenu, fontKeys));
  fontSearch.addEventListener("keydown", (event) => menuKey(event, fontMenu, fontKeys));
  bindSlider(widthRange, "width", (v) => v);
  bindSlider(opacity, "opacity", (v) => v / 100);
  bindSlider(dimRange, "dim", (v) => v / 100);
  bindSlider(headSize, "headSize", (v) => v);
  bindSlider(fontSize, "fontSize", (v) => v);
  bindSlider(shadowX, "shadowX", (v) => v);
  bindSlider(shadowY, "shadowY", (v) => v);
  bindSlider(shadowBlur, "shadowBlur", (v) => v);
  bindSlider(shadowOpacity, "shadowOpacity", (v) => v / 100);
  shadowOn.addEventListener("change", () => applyStyleField("shadowOn", shadowOn.checked));
  shadowWell.addEventListener("click", () => openColorPicker("shadowColor", shadowWell));
  shadowHex.addEventListener("change", () => {
    const v = shadowHex.value.trim();
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) { rememberColor(v); applyStyleField("shadowColor", v); }
    else { setStatus("Enter a hex shadow colour such as #2e2118", "error"); syncInspector(); }
  });
  oneShotBox.addEventListener("change", () => {
    oneShot = oneShotBox.checked;
    void chrome.storage.local.set({ annotateOneShot: oneShot }).catch(() => undefined);
  });
  mergeStrokesBox.addEventListener("change", () => {
    mergeStrokes = mergeStrokesBox.checked;
    void chrome.storage.local.set({ annotateMerge: mergeStrokes }).catch(() => undefined);
  });
  guidesBox.addEventListener("change", () => {
    guidesOn = guidesBox.checked;
    app.dataset.guides = guidesOn ? "on" : "off";
    hideGuides();
    if (guidesOn) drawRulers();
    void chrome.storage.local.set({ annotateGuides: guidesOn }).catch(() => undefined);
  });
  blendBtn.addEventListener("click", () => { if (blendMenu.open) closeBlend(); else openBlend(); });
  blendBtn.addEventListener("keydown", (event) => menuKey(event, blendMenu, {
    open: openBlend,
    choose: (row) => { const mode = row.dataset.blend as Blend | undefined; if (mode) chooseBlend(mode); },
    peek: (row) => { const mode = row.dataset.blend as Blend | undefined; if (mode) previewBlend(mode); },
  }));
  window.addEventListener("resize", placeOpenMenus);
  document.addEventListener("scroll", (event) => {
    const target = event.target;
    // Scrolling inside an open menu moves its own rows, not the menu.
    if (target instanceof Node && dropdowns.some((menu) => menu.panel.contains(target))) return;
    placeOpenMenus();
  }, true);
  document.addEventListener("pointerdown", (e) => {
    const target = e.target as HTMLElement;
    for (const menu of dropdowns) {
      if (menu.open && !menu.btn.contains(target) && !menu.panel.contains(target)) closeDropdown(menu);
    }
  });

  presetSave.addEventListener("click", savePreset);
  presetName.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    savePreset();
  });

  undoBtn.addEventListener("click", undo);
  redoBtn.addEventListener("click", redo);
  clearBtn.addEventListener("click", clearAll);
  saveBtn.addEventListener("click", primaryAction);
  previewBtn.addEventListener("click", () => { if (previewMenu.open) closePreview(); else openPreview(); });
  // Preview keeps the select's stepping on a closed trigger; the open list behaves like a listbox.
  previewBtn.addEventListener("keydown", (event) => menuKey(event, previewMenu, {
    open: openPreview,
    step: stepPreview,
    choose: (row) => { const choice = row.dataset.preview as PreviewChoice | undefined; if (choice) choosePreview(choice); },
  }));
  previewPercent.addEventListener("change", onPreviewChange);
  exportFormatSelect.addEventListener("change", () => {
    exportFormat = exportFormatSelect.value === "jpeg" ? "jpeg" : "png";
    exportQuality.hidden = exportFormat !== "jpeg";
  });
  exportQuality.addEventListener("input", () => {
    const value = Number(exportQuality.value);
    exportQualityValue = Number.isFinite(value) ? Math.min(100, Math.max(30, Math.round(value))) : 92;
  });
  layerUp.addEventListener("click", () => layerOp("up"));
  layerDown.addEventListener("click", () => layerOp("down"));
  layerDup.addEventListener("click", () => layerOp("dup"));
  layerDel.addEventListener("click", () => layerOp("del"));
  layerAll.addEventListener("click", selectAll);
  layerNone.addEventListener("click", deselectAll);
  layerInvert.addEventListener("click", invertSelection);

  zoomOut.addEventListener("click", () => zoomAt(1 / ZOOM_STEP));
  zoomIn.addEventListener("click", () => zoomAt(ZOOM_STEP));
  zoomFit.addEventListener("click", fitView);

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("dblclick", (event) => {
    if (tool !== "select" || textInput || !baseImage) return;
    const hit = hitTest(toCanvasPoint(event));
    if (hit?.kind === "text") { event.preventDefault(); selectOnly(hit.id); openTextEntry(hit.at, hit); }
  });
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  overlay.addEventListener("pointerdown", onHandleDown);
  overlay.addEventListener("pointermove", onHandleMove);
  overlay.addEventListener("pointerup", onHandleUp);
  overlay.addEventListener("pointercancel", onHandleUp);

  // Wheel over the image zooms at the pointer. It also covers trackpad pinch, which arrives as a
  // ctrl+wheel event with small deltas.
  stage.addEventListener("wheel", (event) => {
    if (tool === "select" && pickingColor) return;
    event.preventDefault();
    if (textInput) closeTextEntry(true, textInput.value);
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 100 : event.deltaY;
    const factor = clamp(Math.exp(-delta * 0.0015), 0.8, 1.25);
    zoomAt(factor, event.clientX, event.clientY);
  }, { passive: false });

  // Middle-button drag pans the zoomed capture without touching any mark.
  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    pan = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      left: stage.scrollLeft, top: stage.scrollTop,
    };
    app.classList.add("is-panning");
    try { stage.setPointerCapture(event.pointerId); } catch { /* best effort */ }
  });
  stage.addEventListener("pointermove", (event) => {
    if (!pan || event.pointerId !== pan.pointerId) return;
    stage.scrollLeft = pan.left - (event.clientX - pan.x);
    stage.scrollTop = pan.top - (event.clientY - pan.y);
  });
  const endPan = (event: PointerEvent): void => {
    if (!pan || event.pointerId !== pan.pointerId) return;
    try { stage.releasePointerCapture(event.pointerId); } catch { /* best effort */ }
    pan = null;
    app.classList.remove("is-panning");
  };
  stage.addEventListener("pointerup", endPan);
  stage.addEventListener("pointercancel", endPan);
  stage.addEventListener("auxclick", (event) => { if (event.button === 1) event.preventDefault(); });

  onResize(() => {
    // A preview is sized for the old stage; the new size shows the exact committed frame.
    stopBlurPreview();
    if (zoomMode === "fit") fitView(); else { updateOverlay(); drawRulers(); }
    placeToolThumb(false);
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    const typing = target?.closest<HTMLElement>("input, textarea, select, [contenteditable='true']");
    if (typing) {
      const typingKey = event.key.toLowerCase();
      const textarea = target?.closest("textarea");
      if ((event.ctrlKey || event.metaKey) && typingKey === "z" && !textarea) {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && typingKey === "s") { event.preventDefault(); primaryAction(); return; }
      if (event.key === "Escape") { cancelTx(); typing.blur(); }
      return;
    }
    const interactive = target?.closest<HTMLElement>("button, a, [role='button']");
    const key = event.key.toLowerCase();
    // Ctrl/Cmd+S saves (or copies) the same way Enter does, and never opens the browser's Save page.
    if ((event.ctrlKey || event.metaKey) && key === "s") { event.preventDefault(); primaryAction(); return; }
    if ((event.ctrlKey || event.metaKey) && key === "a") { event.preventDefault(); selectAll(); return; }
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault(); if (event.shiftKey) redo(); else undo(); return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "y") { event.preventDefault(); redo(); return; }
    if (event.key === "Escape") {
      cancelTx();
      for (const menu of dropdowns) closeDropdown(menu);
      pickingColor = false;
      eyedrop.setAttribute("aria-pressed", "false");
      setTool("select"); selectOnly(null);
      if (interactive) (target as HTMLElement).blur();
      return;
    }
    // Enter/Space on a real control belongs to that control (Save, a tool, a layer).
    if (interactive && (event.key === "Enter" || event.key === " ")) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      if (!selected.size) return;
      event.preventDefault(); layerOp("del"); return;
    }
    if (event.key === "Enter") { event.preventDefault(); primaryAction(); return; }
    if (!event.ctrlKey && !event.metaKey && key === "0") { event.preventDefault(); fitView(); return; }
    if (!event.ctrlKey && !event.metaKey && (key === "+" || key === "=")) { event.preventDefault(); zoomAt(ZOOM_STEP); return; }
    if (!event.ctrlKey && !event.metaKey && key === "-") { event.preventDefault(); zoomAt(1 / ZOOM_STEP); return; }
    if (!event.ctrlKey && !event.metaKey && /^[1-9]$/.test(key)) {
      const next = TOOLS[Number(key) - 1];
      if (next) setTool(next);
      return;
    }
    if (!event.ctrlKey && !event.metaKey && key === "t") { setTool("text"); return; }
    if (!event.ctrlKey && !event.metaKey && key === "e") { setTool("eraser"); return; }
  });
  window.addEventListener("pagehide", () => { if (imageUrl) URL.revokeObjectURL(imageUrl); });
}

/** Slider transaction: scrub previews, release commits once, Escape cancels, keyboard coalesces. */
function bindSlider(input: HTMLInputElement, field: StyleField, decode: (n: number) => Style[StyleField]): void {
  input.addEventListener("pointerdown", () => {
    beginTx(field);
    // Build the display-resolution dim preview on press, not on the first move, so the drag starts
    // smooth instead of paying the one-time setup on its first frame.
    if (field === "dim" || field === "dimTarget" || field === "dimColor") {
      const target = dimPreviewShape();
      if (target) {
        startDimPreview(target);
        renderDimPreview();
      }
    }
  });
  input.addEventListener("input", () => { previewValue(field, decode(Number(input.value))); });
  // Chrome fires change on every arrow press, which would commit (and repaint the whole capture)
  // per key; the keyboard path coalesces into one commit 350 ms after the last press instead.
  input.addEventListener("change", () => { if (!keyScrubbing) commitTx(); });
  input.addEventListener("keydown", (event) => {
    if (!/Arrow|Home|End|Page/.test(event.key)) return;
    keyScrubbing = true;
    if (!tx || tx.done) beginTx(field);
    window.clearTimeout(keyTimer);
    keyTimer = window.setTimeout(() => { keyScrubbing = false; commitTx(); }, 350);
  });
  input.addEventListener("keyup", () => { keyScrubbing = false; });
}

function syncToolTab(): void {
  const pane: ToolPane = tool === "blur" || tool === "pixelate" ? "effects" : "tools";
  for (const tab of toolTabs) {
    const on = tab.dataset.pane === pane;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  for (const panel of toolPanes) panel.hidden = panel.dataset.panePanel !== pane;
  placeToolThumb(false);
}
/** Moves the Tools/Effects plate under the selected tab, like the popup's segmented control. */
function placeToolThumb(animate: boolean): void {
  const active = toolTabs.find((tab) => tab.getAttribute("aria-selected") === "true");
  if (!active) return;
  toolTabsGroup.style.setProperty("--thumb-x", `${active.offsetLeft}px`);
  toolTabsGroup.style.setProperty("--thumb-w", `${active.offsetWidth}px`);
  if (animate) pulse(toolTabsGroup, "squish");
}
/** A tab shows its group and activates a tool from it when the current tool belongs elsewhere. */
function showToolPane(pane: ToolPane): void {
  const changed = !toolTabs.some((tab) => tab.dataset.pane === pane && tab.getAttribute("aria-selected") === "true");
  const inPane = pane === "effects" ? tool === "blur" || tool === "pixelate"
    : tool !== "blur" && tool !== "pixelate";
  if (!inPane) setTool(pane === "effects" ? "blur" : "select");
  else syncToolTab();
  placeToolThumb(changed);
}

function setTool(next: Tool): void {
  tool = next;
  app.dataset.tool = next;
  for (const button of toolButtons) button.setAttribute("aria-pressed", String(button.dataset.tool === next));
  pickingColor = false;
  eyedrop.setAttribute("aria-pressed", "false");
  if (next === "highlight" && toolDefaults.highlight.stroke.toLowerCase() === INK) {
    toolDefaults.highlight.stroke = HIGHLIGHT_COLOR;
    toolDefaults.highlight.opacity = HIGHLIGHT_ALPHA;
    toolDefaults.highlight.blend = "difference";
  }
  if (next !== "select") deselectAll();
  // A preview belongs to the gesture that started it; a new tool starts from the exact frame.
  stopBlurPreview();
  syncToolTab();
  syncInspector();
  updateOverlay();
  const activeButton = toolButtons.find((b) => b.dataset.tool === next);
  if (activeButton && document.documentElement.dataset.motion === "on") {
    activeButton.animate(
      [{ boxShadow: "0 0 0 var(--accent)" }, { boxShadow: "2px 2px 0 var(--accent)" }],
      { duration: 180, easing: "cubic-bezier(.16, 1, .3, 1)" },
    );
  }
}

/**
 * Asks before a picture above 16,384 px per side is decoded. The setting must be on, and then two
 * separate clicks are needed; Cancel closes the tab without decoding anything.
 */
function confirmLargeImage(width: number, height: number, allowed: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const size = `${width} × ${height} px`;
    largeGate.hidden = false;
    app.inert = true;
    const close = (proceed: boolean): void => {
      largeGate.hidden = true;
      app.inert = false;
      if (!proceed) window.close();
      resolve(proceed);
    };
    if (!allowed) {
      largeTitle.textContent = "Image too large for the editor";
      largeText.textContent = `This screenshot is ${size}. The editor is blocked above 16,384 px per side because it can be extremely slow and use a lot of memory. Save it as a file instead, or turn on Allow large editor images in Settings first.`;
      largeNext.hidden = true;
      largeCancel.textContent = "Close tab";
      largeCancel.onclick = () => window.close();
      largeCancel.focus();
      resolve(false);
      return;
    }
    largeCancel.onclick = () => close(false);
    let step = 1;
    largeTitle.textContent = "This image is very large";
    largeText.textContent = `This screenshot is ${size}. The editor is blocked above 16,384 px per side by default because decoding and repainting it can be extremely slow and use a lot of memory.`;
    largeNext.textContent = "Continue";
    largeCancel.textContent = "Cancel";
    largeNext.onclick = () => {
      if (step === 1) {
        step = 2;
        largeTitle.textContent = "Open the large editor anyway?";
        largeText.textContent = `The editor will try to decode and draw ${size}. This can freeze the tab or run out of memory. Close this tab now to stop.`;
        largeNext.textContent = "Open editor";
        largeNext.focus();
        return;
      }
      close(true);
    };
    largeNext.focus();
  });
}

async function init(): Promise<void> {
  buildSegments(); buildBlendList(); buildPreviewList();
  for (const range of [widthRange, opacity, dimRange, headSize, fontSize, shadowX, shadowY, shadowBlur, shadowOpacity, exportQuality]) enhanceRange(range);
  hydrateButtons(document);
  for (const b of [layerUp, layerDown, layerDup, layerDel, layerAll, layerNone, layerInvert, eyedrop]) hydrateButton(b);
  setTool("select");
  syncInspector();
  updateHistoryButtons();
  renderLayers();
  wire();
  let allowLargeEditor = false;
  try {
    const stored = await chrome.storage.local.get(["annotateOneShot", "annotateRecent", "annotateMerge", "annotateGuides", "largeEditor"]);
    allowLargeEditor = stored["largeEditor"] === true;
    oneShot = stored["annotateOneShot"] !== false;
    mergeStrokes = stored["annotateMerge"] !== false;
    guidesOn = stored["annotateGuides"] !== false;
    const saved = stored["annotateRecent"];
    recent = Array.isArray(saved)
      ? saved.filter((c): c is string => typeof c === "string" && /^#[0-9a-f]{6,8}$/i.test(c)).slice(0, 8)
      : [];
  } catch {
    oneShot = true;
    recent = [];
  }
  await loadPresets();
  syncInspector();
  oneShotBox.checked = oneShot;
  mergeStrokesBox.checked = mergeStrokes;
  guidesBox.checked = guidesOn;
  app.dataset.guides = guidesOn ? "on" : "off";
  await applyMotionPreference();
  await initExportChoice();

  let image: PendingImage | null = null;
  try { image = await readPendingImage("annotate"); } catch { image = null; }
  if (!image) {
    dims.textContent = "No image";
    setStatus("No image to annotate", "error");
    undoBtn.disabled = true; redoBtn.disabled = true; clearBtn.disabled = true; saveBtn.disabled = true;
    return;
  }
  pending = image;
  const info = await readImageInfoFromBlob(image.blob);
  if (info && isLargeEditorImage(info.width, info.height)) {
    const proceed = await confirmLargeImage(info.width, info.height, allowLargeEditor);
    if (!proceed) {
      dims.textContent = `${info.width} × ${info.height} px`;
      setStatus(allowLargeEditor ? "Large editor cancelled" : "Editor blocked for large image", "error");
      undoBtn.disabled = true; redoBtn.disabled = true; clearBtn.disabled = true; saveBtn.disabled = true;
      return;
    }
  }
  try {
    imageUrl = URL.createObjectURL(image.blob);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Image decode failed"));
      img.src = imageUrl!;
    });
    baseImage = img;
    await loadPreview();
    // Tens of megapixels repaint slowly at full resolution. Start at half when the saved choice is
    // full, so the editor opens quickly; the Preview control still changes it, and Save and Copy
    // always write every pixel.
    const reducedForSize = previewSetting.choice === "full"
      && img.naturalWidth * img.naturalHeight > AUTO_PREVIEW_PIXELS;
    if (reducedForSize) {
      previewSetting = { choice: "half", percent: previewSetting.percent };
      previewScale = previewScaleFor(previewSetting);
    }
    drawBase();
    syncPreviewControls();
    scaleDefaults();
    fitView();
    saveBtn.disabled = false;
    syncInspector();
    updateHistoryButtons();
    renderLayers();
    render();
    setStatus(reducedForSize ? `${previewSummary(previewSetting)} · Save writes ${imageW} × ${imageH} px` : "Ready");
    console.info(`Spectra Capture: annotation editor ready (${imageW} × ${imageH} px).`);
  } catch {
    setStatus("Could not open the image", "error");
    undoBtn.disabled = true; redoBtn.disabled = true; clearBtn.disabled = true; saveBtn.disabled = true;
  }
}

void init().catch((error: unknown) => {
  console.error("Spectra Capture: annotate page failed", error);
  setStatus("Something went wrong", "error");
});
