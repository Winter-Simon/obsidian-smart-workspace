import { buildFocusStatisticsSummary, focusEffectiveSecondsForDate } from "./statistics";
import type { FocusSession } from "./types";

export interface TodayFocusMainlineIdentity {
  projectId?: string;
  todoId?: string;
}

export interface TodayFocusContext {
  effectiveSeconds: number;
  sessionCount: number;
  deepBlockCount: number;
  latestMainlineNote: string;
}

export function buildTodayFocusContext(
  sessions: readonly FocusSession[],
  today: string,
  mainline: TodayFocusMainlineIdentity | null
): TodayFocusContext {
  const completed = sessions.filter((session) => session.status === "completed");
  const todaySummary = buildFocusStatisticsSummary(completed, today).today;
  const deepBlockCount = completed.filter((session) => focusEffectiveSecondsForDate(session, today) >= 3600).length;
  const latestMainline = mainline
    ? completed
      .filter((session) => session.note.trim() && focusSessionMatchesMainline(session, mainline))
      .sort((left, right) => (right.endedAt ?? right.startedAt) - (left.endedAt ?? left.startedAt))[0]
    : undefined;
  return {
    effectiveSeconds: todaySummary.effectiveSeconds,
    sessionCount: todaySummary.sessionCount,
    deepBlockCount,
    latestMainlineNote: latestMainline?.note.trim() ?? ""
  };
}

function focusSessionMatchesMainline(session: FocusSession, mainline: TodayFocusMainlineIdentity): boolean {
  if (mainline.projectId && session.source.projectId === mainline.projectId) return true;
  return Boolean(mainline.todoId && session.source.todoId === mainline.todoId);
}
