import { focusTimeSegments } from "../focus/history-time";
import type { FocusSession } from "../focus/types";
import { localDateAt, type MetricDefinition, type MetricObservation } from "./metric-evaluator";

interface Interval { start: number; end: number; }

function verifiedProjectSessions(sessions: readonly FocusSession[], projectId: string, metricId?: string): FocusSession[] {
  const latest = new Map<string, FocusSession>();
  for (const session of sessions) {
    const previous = latest.get(session.id);
    if (session.id && (!previous || (session.endedAt ?? session.startedAt) >= (previous.endedAt ?? previous.startedAt)))
      latest.set(session.id, session);
  }
  return [...latest.values()].filter(session => session.status === "completed" && session.endedAt !== null &&
    session.source.projectId === projectId && (metricId === undefined || session.source.metricId === metricId) &&
    session.effectiveFocusSeconds >= 60);
}

export function projectFocusSeconds(sessions: readonly FocusSession[], projectId: string): number {
  return Math.floor(unionSeconds(verifiedProjectSessions(sessions, projectId).flatMap(activeIntervals)) / 1000);
}

function activeIntervals(session: FocusSession): Interval[] {
  const output: Interval[] = [];
  for (const segment of focusTimeSegments(session)) {
    if (segment.kind !== "focus" || !Number.isFinite(segment.startedAt) || !Number.isFinite(segment.endedAt) ||
        segment.endedAt <= segment.startedAt) continue;
    let cursor = segment.startedAt;
    for (const pause of [...segment.pauses].sort((a, b) => a.start - b.start)) {
      const start = Math.max(segment.startedAt, Math.min(segment.endedAt, pause.start));
      const end = Math.max(start, Math.min(segment.endedAt, pause.end));
      if (start > cursor) output.push({ start: cursor, end: start });
      cursor = Math.max(cursor, end);
    }
    if (cursor < segment.endedAt) output.push({ start: cursor, end: segment.endedAt });
  }
  return output;
}

function unionSeconds(intervals: Interval[]): number {
  let total = 0, end = -Infinity;
  for (const item of intervals.sort((a, b) => a.start - b.start || a.end - b.end)) {
    total += Math.max(0, item.end - Math.max(item.start, end));
    end = Math.max(end, item.end);
  }
  return total;
}

export function focusMetricObservations(
  metric: MetricDefinition,
  sessions: readonly FocusSession[]
): MetricObservation[] {
  if (metric.owner.kind !== "project" || (metric.sourceMode !== "focus" && metric.sourceMode !== "mixed") ||
      metric.measurement !== "duration" || metric.unitCode !== "s") return [];
  const byDate = new Map<string, Interval[]>();
  for (const session of verifiedProjectSessions(sessions, metric.owner.projectId, metric.metricId)) {
    for (const interval of activeIntervals(session)) {
      let cursor = interval.start;
      while (cursor < interval.end) {
        const timestamp = new Date(cursor).toISOString();
        const date = localDateAt(timestamp, metric.workspaceTimeZone);
        let end = interval.end;
        // Find the next instant whose local calendar date differs, preserving DST day length.
        let low = cursor + 1, high = interval.end;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (localDateAt(new Date(middle).toISOString(), metric.workspaceTimeZone) === date) low = middle + 1;
          else high = middle;
        }
        end = Math.min(end, low);
        const key = metric.metricId + "|" + date;
        if (!byDate.has(key)) byDate.set(key, []);
        byDate.get(key)!.push({ start: cursor, end });
        cursor = end;
      }
    }
  }
  return [...byDate.entries()].map(([key, intervals]) => {
    const date = key.slice(key.lastIndexOf("|") + 1);
    // Derived observations are evaluated one metric at a time.
    const observationId = `focus-${date}`;
    const startTimestamp = Math.min(...intervals.map(item => item.start));
    const occurredAt = new Date(startTimestamp).toISOString();
    const seconds = unionSeconds(intervals);
    return {
      observationId,
      commandId: observationId,
      metricId: metric.metricId,
      definitionRevision: metric.ruleRevision,
      periodKey: date,
      occurredAt,
      recordedAt: occurredAt,
      value: Math.floor(seconds / 1000),
      unitCode: "s",
      source: "focus" as const
    };
  }).sort((a, b) => a.periodKey.localeCompare(b.periodKey));
}
