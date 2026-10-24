import type { DailyCloseSnapshot } from "./daily-sidecar";
import type { WeeklyPlan } from "./weekly-focus";

export interface WeeklyFeedbackSource {
  date: string;
  closeSnapshot?: DailyCloseSnapshot;
}

export interface WeeklyExecutionFeedback {
  date: string;
  projectId: string;
  text: string;
  kind: "result" | "completed" | "progress";
  nextAction?: string;
}

/**
 * Read-only projection from immutable Daily close history into one existing Weekly plan.
 * WeeklyFocusStore remains the live owner of commitments; this helper never mutates either source.
 */
export function buildWeeklyFeedbackProjection(plan: WeeklyPlan, sources: readonly WeeklyFeedbackSource[]): Map<string, WeeklyExecutionFeedback[]> {
  const result = new Map<string, WeeklyExecutionFeedback[]>();
  const weekEnd = shiftDateOnly(plan.weekStart, 6);
  if (!weekEnd) return result;
  const entries = new Map(plan.entries.map((entry) => [entry.projectId, entry]));

  for (const source of sources) {
    if (source.date < plan.weekStart || source.date > weekEnd) continue;
    const snapshot = source.closeSnapshot;
    const mainline = snapshot?.mainline;
    const projectId = mainline?.projectId;
    if (!snapshot || !mainline || !projectId) continue;
    const entry = entries.get(projectId);
    if (!entry || !belongsToCommitment(entry.createdAt, snapshot.closedAt, mainline.weeklyOutcome)) continue;

    const resultNote = snapshot.resultNote?.trim();
    const feedback: WeeklyExecutionFeedback = {
      date: source.date,
      projectId,
      text: resultNote || `${mainline.completed ? "完成" : "推进"} · ${mainline.title}`,
      kind: resultNote ? "result" : mainline.completed ? "completed" : "progress",
      ...(snapshot.nextAction?.projectId === projectId && snapshot.nextAction.title.trim()
        ? { nextAction: snapshot.nextAction.title.trim() }
        : {})
    };
    const items = result.get(projectId) ?? [];
    items.push(feedback);
    result.set(projectId, items);
  }

  result.forEach((items) => items.sort((a, b) => a.date.localeCompare(b.date)));
  return result;
}

function shiftDateOnly(value: string, delta: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  date.setUTCDate(date.getUTCDate() + delta);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function belongsToCommitment(createdAt: string, closedAt: string, weeklyOutcome?: string): boolean {
  if (weeklyOutcome?.trim()) return true;
  const created = timestampValue(createdAt);
  const closed = timestampValue(closedAt);
  return created !== null && closed !== null && created <= closed;
}

function timestampValue(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}
