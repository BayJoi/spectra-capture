import { en } from "../i18n/en";
import type { LogEntry, LogLevel } from "../shared/types";
import { pulse } from "./motion";

export interface ConsoleHandlers {
  onClear(): void;
  onCopy(text: string): void;
}

const TAG: Record<LogLevel, string> = { info: "INFO", progress: "STEP", success: "DONE", warn: "WARN", error: "ERROR" };
const clock = (time: number): string => new Date(time).toTimeString().slice(0, 8);

/**
 * The Console page. It lists every step and problem. Text is set with textContent, so a log
 * message can never inject markup. The badge on the tab counts warnings and errors.
 */
export class ConsolePanel {
  private readonly list: HTMLOListElement;
  private readonly empty: HTMLElement;
  private entries: LogEntry[] = [];
  private attention = 0;

  constructor(
    root: HTMLElement,
    private readonly badge: HTMLElement,
    handlers: ConsoleHandlers,
  ) {
    this.list = root.querySelector<HTMLOListElement>("#log")!;
    this.empty = root.querySelector<HTMLElement>("#log-empty")!;
    root.querySelector<HTMLButtonElement>("#log-clear")!.addEventListener("click", () => handlers.onClear());
    root.querySelector<HTMLButtonElement>("#log-copy")!.addEventListener("click", () => {
      const lines = this.entries.map((e) => {
        const count = e.count && e.count > 1 ? ` (${en.ui.repeated(e.count)})` : "";
        return `${clock(e.time)} ${TAG[e.level]} ${e.message}${count}`;
      });
      handlers.onCopy(lines.join("\n"));
    });
  }

  /** The row's signature: a folded repeat keeps its id but changes its count. */
  private key(entry: LogEntry): string {
    return `${entry.id}#${entry.count ?? 1}`;
  }

  private row(entry: LogEntry): HTMLLIElement {
    const item = document.createElement("li");
    item.className = `log-row level-${entry.level}`;
    item.dataset.id = entry.id;
    item.dataset.key = this.key(entry);
    const time = document.createElement("time");
    time.textContent = clock(entry.time);
    const tag = document.createElement("span");
    tag.className = "log-tag";
    tag.textContent = TAG[entry.level];
    const text = document.createElement("span");
    text.className = "log-text";
    text.textContent = entry.message;
    item.append(time, tag, text);
    if (entry.count && entry.count > 1) {
      const count = document.createElement("span");
      count.className = "log-count";
      count.textContent = en.ui.repeated(entry.count);
      count.title = en.ui.repeatHint(entry.count);
      item.append(count);
    }
    return item;
  }

  /** New entries are appended. The list is rebuilt only when it is not a simple extension. */
  render(entries: LogEntry[]): void {
    this.entries = entries;
    // A folded repeat keeps the row's place but changes its id and its count, so the row
    // signature includes both; otherwise a changed count would be skipped as an append.
    const rendered = Array.from(this.list.children, (li) => (li as HTMLElement).dataset.key ?? "");
    const isAppend = rendered.every((key, i) => entries[i] !== undefined && this.key(entries[i]!) === key);
    if (!isAppend) this.list.replaceChildren();
    for (const entry of entries.slice(isAppend ? rendered.length : 0)) this.list.append(this.row(entry));

    this.empty.hidden = entries.length > 0;
    const attention = entries.filter((e) => e.level === "warn" || e.level === "error").length;
    this.badge.hidden = attention === 0;
    this.badge.textContent = String(attention);
    this.badge.classList.toggle("has-error", entries.some((e) => e.level === "error"));
    if (attention > this.attention) pulse(this.badge, "bump");
    this.attention = attention;
    this.list.scrollTop = this.list.scrollHeight;
  }
}
