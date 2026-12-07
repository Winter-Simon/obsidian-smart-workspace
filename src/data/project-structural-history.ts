import type { ProjectMachineEvent } from "./project-storage";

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
