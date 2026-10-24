import type { ProjectMachineEvent } from "./project-storage";

export type ProjectStructuralHistoryKind = Extract<
  ProjectMachineEvent["kind"],
  "created" | "established" | "deadline-changed" | "completed" | "abolished" | "restored"
>;

export type ProjectStructuralHistoryEvent = ProjectMachineEvent & { kind: ProjectStructuralHistoryKind };

const STRUCTURAL_HISTORY_KINDS = new Set<ProjectMachineEvent["kind"]>([
  "created",
  "established",
  "deadline-changed",
  "completed",
  "abolished",
  "restored"
]);

/**
 * Project history admits only durable lifecycle / planning changes.
 * Derived eligibility, metric-target edits and maintenance notes stay with their owners.
 */
export function projectStructuralHistoryEvents(events: readonly ProjectMachineEvent[]): ProjectStructuralHistoryEvent[] {
  return events
    .filter((event): event is ProjectStructuralHistoryEvent => STRUCTURAL_HISTORY_KINDS.has(event.kind))
    .sort((left, right) => right.date.localeCompare(left.date));
}

export function projectEstablishedEvent(projectId: string, date: string): ProjectMachineEvent {
  return {
    id: `project-established:${projectId}`,
    date,
    kind: "established",
    title: "完成立项审议",
    summary: "项目进入正式执行阶段。"
  };
}

export function projectDeadlineChangedEvent(
  projectId: string,
  eventDate: string,
  previousDate: string | null | undefined,
  nextDate: string | null | undefined
): ProjectMachineEvent | null {
  const previous = previousDate?.trim() ?? "";
  const next = nextDate?.trim() ?? "";
  if (previous === next) return null;
  const title = !previous
    ? "设置截止日期"
    : !next
      ? "取消截止日期"
      : "调整截止日期";
  return {
    id: `project-deadline:${projectId}:${eventDate}:${previous || "unset"}:${next || "unset"}`,
    date: eventDate,
    kind: "deadline-changed",
    title,
    summary: `${previous || "未设置"} → ${next || "未设置"}`
  };
}
