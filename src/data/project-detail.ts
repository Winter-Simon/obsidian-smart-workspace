import type { ProjectDossierData } from "./dossiers";
import type { ProjectItem } from "./projects";
import type { ProjectTodoItem } from "./project-progress";

/** Shared calendar-day wording for every Project surface. */
export function projectRemainingTimeLabel(remainingDays: number | null): string {
  if (remainingDays === null) return "未设置截止日期";
  if (remainingDays < 0) return `逾期${Math.abs(remainingDays)}天`;
  if (remainingDays === 0) return "今天截止";
  return `剩余${remainingDays}天`;
}

export function projectHeaderStatusLine(data: Pick<ProjectDossierData, "project">): string {
  const project = data.project;
  if (project.lifecycleState === "establishing") return "立项中 · 待完成立项审议";
  if (project.lifecycleState === "pending") return "条件已达成 · 待结项";
  if (project.lifecycleState === "completed") return `已结项${project.completedAt ? ` · ${project.completedAt}` : ""}`;
  if (project.lifecycleState === "abolished") return "废止";
  const due = project.dueDate ? `${project.dueDate.getMonth() + 1}月${project.dueDate.getDate()}日截止` : "未设置截止日期";
  const remaining = project.remainingDays === null ? "" : ` · ${projectRemainingTimeLabel(project.remainingDays)}`;
  return `进行中 · ${due}${remaining}`;
}

/** A card hint only: derive from canonical task Markdown, never persist a second task state. */
export function projectNextAction(items: readonly ProjectTodoItem[]): string | null {
  for (const item of items) {
    const action = firstUnfinishedLeaf(item);
    if (action) return action.text;
  }
  return null;
}

function firstUnfinishedLeaf(item: ProjectTodoItem): ProjectTodoItem | null {
  if (!item.children.length) return item.completed ? null : item;
  for (const child of item.children) {
    const action = firstUnfinishedLeaf(child);
    if (action) return action;
  }
  return null;
}

/** Runtime-only evidence for a quiet card footer; this is not an audit log. */
export function projectRecentActivityAt(project: Pick<ProjectItem, "metricRecords" | "machineEvents" | "file" | "taskModifiedAt">): number | null {
  const candidates = [
    project.file.stat.mtime,
    project.taskModifiedAt,
    ...project.metricRecords.map((record) => Date.parse(record.date)),
    ...project.machineEvents.map((event) => Date.parse(event.date))
  ].filter((value): value is number => Number.isFinite(value) && value > 0);
  return candidates.length ? Math.max(...candidates) : null;
}

export function projectRecentActivityLabel(project: Pick<ProjectItem, "metricRecords" | "machineEvents" | "file" | "taskModifiedAt">): string | null {
  const timestamp = projectRecentActivityAt(project);
  if (timestamp === null) return null;
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(new Date(timestamp));
}
