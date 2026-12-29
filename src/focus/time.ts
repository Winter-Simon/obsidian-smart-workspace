import { focusTimeSegments } from './history-time';
import { t } from '../i18n/messages';
import type { ActiveFocusState, FocusPhase, FocusPhaseKind, FocusPlan, FocusSession } from "./types";
import { closeSmartPhase, phasePauseIntervals } from "./smart-focus-clock";

export function phaseSeconds(phase: FocusPhase, now: number): number {
  const end = Math.max(phase.startedAt, now);
  const paused = phasePauseIntervals(phase,end).reduce((sum,p)=>sum+p.end-p.start,0);
  return Math.max(0, (end - phase.startedAt - paused) / 1000);
}
export function newFocusPhase(plan: FocusPlan, kind: FocusPhaseKind, now: number): FocusPhase {
  const minutes = kind === "short-break" ? plan.shortBreakMinutes : kind === "long-break" ? plan.longBreakMinutes : plan.mode === "classic" ? plan.classicMinutes : plan.focusMinutes;
  return { kind, startedAt: now, plannedSeconds: kind === "focus" && plan.mode === "stopwatch" ? null : minutes * 60, pauses: [], pausedAt: null, notified: false };
}
export function finishPhase(active: ActiveFocusState, now: number): void {
  const phase = active.phase;
  if (!phase) return;
  const end = Math.max(phase.startedAt, now);
  closeSmartPhase(active,end);
  phase.pauses = phasePauseIntervals(phase,end);
  const pausedMs = phase.pauses.reduce((sum, p) => sum + p.end - p.start, 0);
  const actualSeconds = Math.max(0, (end - phase.startedAt - pausedMs) / 1000);
  active.session.segments.push({ kind: phase.kind, startedAt: phase.startedAt, endedAt: end, plannedSeconds: phase.plannedSeconds, actualSeconds, pauses: phase.pauses });
  active.session.pausedSeconds += pausedMs / 1000;
  if (phase.kind === "focus") active.session.effectiveFocusSeconds += actualSeconds;
  else active.session.breakSeconds += actualSeconds;
  active.phase = null;
}
export function nextBreak(active: ActiveFocusState): FocusPhaseKind {
  const count = active.session.segments.filter(segment => segment.kind === "focus").length;
  return active.session.plan.mode === "pomodoro" && count % active.session.plan.longBreakEvery === 0 ? "long-break" : "short-break";
}
export function focusRoundNumber(active: ActiveFocusState | null): number | null {
  if (!active || active.session.plan.mode !== "pomodoro") return null;
  const completedFocusRounds = active.session.segments.filter(segment => segment.kind === "focus").length;
  if (active.phase?.kind === "focus") return completedFocusRounds + 1;
  if (active.phase?.kind === "short-break" || active.phase?.kind === "long-break") return Math.max(1, completedFocusRounds);
  return active.session.endedAt === null ? completedFocusRounds + 1 : Math.max(1, completedFocusRounds);
}
export function effectiveSeconds(active: ActiveFocusState, now: number): number {
  return active.session.effectiveFocusSeconds + (active.phase?.kind === "focus" ? phaseSeconds(active.phase, active.recoveryRequired ? active.lastHeartbeatAt : now) : 0);
}
export function focusClock(active: ActiveFocusState, now: number): string {
  if (active.recoveryRequired) return t('focus.recovering');
  const clock = focusTimerDigits(active, now);
  return clock && active.phase?.kind !== 'focus' ? t('focus.rest') + ' · ' + clock : clock;
}

/** A suspended session displays its last confirmed time, never the sleep interval. */
export function focusTimerDigits(active: ActiveFocusState, now: number): string {
  const phase = active.phase;
  if (active.recoveryRequired) now = active.lastHeartbeatAt;
  if (!phase) return "";
  const elapsed = phaseSeconds(phase, now);
  // Keep stopwatch time cumulative when resuming focus after a voluntary break.
  const delta = phase.plannedSeconds === null && active.session.plan.mode === "stopwatch" ? effectiveSeconds(active, now) : phase.plannedSeconds === null ? elapsed : phase.plannedSeconds - elapsed;
  const seconds = Math.floor(Math.abs(delta));
  const clock = `${delta < 0 ? "+" : ""}${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return clock;
}

/** Allocate actual focus intervals, excluding each pause, across local midnight boundaries. */
export function focusDailySeconds(sessions: FocusSession[]): Map<string, number> {
  const days = new Map<string, number>();
  const addInterval = (start: number, end: number) => {
    while (start < end) {
      const date = new Date(start);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
      const limit = Math.min(next, end);
      days.set(key, (days.get(key) ?? 0) + (limit - start) / 1000);
      start = limit;
    }
  };
  for (const session of sessions) for (const segment of focusTimeSegments(session).filter(s => s.kind === "focus")) {
    let cursor = segment.startedAt;
    for (const pause of [...segment.pauses].sort((a, b) => a.start - b.start)) {
      addInterval(cursor, Math.min(pause.start, segment.endedAt));
      cursor = Math.max(cursor, pause.end);
    }
    addInterval(cursor, segment.endedAt);
  }
  return days;
}
