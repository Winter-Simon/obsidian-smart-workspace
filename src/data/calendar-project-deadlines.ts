import type { TFile } from "obsidian";
import type { ProjectItem } from "./projects";
import { formatDate } from "../utils/date";

/** A calendar projection of a Project's canonical final/plan date. */
export interface CalendarProjectDeadline {
  id: string;
  projectId: string;
  projectName: string;
  date: string;
  file: TFile;
}

/**
 * Project deadlines are deliberately a projection, not a second Project date
 * model. Only running Projects with a canonical `dueDate` participate.
 */
export function projectDeadlineCandidates(projects: Array<Pick<ProjectItem, "stableId" | "name" | "dueDate" | "file" | "lifecycleState" | "abolished">>): CalendarProjectDeadline[] {
  return projects
    .filter((project) => project.lifecycleState === "running" && !project.abolished && project.dueDate instanceof Date && Number.isFinite(project.dueDate.getTime()))
    .map((project) => {
      const projectId = String(project.stableId || project.file.path);
      const date = formatDate(project.dueDate!);
      return { id: projectDeadlineEventIdentity(projectId, date), projectId, projectName: project.name, date, file: project.file };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.projectName.localeCompare(b.projectName, "zh-Hans-CN"));
}

/** Stable identity prevents duplicate projection when a caller merges sources. */
export function projectDeadlineEventIdentity(projectId: string, date: string): string {
  return `project-deadline:${projectId}:${date}`;
}

/** Keep persisted selection stable and remove IDs for deleted/finished Projects. */
export function normalizeProjectDeadlineSelection(selectedIds: unknown, candidates: CalendarProjectDeadline[]): string[] {
  const valid = new Set(candidates.map((item) => item.projectId));
  if (!Array.isArray(selectedIds)) return [];
  return Array.from(new Set(selectedIds.map((value) => String(value).trim()).filter((value) => valid.has(value))));
}

export function selectedProjectDeadlines(candidates: CalendarProjectDeadline[], _selectedIds: string[], enabled: boolean): CalendarProjectDeadline[] {
  if (!enabled) return [];
  return candidates;
}

