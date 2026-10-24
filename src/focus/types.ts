export type FocusMode = "classic" | "pomodoro" | "stopwatch";
export type FocusPhaseKind = "focus" | "short-break" | "long-break";
export interface FocusSource {
  kind: "todo" | "project" | "weekly-focus" | "free";
  todoId?: string;
  todoPath?: string;
  projectId?: string;
  /** Explicit metric owner; never retroactively inferred from a subject string. */
  metricId?: string;
  weekStart?: string;
  todoTitleSnapshot?: string;
  projectNameSnapshot?: string;
  estimatedMinutes?: number;
  /** Resolved against the current diary when a linked todo session is saved. */
  todoCompletedAtEnd?: boolean;
}
export interface FocusPlan {
  mode: FocusMode;
  classicMinutes: number;
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  longBreakEvery: number;
  autoStartBreak: boolean;
  autoStartNextFocus: boolean;
}
export const DEFAULT_FOCUS_PLAN: FocusPlan = {
  mode: "classic", classicMinutes: 25, focusMinutes: 25, shortBreakMinutes: 5,
  longBreakMinutes: 15, longBreakEvery: 2, autoStartBreak: false, autoStartNextFocus: false
};
export interface FocusPause { start: number; end: number; }
export interface FocusSegment {
  kind: FocusPhaseKind;
  startedAt: number;
  endedAt: number;
  plannedSeconds: number | null;
  actualSeconds: number;
  pauses: FocusPause[];
}
export interface FocusSession {
  schemaVersion: 1;
  id: string;
  startedAt: number;
  endedAt: number | null;
  status: "active" | "completed" | "discarded";
  subject: string;
  source: FocusSource;
  plan: FocusPlan;
  segments: FocusSegment[];
  effectiveFocusSeconds: number;
  breakSeconds: number;
  pausedSeconds: number;
  pauseCount: number;
  note: string;
  journal: { startLogged: boolean; endLogged: boolean; cleanupPending?: boolean };
}
export interface FocusPhase {
  kind: FocusPhaseKind;
  startedAt: number;
  plannedSeconds: number | null;
  pauses: FocusPause[];
  pausedAt: number | null;
  notified: boolean;
}
export interface ActiveFocusState {
  schemaVersion: 1;
  session: FocusSession;
  phase: FocusPhase | null;
  lastHeartbeatAt: number;
  recoveryRequired: boolean;
  /** Next reminder thresholds, stored only in this device's active Focus record. */
  stopwatchReminders?: { nextStandSeconds?: number; nextRestSeconds?: number };
}
export type FocusRecoveryChoice = "count-gap" | "pause-gap" | "end-at-heartbeat" | "discard";

export function normalizeFocusPlan(input: Partial<FocusPlan>): FocusPlan {
  const minutes = (n: unknown, fallback: number) => typeof n === "number" && Number.isFinite(n) ? Math.max(1, Math.min(360, Math.round(n))) : fallback;
  return {
    mode: ["classic", "pomodoro", "stopwatch"].includes(input.mode ?? "") ? input.mode! : "classic",
    classicMinutes: minutes(input.classicMinutes, 25), focusMinutes: minutes(input.focusMinutes, 25),
    shortBreakMinutes: minutes(input.shortBreakMinutes, 5), longBreakMinutes: minutes(input.longBreakMinutes, 15),
    longBreakEvery: Math.min(12, minutes(input.longBreakEvery, 2)),
    autoStartBreak: input.autoStartBreak === true, autoStartNextFocus: input.autoStartNextFocus === true
  };
}
