import { focusTimeSegments } from "../focus/history-time";
import type { FocusSession } from "../focus/types";
import { formatDate } from "../utils/date";
import type { NumericMetricDefinition, NumericMetricRecord } from "./project-metrics";

/** Focus is the only owner of automatic time. Project records are read-only projections. */
export function focusMetricUnitSeconds(unit: string): number | null {
  switch (unit.trim().toLocaleLowerCase()) {
    case "h":
    case "hour":
    case "hours":
    case "小时": return 3600;
    case "min":
    case "minute":
    case "minutes":
    case "分钟": return 60;
    default: return null;
  }
}

export function eligibleFocusMetric(metric: NumericMetricDefinition): boolean {
  return metric.focusAutoTrack === true
    && metric.dataKind === "record"
    && metric.aggregate === "sum"
    && metric.window.kind === "all-history"
    && metric.comparator === ">="
    && metric.sustain === 1
    && focusMetricUnitSeconds(metric.unit) !== null;
}

/** Avoid silently attributing a project session when several metrics could own it. */
export function uniqueFocusMetricId(metrics: readonly NumericMetricDefinition[]): string | undefined {
  const linked = metrics.filter(eligibleFocusMetric);
  return linked.length === 1 ? linked[0].id : undefined;
}
/** An action with an explicit eligible time metric already identifies its owner.
 * Untyped project actions can be auto-bound only when the project has one owner. */
export function focusMetricForProjectAction(
  metrics: readonly NumericMetricDefinition[],
  action: { kind: string; metricId?: string }
): string | undefined {
  if (action.metricId
    && metrics.some(metric => metric.id === action.metricId && eligibleFocusMetric(metric))) return action.metricId;
  return uniqueFocusMetricId(metrics);
}


type Interval = { start: number; end: number };
function validInterval(start: number, end: number): boolean {
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}
function mergeSeconds(intervals: Interval[]): number {
  let total = 0;
  let endOfLast = -Infinity;
  for (const part of intervals.sort((a, b) => a.start - b.start || a.end - b.end)) {
    total += Math.max(0, part.end - Math.max(part.start, endOfLast));
    endOfLast = Math.max(endOfLast, part.end);
  }
  return total / 1000;
}

/**
 * Reconstruct time from committed focus-phase intervals, removing pauses.
 * Active, discarded, deleted, unbound and sub-minute sessions cannot contribute.
 * Overlaps across devices are unioned so one person-time interval is never billed twice.
 */
export function linkedFocusMetricRecords(
  projectId: string,
  metrics: readonly NumericMetricDefinition[],
  sessions: readonly FocusSession[]
): NumericMetricRecord[] {
  const eligible = new Map(metrics.filter(eligibleFocusMetric).map(metric => [metric.id, metric]));
  if (!eligible.size) return [];
  const byId = new Map<string, FocusSession>();
  for (const session of sessions) if (session.id) byId.set(session.id, session);
  const daily = new Map<string, Interval[]>();
  const sessionCount = new Map<string, Set<string>>();
  for (const session of byId.values()) {
    const metricId = session.source.metricId;
    if (session.status !== "completed" || session.endedAt === null
      || session.effectiveFocusSeconds < 60
      || session.source.projectId !== projectId
      || !metricId || !eligible.has(metricId)) continue;
    for (const segment of focusTimeSegments(session)) {
      if (segment.kind !== "focus" || !validInterval(segment.startedAt, segment.endedAt)) continue;
      let cursor = segment.startedAt;
      const pauses = [...segment.pauses].sort((a, b) => a.start - b.start);
      const active: Interval[] = [];
      for (const pause of pauses) {
        const pauseStart = Math.max(segment.startedAt, Math.min(segment.endedAt, pause.start));
        const pauseEnd = Math.max(pauseStart, Math.min(segment.endedAt, pause.end));
        if (pauseStart > cursor) active.push({ start: cursor, end: pauseStart });
        cursor = Math.max(cursor, pauseEnd);
      }
      if (cursor < segment.endedAt) active.push({ start: cursor, end: segment.endedAt });
      for (const interval of active) {
        let from = interval.start;
        while (from < interval.end) {
          const date = new Date(from);
          const dateOnly = formatDate(date);
          const nextMidnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
          const end = Math.min(interval.end, nextMidnight);
          const key = metricId + "|" + dateOnly;
          if (!daily.has(key)) daily.set(key, []);
          daily.get(key)!.push({ start: from, end });
          if (!sessionCount.has(key)) sessionCount.set(key, new Set());
          sessionCount.get(key)!.add(session.id);
          from = end;
        }
      }
    }
  }
  const records: NumericMetricRecord[] = [];
  for (const [key, intervals] of daily) {
    const divider = key.lastIndexOf("|");
    const metricId = key.slice(0, divider);
    const date = key.slice(divider + 1);
    const unit = focusMetricUnitSeconds(eligible.get(metricId)!.unit)!;
    records.push({
      metricId, date, value: mergeSeconds(intervals) / unit,
      note: "Focus 自动 · " + (sessionCount.get(key)?.size ?? 0) + " 次会话",
      line: -1
    });
  }
  return records.sort((a, b) => a.date.localeCompare(b.date) || a.metricId.localeCompare(b.metricId));
}

/**
 * Project workspaces contain many projects but share one Focus archive.
 * Normalize session identity globally, partition once, and project only
 * time-enabled owners rather than scanning all history for every project.
 */
export function linkedFocusMetricRecordsByProject(
  projects: readonly { stableId: string; metrics: readonly NumericMetricDefinition[] }[],
  sessions: readonly FocusSession[]
): Map<string, NumericMetricRecord[]> {
  const allowed = new Set(projects.filter(project => project.metrics.some(eligibleFocusMetric)).map(project => project.stableId));
  if (!allowed.size) return new Map();
  const latestById = new Map<string, FocusSession>();
  for (const session of sessions) if (session.id) latestById.set(session.id, session);
  const perProject = new Map<string, FocusSession[]>();
  for (const session of latestById.values()) {
    const projectId = session.source.projectId;
    if (!projectId || !allowed.has(projectId) || !session.source.metricId) continue;
    let partition = perProject.get(projectId);
    if (!partition) { partition = []; perProject.set(projectId, partition); }
    partition.push(session);
  }
  const output = new Map<string, NumericMetricRecord[]>();
  for (const project of projects) {
    if (!allowed.has(project.stableId)) continue;
    const records = linkedFocusMetricRecords(project.stableId, project.metrics, perProject.get(project.stableId) ?? []);
    if (records.length) output.set(project.stableId, records);
  }
  return output;
}
