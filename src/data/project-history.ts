import { addDateOnlyDays, startOfDateOnlyWeek } from "../utils/date";
import type { ProjectExecutionDay, ProjectExecutionWeek } from "./project-execution-history";
import {
  projectStructuralHistoryEvents,
  type ProjectStructuralHistoryEvent,
  type ProjectStructuralHistoryKind
} from "./project-structural-history";
import type { ProjectMachineEvent } from "./project-storage";
import type { ProjectMetricMilestone } from "./project-metric-milestones";

export interface ProjectHistoryDailyItem {
  type: "daily";
  date: string;
  text: string;
  resultKind: ProjectExecutionDay["kind"];
  nextAction?: string;
}

export interface ProjectHistoryStructuralItem {
  type: "structural";
  date: string;
  eventId: string;
  eventKind: ProjectStructuralHistoryKind;
  title: string;
  summary: string;
}

export interface ProjectHistoryMetricItem {
  type: "metric";
  date: string;
  metricId: string;
  metricName: string;
  value: number;
  valueText: string;
  targetText: string;
  judgmentLabel: string;
  title: string;
  summary: string;
}

export type ProjectHistoryItem = ProjectHistoryDailyItem | ProjectHistoryStructuralItem | ProjectHistoryMetricItem;

export interface ProjectHistoryWeek extends Omit<ProjectExecutionWeek, "days"> {
  items: ProjectHistoryItem[];
}

/**
 * Unified read-only project-history projection.
 * Daily / Weekly / ProjectMachineEvent remain independent fact owners.
 */
export function buildProjectHistory(
  execution: readonly ProjectExecutionWeek[],
  machineEvents: readonly ProjectMachineEvent[],
  metricMilestones: readonly ProjectMetricMilestone[] = []
): ProjectHistoryWeek[] {
  const groups = new Map<string, ProjectHistoryWeek>();

  execution.forEach((week) => {
    groups.set(week.weekStart, {
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      ...(week.outcome ? { outcome: week.outcome } : {}),
      ...(week.state ? { state: week.state } : {}),
      ...(week.settledAt ? { settledAt: week.settledAt } : {}),
      ...(week.carriedFromWeek ? { carriedFromWeek: week.carriedFromWeek } : {}),
      ...(week.carriedToWeek ? { carriedToWeek: week.carriedToWeek } : {}),
      items: week.days.map(projectHistoryDailyItem)
    });
  });

  projectStructuralHistoryEvents(machineEvents).forEach((event) => {
    const weekStart = startOfDateOnlyWeek(event.date);
    if (!weekStart) return;
    const group = ensureHistoryWeek(groups, weekStart);
    if (!group) return;
    group.items.push(projectHistoryStructuralItem(event));
  });

  metricMilestones.forEach((milestone) => {
    const weekStart = startOfDateOnlyWeek(milestone.date);
    if (!weekStart) return;
    const group = ensureHistoryWeek(groups, weekStart);
    if (!group) return;
    group.items.push(projectHistoryMetricItem(milestone));
  });

  return [...groups.values()]
    .map((week) => ({
      ...week,
      items: [...week.items].sort((left, right) =>
        left.date.localeCompare(right.date) || historyItemRank(left) - historyItemRank(right)
      )
    }))
    .sort((left, right) => right.weekStart.localeCompare(left.weekStart));
}

function projectHistoryDailyItem(day: ProjectExecutionDay): ProjectHistoryDailyItem {
  return {
    type: "daily",
    date: day.date,
    text: day.text,
    resultKind: day.kind,
    ...(day.nextAction ? { nextAction: day.nextAction } : {})
  };
}

function projectHistoryStructuralItem(event: ProjectStructuralHistoryEvent): ProjectHistoryStructuralItem {
  return {
    type: "structural",
    date: event.date,
    eventId: event.id,
    eventKind: event.kind,
    title: event.title,
    summary: event.summary
  };
}

function projectHistoryMetricItem(milestone: ProjectMetricMilestone): ProjectHistoryMetricItem {
  return {
    type: "metric",
    date: milestone.date,
    metricId: milestone.metricId,
    metricName: milestone.metricName,
    value: milestone.value,
    valueText: milestone.valueText,
    targetText: milestone.targetText,
    judgmentLabel: milestone.judgmentLabel,
    title: milestone.title,
    summary: milestone.summary
  };
}

function historyItemRank(item: ProjectHistoryItem): number {
  if (item.type === "daily") return 3;
  if (item.type === "metric") return 4;
  return item.eventKind === "created" ? 0
    : item.eventKind === "established" ? 1
      : item.eventKind === "restored" ? 2
        : item.eventKind === "deadline-changed" ? 5
          : item.eventKind === "completed" ? 6
            : 7;
}

function ensureHistoryWeek(groups: Map<string, ProjectHistoryWeek>, weekStart: string): ProjectHistoryWeek | null {
  let group = groups.get(weekStart);
  if (group) return group;
  const weekEnd = addDateOnlyDays(weekStart, 6);
  if (!weekEnd) return null;
  group = { weekStart, weekEnd, items: [] };
  groups.set(weekStart, group);
  return group;
}
