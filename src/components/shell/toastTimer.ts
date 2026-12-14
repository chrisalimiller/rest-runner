/** Smallest time a toast keeps after a pause, so it never vanishes the instant the cursor leaves. */
export const TOAST_MIN_GRACE_MS = 250;

/** Time left after `elapsed` ms of a running countdown, never below the grace period. */
export function nextRemainingMs(remaining: number, elapsed: number, minGrace = TOAST_MIN_GRACE_MS): number {
  return Math.max(minGrace, remaining - Math.max(0, elapsed));
}

/** A pausable countdown. Pure apart from the injected clock and timer functions. */
export interface ToastTimer {
  start: () => void;
  pause: () => void;
  stop: () => void;
  remaining: () => number;
}

export function createToastTimer(
  total: number,
  onElapsed: () => void,
  now: () => number = Date.now,
  schedule: (fn: () => void, ms: number) => unknown = setTimeout,
  cancel: (handle: unknown) => void = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
): ToastTimer {
  let remaining = total;
  let startedAt = 0;
  let handle: unknown = null;
  let running = false;

  const stop = () => {
    if (handle !== null) cancel(handle);
    handle = null;
    running = false;
  };

  return {
    start() {
      if (running) return;
      running = true;
      startedAt = now();
      handle = schedule(() => {
        handle = null;
        running = false;
        onElapsed();
      }, remaining);
    },
    pause() {
      if (!running) return;
      remaining = nextRemainingMs(remaining, now() - startedAt);
      stop();
    },
    stop,
    remaining: () => remaining,
  };
}
