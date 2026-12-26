import type { TodoTimeBudget } from "./todo-time-budget";
import type { SmartFocusState } from "./smart-focus-policy";
import type { SmartFocusOverride } from "./smart-focus-rules";
import type { ResolvedSmartFocusStrategy } from "./smart-focus-catalog";

export type FocusMode = "classic" | "pomodoro" | "stopwatch";
export type FocusPhaseKind = "focus" | "short-break" | "long-break";
export interface FocusSource {
  kind: "todo" | "project" | "weekly-focus" | "free";
  /** Marks sessions started by the new Todo Workspace; settlement must never invoke legacy Todo writers. */
  owner?: "workspace-v1";
  todoId?: string;
  todoPath?: string;
  projectId?: string;
  /** Explicit metric owner; never retroactively inferred from a subject string. */
  metricId?: string;
  weekStart?: string;
  todoTitleSnapshot?: string;
  projectNameSnapshot?: string;
  estimatedMinutes?: number;
  /** Launch-only snapshot; the controller moves it to the active state, not history. */
  smartFocus?: SmartFocusOverride;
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
export type FocusJournalMode = "off" | "simple" | "segmented" | "detailed";
export interface FocusPause { start: number; end: number; }
export interface FocusInterruption extends FocusPause { reason: "disallowed" | "unknown"; }
export interface FocusSegment {
  kind: FocusPhaseKind;
  startedAt: number;
  endedAt: number;
  plannedSeconds: number | null;
  actualSeconds: number;
  pauses: FocusPause[];
}
/** Frozen only after a user or a confirmed automatic rule has approved the preview. */
export interface DiaryWriteRequest {
  version: 1;
  date: string;
  path: string;
  heading: string;
  entry: string;
  section?: number;
  /** Re-check the exact preview before the first write. An in-progress write has its own before/after record. */
  originalHash?: string;
  create?: boolean;
  templatePath?: string;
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
  /** Confirmed history and estimate captured at session start; old archives stay valid. */
  todoBudget?: TodoTimeBudget;
  effectiveFocusSeconds: number;
  breakSeconds: number;
  pausedSeconds: number;
  pauseCount: number;
  note: string;
  journalMode?: FocusJournalMode;
  interruptions?: FocusInterruption[];
  journal: {
    startLogged: boolean;
    /** True also for history-only sessions, to prevent legacy readers from replaying them. */
    endLogged: boolean;
    cleanupPending?: boolean;
    request?: DiaryWriteRequest;
    written?: boolean;
  };
}
export interface FocusPhase {
  kind: FocusPhaseKind;
  startedAt: number;
  plannedSeconds: number | null;
  pauses: FocusPause[];
  pausedAt: number | null;
  smart?: {state:SmartFocusState;graceMs:number};
  notified: boolean;
}
export interface ActiveFocusState {
  schemaVersion: 1;
  session: FocusSession;
  phase: FocusPhase | null;
  lastHeartbeatAt: number;
  recoveryRequired: boolean;
  /** Configured rules are scoped to this active session, never archived. */
  smartFocus?: { todo?: SmartFocusOverride; session?: SmartFocusOverride; resolved?: ResolvedSmartFocusStrategy };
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
