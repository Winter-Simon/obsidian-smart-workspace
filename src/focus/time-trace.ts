/** Stopwatch visual history: each complete cell is ten effective focus minutes. */
export const TRACE_CELL_SECONDS = 600;
export interface StopwatchTrace { completed: number; partial: number; slots: number[]; }
export function stopwatchTrace(effectiveFocusSeconds: number): StopwatchTrace {
  const seconds = Number.isFinite(effectiveFocusSeconds) ? Math.max(0, effectiveFocusSeconds) : 0;
  const completed = Math.floor(seconds / TRACE_CELL_SECONDS);
  const partial = (seconds % TRACE_CELL_SECONDS) / TRACE_CELL_SECONDS;
  // At boundaries all four previous cells are filled; immediately after one
  // moves out of view and the next cell starts growing. History never resets.
  const first = Math.max(0, completed - (partial > 0 ? 3 : 4));
  const slots = Array.from({ length: 4 }, (_, i) => {
    const cell = first + i;
    return cell < completed ? 1 : cell === completed ? partial : 0;
  });
  return { completed, partial, slots };
}

export type StopwatchReminderKind = "stand" | "rest";
export interface StopwatchReminderState {
  nextStandSeconds?: number;
  nextRestSeconds?: number;
}
/** Prefer rest on simultaneous thresholds and do not spam missed intervals. */
export function dueStopwatchReminder(
  seconds: number,
  state: StopwatchReminderState | undefined,
  standMinutes: number,
  restMinutes: number
): StopwatchReminderKind | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const standDue = standMinutes > 0 && seconds >= (state?.nextStandSeconds ?? standMinutes * 60);
  const restDue = restMinutes > 0 && seconds >= (state?.nextRestSeconds ?? restMinutes * 60);
  return restDue ? "rest" : standDue ? "stand" : null;
}
