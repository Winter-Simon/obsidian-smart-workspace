import type { FocusSession } from "./types";
import { focusEffectiveSecondsForDate, buildFocusStatisticsSummary } from "./statistics";

export function focusTimeline(sessions: readonly FocusSession[], date?: string) {
  return sessions.filter(session => session.status === "completed")
    .map(session => ({ session, seconds: date ? focusEffectiveSecondsForDate(session, date) : session.effectiveFocusSeconds }))
    .filter(item => item.seconds > 0)
    .sort((a, b) => b.session.startedAt - a.session.startedAt);
}
export function projectFocusReport(sessions: readonly FocusSession[], projectId: string, today: string) {
  const attributed = sessions.filter(s => s.status === "completed" && Boolean(projectId) && s.source.projectId === projectId);
  return { summary: buildFocusStatisticsSummary(attributed, today), recent: focusTimeline(attributed).slice(0, 5) };
}
