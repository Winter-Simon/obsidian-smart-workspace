import type { DailyCloseSnapshot } from "./daily-sidecar";
import type { WeeklyFocusState, WeeklyPlan } from "./weekly-focus";
import { addDateOnlyDays, startOfDateOnlyWeek } from "../utils/date";

export interface ProjectExecutionHistorySource {
  date: string;
  closeSnapshot?: DailyCloseSnapshot;
}

export interface ProjectExecutionDay {
  date: string;
  text: string;
  kind: "result" | "completed" | "progress";
  nextAction?: string;
}

export interface ProjectExecutionWeek {
  weekStart: string;
  weekEnd: string;
  outcome?: string;
  state?: WeeklyFocusState;
  settledAt?: string;
  carriedFromWeek?: string;
  carriedToWeek?: string;
  days: ProjectExecutionDay[];
}

/**
 * Read-only project history projection. Daily / Weekly remain the only fact owners.
 * A missing Weekly commitment never hides a real project Daily Snapshot.
 */
export function buildProjectExecutionHistory(
  projectId: string,
  plans: readonly WeeklyPlan[],
  sources: readonly ProjectExecutionHistorySource[]
): ProjectExecutionWeek[] {
  const groups = new Map<string, ProjectExecutionWeek>();

  for (const plan of plans) {
    const entry = plan.entries.find((item) => item.projectId === projectId);
    if (!entry) continue;
    const group = ensureWeek(groups, plan.weekStart);
    if (!group) continue;
    group.outcome = entry.outcome;
    group.state = entry.state;
    if (entry.settledAt) group.settledAt = entry.settledAt;
    if (entry.carriedFromWeek) group.carriedFromWeek = entry.carriedFromWeek;
    if (entry.carriedToWeek) group.carriedToWeek = entry.carriedToWeek;
  }

  const orderedSources = [...sources].sort((a, b) => a.date.localeCompare(b.date));
  for (const source of orderedSources) {
    const snapshot = source.closeSnapshot;
    const mainline = snapshot?.mainline;
    if (!snapshot || mainline?.projectId !== projectId) continue;
    const weekStart = startOfDateOnlyWeek(source.date);
    if (!weekStart) continue;
    const group = ensureWeek(groups, weekStart);
    if (!group) continue;

    const resultNote = snapshot.resultNote?.trim();
    group.days.push({
      date: source.date,
      text: resultNote || `${mainline.completed ? "完成" : "推进"} · ${mainline.title}`,
      kind: resultNote ? "result" : mainline.completed ? "completed" : "progress",
      ...(snapshot.nextAction?.projectId === projectId && snapshot.nextAction.title.trim()
        ? { nextAction: snapshot.nextAction.title.trim() }
        : {})
    });

    const historicalOutcome = mainline.weeklyOutcome?.trim();
    if (!group.outcome && historicalOutcome) group.outcome = historicalOutcome;
  }

  return [...groups.values()]
    .map((group) => ({ ...group, days: [...group.days].sort((a, b) => a.date.localeCompare(b.date)) }))
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart));
}

function ensureWeek(groups: Map<string, ProjectExecutionWeek>, weekStart: string): ProjectExecutionWeek | null {
  const weekEnd = addDateOnlyDays(weekStart, 6);
  if (!weekEnd) return null;
  let group = groups.get(weekStart);
  if (!group) {
    group = { weekStart, weekEnd, days: [] };
    groups.set(weekStart, group);
  }
  return group;
}
