import { propertyText } from "../utils/property-text";
import { knownContextNote, contextHeader } from "./project-context-files";
import { parseYaml, type App, type TFile } from "obsidian";
import type { ProjectItem } from "./projects";
import type { SmartHomepageSettings } from "../settings/model";
import { formatDate, parseDate } from "../utils/date";
import { normalizeProjectStatus } from "./status";
import { isProjectBodyPath } from "./project-path";

/** A calendar projection of a Project's canonical final/plan date. */
export interface CalendarProjectDeadline {
  id: string;
  projectId: string;
  projectName: string;
  date: string;
  file: TFile;
}

/**
 * Read only the Project Owner's frontmatter date fields for Calendar.
 * Deliberately avoids loadProjects(): that richer loader may migrate sidecars,
 * create task storage, and write progress observations. Calendar must not
 * trigger any of those Project/Task writers merely by opening a view.
 */
export async function loadCalendarProjectDeadlinesReadOnly(
  app: App,
  settings: Pick<SmartHomepageSettings, "projectFolder">
): Promise<CalendarProjectDeadline[]> {
  const projects: Array<Pick<ProjectItem, "stableId" | "name" | "dueDate" | "file" | "lifecycleState" | "abolished">> = [];
  for (const file of app.vault.getMarkdownFiles()) {
    if (!isProjectBodyPath(settings.projectFolder, file.path)) continue;
    if (await knownContextNote(app,file)) continue;
    let content: string;
    try { content = await app.vault.cachedRead(file); } catch { continue; }
    if (contextHeader(content)) continue;
    const rawFrontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
    if (!rawFrontmatter) continue;
    let frontmatter: Record<string, unknown>;
    try {
      const parsed: unknown = parseYaml(rawFrontmatter);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      frontmatter = parsed as Record<string, unknown>;
    } catch {
      // A malformed Project must not prevent unrelated valid deadlines loading.
      continue;
    }
    if (!frontmatter["项目类型"]) continue;
    const status = normalizeProjectStatus(propertyText(frontmatter["状态"] ?? ""), frontmatter["完成情况"]);
    const completed = status === "已完成";
    const abolished = status === "废止";
    projects.push({
      stableId: propertyText(frontmatter["项目ID"] || frontmatter.id || file.path).trim() || file.path,
      name: file.basename,
      dueDate: parseDate(frontmatter["计划日期"]),
      file,
      lifecycleState: abolished ? "abolished" : completed ? "completed" : status === "立项中" ? "establishing" : "running",
      abolished
    });
  }
  return projectDeadlineCandidates(projects);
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

