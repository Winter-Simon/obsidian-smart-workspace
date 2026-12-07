import type { ActiveFocusState, FocusSession } from "./types";
import { finishPhase } from "./time";
import { buildFocusStatisticsSummary, type FocusMainlineIdentity } from "./statistics";

export function matchesFocusMainline(session: FocusSession, mainline: FocusMainlineIdentity | null): boolean {
  if (!mainline || session.source.kind === "free") return false;
  return mainline.todoId ? session.source.todoId === mainline.todoId
    : Boolean(mainline.projectId && session.source.projectId === mainline.projectId);
}

/** Ephemeral projection only: history is never written or double-counted. */
export function executionTotals(history: readonly FocusSession[], active: ActiveFocusState | null, today: string, mainline: FocusMainlineIdentity | null, now = Date.now()) {
  const sessions = history.filter(s => s.status === "completed" && s.id !== active?.session.id);
  if (active) {
    const snapshot = structuredClone(active);
    finishPhase(snapshot, snapshot.recoveryRequired ? snapshot.lastHeartbeatAt : now);
    snapshot.session.status = "completed";
    sessions.push(snapshot.session);
  }
  const total = buildFocusStatisticsSummary(sessions, today);
  const main = buildFocusStatisticsSummary(sessions.filter(s => matchesFocusMainline(s, mainline)), today);
  // The synthetic running phase contributes time, never a completed round.
  if (active?.phase?.kind === "focus" && active.session.plan.mode === "pomodoro") {
    total.today.pomodoroRounds = Math.max(0, total.today.pomodoroRounds - 1);
    total.week.pomodoroRounds = Math.max(0, total.week.pomodoroRounds - 1);
    if (matchesFocusMainline(active.session, mainline)) main.today.pomodoroRounds = Math.max(0, main.today.pomodoroRounds - 1);
  }
  return { today: total.today, week: total.week, mainline: main.today };
}
