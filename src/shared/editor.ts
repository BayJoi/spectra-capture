/**
 * The annotation editor keeps the whole picture in memory as one canvas. Above this side length
 * that is very slow and can run out of memory, so Annotate is skipped (and the picture is saved
 * normally) unless `largeEditor` is on. When it is on, the editor asks twice before it decodes.
 */
export const EDITOR_LARGE_SIDE = 16_384;

/** True when either side is above the safe editor limit. */
export function isLargeEditorImage(width: number, height: number): boolean {
  return width > EDITOR_LARGE_SIDE || height > EDITOR_LARGE_SIDE;
}
