/**
 * Applies the saved motion preference and the system setting to the page's `data-motion` flag.
 * The copy page and the annotation editor each kept their own copy of this rule; the help page
 * uses the popup's motion module instead, because it animates differently.
 */
export async function applyMotionPreference(): Promise<void> {
  let motionOn = true;
  try {
    const stored = await chrome.storage.local.get("prefs");
    motionOn = (stored["prefs"] as Record<string, unknown> | undefined)?.["motion"] !== false;
  } catch {
    // Defaults are already applied in the markup.
  }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.documentElement.dataset.motion = motionOn && !reduced ? "on" : "off";
}
