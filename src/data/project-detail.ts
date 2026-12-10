import { uiDate } from "../i18n/language";
import { t } from "../i18n/messages";
import type { ProjectDossierData } from "./dossiers";
import type { ProjectItem } from "./projects";
import type { ProjectTodoItem } from "./project-progress";

/** Shared calendar-day wording for every Project surface. */
export function projectRemainingTimeLabel(remainingDays: number | null): string {
  if (remainingDays === null) return t("projects.noDueDate");
  if (remainingDays < 0) return t("projects.daysOverdue", { days: Math.abs(remainingDays) });
  if (remainingDays === 0) return t("projects.dueToday");
  return t("projects.daysLeft", { remainingDays });
}

export function projectHeaderStatusLine(data: Pick<ProjectDossierData, "project">): string {
  const project = data.project;
  if (project.lifecycleState === "pending") return t("projects.readyToComplete");
  if (project.lifecycleState === "completed") return project.completedAt
    ? t("projects.completedOn", { date: project.completedAt }) : t("projects.closed");
  if (project.lifecycleState === "abolished") return t("projects.cancelled");
  const due = project.dueDate ? t("projects.dueOn", {
    date: uiDate(project.dueDate, { year: "numeric", month: "short", day: "numeric" }),
  }) : t("projects.noDueDate");
  const remaining = project.remainingDays === null ? "" : ` · ${projectRemainingTimeLabel(project.remainingDays)}`;
  return `${t("projects.active") } · ${due}${remaining}`;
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
  return uiDate(new Date(timestamp), { month: "numeric", day: "numeric" });
}
