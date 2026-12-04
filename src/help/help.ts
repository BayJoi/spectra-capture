import { chromeKv } from "../shared/kv";
import { loadPrefs } from "../settings/settings-store";
import { setMotion } from "../popup/motion";
import { hydrateButtons } from "../ui/button";
import { enrichMotion } from "../ui/motion-extra";

/** Guide behaviour: scroll reveals, table of contents, reading bar. */

const local = chromeKv(chrome.storage.local as chrome.storage.StorageArea);
const readingBar = document.getElementById("reading-bar") as HTMLElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

function setupToc(): void {
  const links = new Map<string, HTMLAnchorElement>();
  document.querySelectorAll<HTMLAnchorElement>(".toc a").forEach((link) => links.set(link.hash.slice(1), link));
  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting);
      if (!visible.length) return;
      // Choose the section nearest the reading line rather than the last event delivered — several
      // entries can arrive together, and iterating them left a stale item when scrolling back up.
      const line = window.innerHeight * 0.35;
      const current = visible.reduce((best, entry) =>
        Math.abs(entry.boundingClientRect.top - line) < Math.abs(best.boundingClientRect.top - line)
          ? entry
          : best,
      );
      links.forEach((link) => link.removeAttribute("aria-current"));
      links.get(current.target.id)?.setAttribute("aria-current", "true");
    },
    { rootMargin: "-35% 0px -55% 0px" },
  );
  document.querySelectorAll<HTMLElement>("section.guide").forEach((section) => observer.observe(section));
}

function setupReadingBar(): void {
  let frame = 0;
  const update = (): void => {
    frame = 0;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = max > 0 ? window.scrollY / max : 0;
    readingBar.style.transform = `scaleX(${Math.min(1, Math.max(0, ratio))})`;
  };
  // One write per frame instead of one per scroll event.
  window.addEventListener("scroll", () => {
    if (!frame) frame = requestAnimationFrame(update);
  }, { passive: true });
  update();
}

async function boot(): Promise<void> {
  const prefs = await loadPrefs(local);
  const motionOn = prefs.motion && !reduced;
  setMotion(motionOn);
  hydrateButtons(document);
  enrichMotion(document);
  setupToc();
  setupReadingBar();
}

void boot();
