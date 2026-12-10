/**
 * The countdown that closes a helper tab.
 *
 * The copy page used to close itself 2.5 s after it opened, and the annotation editor 2 s after a
 * copy or a save, so "Keep this tab open" could not be reached: the tab vanished first, and the
 * caret could land on a page that was already gone. A helper tab now closes only after a countdown
 * the user can see and stop: any click or key inside the page cancels it for good, and the "keep
 * open" checkbox is read once more at the very last moment, so a tick just in time always wins.
 *
 * The countdown is wall-clock time, not a count of timer ticks. A hidden tab's timers are throttled
 * (about once a second, then once a minute) and a frozen tab's fire not at all, so a tab left in the
 * background would otherwise wait for good and keep a whole renderer alive behind the user's back.
 */

/** Shorter than this and the countdown cannot be read, let alone stopped. */
export const CLOSE_COUNTDOWN_SECONDS = 8;
/** Four steps per second, so the shown number never lags the moment the tab closes. */
const TICK_MS = 250;

export interface CloseCountdown {
  /** Starts the countdown; calling it again restarts it from the top. */
  start(): void;
  /** Stops the countdown for good, for example because the page is being kept open. */
  cancel(): void;
}

export interface CountdownOptions {
  /** Called with the seconds left, every time that number changes. */
  tick(secondsLeft: number): void;
  /** Called once when the countdown stopped without closing the tab. */
  stay(): void;
  /** Read at the last moment, so a checkbox ticked just in time still keeps the tab. */
  keepOpen(): boolean;
  /** Countdown length in seconds; the default is the shortest that leaves time to react. */
  seconds?: number;
}

async function closeTab(): Promise<void> {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (typeof tab?.id === "number") await chrome.tabs.remove(tab.id);
  } catch {
    // The user closed the tab first; there is nothing left to do.
  }
}

/** Closes this tab after a visible countdown, unless the user keeps it or touches it. */
export function closeCountdown(options: CountdownOptions): CloseCountdown {
  const total = Math.max(1, Math.round(options.seconds ?? CLOSE_COUNTDOWN_SECONDS));
  let deadline = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let shown = -1;
  let stopped = false;

  function stop(): void {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    document.removeEventListener("pointerdown", cancel, true);
    document.removeEventListener("keydown", cancel, true);
    document.removeEventListener("visibilitychange", onVisibility);
  }

  function cancel(): void {
    if (stopped) return;
    stopped = true;
    stop();
    options.stay();
  }

  /** Closes the tab now, unless the box was ticked at the last moment. */
  function finish(): void {
    stop();
    if (options.keepOpen()) {
      stopped = true;
      options.stay();
      return;
    }
    void closeTab();
  }

  /** One look at the deadline; a throttled or frozen hidden tab still closes on time. */
  function tick(): void {
    if (stopped) return;
    const left = deadline - Date.now();
    if (left <= 0) {
      finish();
      return;
    }
    const seconds = Math.ceil(left / 1000);
    if (seconds === shown) return;
    shown = seconds;
    options.tick(seconds);
  }

  // A frozen or long-hidden tab can miss its deadline entirely; close it the moment it is looked
  // at again instead of leaving it open for good. Hiding never pauses the countdown itself.
  function onVisibility(): void {
    if (document.visibilityState === "visible") tick();
  }

  return {
    start(): void {
      if (stopped) return;
      deadline = Date.now() + total * 1000;
      shown = -1;
      tick();
      document.addEventListener("pointerdown", cancel, true);
      document.addEventListener("keydown", cancel, true);
      document.addEventListener("visibilitychange", onVisibility);
      if (timer === undefined) timer = setInterval(tick, TICK_MS);
    },
    cancel,
  };
}
