/**
 * Looks up a required element by id. A missing node throws with its id instead of failing later at
 * `null.textContent`, so a markup change shows up as one clear message in the console.
 */
export function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}
