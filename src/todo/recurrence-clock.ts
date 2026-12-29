import { todayDateOnly } from '../utils/date';

interface TodoRecurrenceClockOptions {
  runToday(): Promise<unknown>;
  onError(error: unknown): void;
  /** A host can arm midnight before a workspace has first opened. */
  checkOnStart?: boolean;
  now?: () => Date;
  schedule?: (callback: () => void, delay: number) => () => void;
}

/** Own one local-midnight timer. The host calls wake on foreground/first view
 * and dispose on unload. A delayed timer always checks the current day only. */
export function startTodoRecurrenceClock(options: TodoRecurrenceClockOptions) {
  const now = options.now ?? (() => new Date());
  const schedule = options.schedule ?? ((callback, delay) => {
    const timer = window.setTimeout(callback, delay);
    return () => window.clearTimeout(timer);
  });
  let cancelTimer: (() => void) | undefined;
  let closed = false;
  let verifiedDay: string | undefined;
  let running: Promise<void> | undefined;

  function arm(): void {
    cancelTimer?.(); cancelTimer = undefined;
    if (closed) return;
    const current = now(), next = new Date(current.getTime());
    next.setHours(24, 0, 0, 0); // Local calendar midnight, including offset changes.
    cancelTimer = schedule(() => { cancelTimer = undefined; void wake(); }, Math.max(1, next.getTime() - current.getTime()));
  }

  function wake(): Promise<void> {
    if (closed) return Promise.resolve();
    if (running) return running;
    if (todayDateOnly(now()) === verifiedDay) { arm(); return Promise.resolve(); }
    running = Promise.resolve().then(async () => {
      while (!closed) {
        const day = todayDateOnly(now());
        if (day === verifiedDay) break;
        try {
          // A passive receiving device has not checked the day yet.
          if (await options.runToday() === false) break;
          verifiedDay = day;
        }
        catch (error) { if (!closed) options.onError(error); }
        // Don't loop on a same-day failure; the next foreground wake can retry.
        if (todayDateOnly(now()) === day) break;
      }
    }).finally(() => { running = undefined; arm(); });
    return running;
  }

  if (options.checkOnStart === false) arm(); else void wake();
  return { wake, dispose() { closed = true; cancelTimer?.(); cancelTimer = undefined; } };
}
