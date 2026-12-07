import type { App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { automaticJourneyEventId } from "../feedback/journey";
import type { JourneyEvent } from "../feedback/types";
import { formatDate } from "../utils/date";
import { upsertManualJourneyEventInVault } from "./journey-service";
import type { ProjectItem } from "./projects";
import { createProjectStableId, normalizeProjectSourcePath, resolveProjectSource } from "./project-identity";
import { currentMetricPercent, metricIsMaintenance, requiredProjectMetricsSatisfied } from "./project-metrics";
import { projectTodoItemSatisfied, projectTodoProgress } from "./project-progress";

export type ProjectLifecycleState = "establishing" | "running" | "pending" | "completed" | "abolished";

export interface ProjectRelationGraph {
  roots: ProjectItem[];
  children: Map<string, ProjectItem[]>;
  parent: Map<string, string>;
}

export interface ProjectCompletionResult {
  changed: boolean;
  date: string;
  event: JourneyEvent;
}

export function projectOwnMetricProgress(project: Pick<ProjectItem, "overallProgress" | "metrics">): number | null {
  if (typeof project.overallProgress === "number") return project.overallProgress;
  const values = project.metrics.map(currentMetricPercent).filter((value): value is number => value !== null);
  return values.length === 1 ? values[0] : null;
}

export function buildProjectRelationGraph(projects: ProjectItem[]): ProjectRelationGraph {
  const byPath = new Map(projects.map((project) => [normalizeProjectSourcePath(project.file.path).replace(/\.md$/i, ""), project]));
  const byName = new Map<string, ProjectItem[]>();
  projects.forEach((project) => byName.set(project.name, [...(byName.get(project.name) ?? []), project]));
  const resolve = (target: string): ProjectItem | undefined => {
    const path = normalizeProjectSourcePath(target).replace(/\.md$/i, "");
    return byPath.get(path) ?? (byName.get(target)?.length === 1 ? byName.get(target)?.[0] : undefined);
  };
  const parent = new Map<string, string>();
  for (const project of projects) {
    if (!project.nature.includes("子")) continue;
    const linkedParent = project.linkTargets.map(resolve).find((item) => item?.nature.includes("主"));
    if (linkedParent) parent.set(project.id, linkedParent.id);
  }
  for (const project of projects.filter((item) => item.nature.includes("主"))) {
    for (const target of project.linkTargets) {
      const child = resolve(target);
      if (child && child.id !== project.id) parent.set(child.id, project.id);
    }
  }
  const children = new Map<string, ProjectItem[]>();
  for (const project of projects) {
    const parentId = parent.get(project.id);
    if (!parentId) continue;
    children.set(parentId, [...(children.get(parentId) ?? []), project]);
  }
  return { roots: projects.filter((project) => !parent.has(project.id)), children, parent };
}

export function activeProjectChildren(project: ProjectItem, graph: ProjectRelationGraph): ProjectItem[] {
  return (graph.children.get(project.id) ?? []).filter((child) => !child.abolished);
}

export function projectDescendantLeaves(project: ProjectItem, graph: ProjectRelationGraph, visited = new Set<string>()): ProjectItem[] {
  if (visited.has(project.id)) return [];
  visited.add(project.id);
  const children = activeProjectChildren(project, graph);
  return children.length ? children.flatMap((child) => projectDescendantLeaves(child, graph, visited)) : [project];
}

/** Exact current path wins; a unique persistent ID may recover an event even when its path is stale. */
export function findReliableProjectEvent(
  events: JourneyEvent[],
  projects: Array<Pick<ProjectItem, "stableId" | "file">>,
  project: Pick<ProjectItem, "stableId" | "file">,
  predicate: (event: JourneyEvent) => boolean
): JourneyEvent | null {
  const candidates = projects.map((item) => ({ id: item.stableId, path: item.file.path, item }));
  const currentPath = normalizeProjectSourcePath(project.file.path);
  return events.find((event) => {
    if (event.type !== "project" || !predicate(event)) return false;
    const resolved = resolveProjectSource(candidates, event.sourceId, event.sourcePath);
    return resolved ? normalizeProjectSourcePath(resolved.path) === currentPath : false;
  }) ?? null;
}

export function projectCompletionEventFor(
  events: JourneyEvent[],
  projects: Array<Pick<ProjectItem, "stableId" | "file">>,
  project: Pick<ProjectItem, "stableId" | "file">
): JourneyEvent | null {
  return findReliableProjectEvent(events, projects, project, (event) => event.id.endsWith(":completed"));
}

/** Mutates the loaded project records once so every renderer consumes the same effective truth. */
export function applyProjectLifecycle(projects: ProjectItem[], events: JourneyEvent[], asOf = formatDate(new Date())): ProjectRelationGraph {
  const graph = buildProjectRelationGraph(projects);
  for (const project of projects) {
    const historical = projectCompletionEventFor(events, projects, project);
    project.historicalCompletionDate = historical?.date ?? "";
    project.completed = project.frontmatterCompleted || (!project.phaseOneReopenedAt && Boolean(historical));
  }
  const visiting = new Set<string>();
  const resolve = (project: ProjectItem): void => {
    if (visiting.has(project.id)) return;
    visiting.add(project.id);
    const children = activeProjectChildren(project, graph);
    children.forEach(resolve);
    project.effectiveProgress = project.overallProgress;
    const metricsSatisfied = project.metricEvaluations
      ? requiredProjectMetricsSatisfied(project.metricEvaluations)
      : (project.effectiveProgress ?? 0) >= 100;
    const checklist = (project.projectTodos ?? []).filter((item) => item.completionCondition);
    const checklistSatisfied = projectTodoProgress(checklist).satisfied;
    const requiredMetrics = (project.metricEvaluations ?? []).filter((item) => item.metric.required);
    const hasCompletionCondition = requiredMetrics.length > 0 || checklist.length > 0;
    const maintenanceGateSatisfied = projectMaintenanceCompletionGateSatisfied(project, asOf);
    const maintenanceWaiting = hasCompletionCondition && metricsSatisfied && checklistSatisfied && !maintenanceGateSatisfied;
    project.completionConditionTotal = requiredMetrics.length + checklist.length;
    project.completionConditionCompleted = requiredMetrics.filter((item) => item.strictSatisfied).length
      + checklist.filter(projectTodoItemSatisfied).length;
    project.completionEligible = hasCompletionCondition && metricsSatisfied && checklistSatisfied && maintenanceGateSatisfied;
    project.lifecycleState = project.abolished
      ? "abolished"
      : project.completed
        ? "completed"
        : project.status === "立项中" || project.lifecycleState === "establishing"
          ? "establishing"
        : project.completionEligible
          ? "pending"
          : "running";
    project.status = project.lifecycleState === "completed" ? "已完成"
      : project.lifecycleState === "pending" ? "条件已达成 · 待结项"
        : project.lifecycleState === "establishing" ? "立项中"
        : project.abolished ? "废止"
          : maintenanceWaiting ? "维持中" : "进行中";
    if (project.completed && !project.completedAt && project.historicalCompletionDate) project.completedAt = project.historicalCompletionDate;
    project.semanticSummary = projectSemanticSummary(project, asOf);
    visiting.delete(project.id);
  };
  projects.forEach(resolve);
  return graph;
}

export function projectSemanticSummary(project: ProjectItem, asOf = formatDate(new Date())): string {
  if (project.completed) return `已结项${project.completedAt ? ` · ${project.completedAt}` : ""}`;
  if (project.lifecycleState === "establishing") return "立项中 · 待完成立项审议";
  if (!projectMaintenanceCompletionGateSatisfied(project, asOf) && project.dueDate
    && project.completionConditionTotal > 0
    && project.completionConditionCompleted === project.completionConditionTotal) {
    return `条件已达成 · 维持至 ${formatDate(project.dueDate)}`;
  }
  return `完成条件 ${project.completionConditionCompleted} / ${project.completionConditionTotal}`;
}

export function projectMaintenanceCompletionGateSatisfied(
  project: Pick<ProjectItem, "metricEvaluations" | "dueDate">,
  asOf = formatDate(new Date())
): boolean {
  const hasRequiredMaintenanceMetric = (project.metricEvaluations ?? [])
    .some((evaluation) => evaluation.metric.required && metricIsMaintenance(evaluation.metric));
  if (!hasRequiredMaintenanceMetric || !project.dueDate) return true;
  return formatDate(project.dueDate) <= asOf;
}

export function projectEstablishmentEligible(project: Pick<ProjectItem, "metrics" | "projectTodos">): boolean {
  return project.metrics.some((metric) => metric.required) || project.projectTodos.some((item) => item.completionCondition);
}

export async function completeProjectLifecycle(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">,
  project: ProjectItem,
  date = formatDate(new Date())
): Promise<ProjectCompletionResult> {
  const needsIdentity = !project.hasPersistentId;
  const projectId = needsIdentity ? createProjectStableId() : project.stableId;
  const event = projectCompletionEvent(project, projectId, date);
  if (project.frontmatterCompleted && project.completedAt) {
    if (needsIdentity) await writeProjectProperties(app, project.file, { "项目ID": projectId });
    adoptProjectIdentity(project, projectId);
    const existingEvent = { ...event, date: project.completedAt };
    await upsertManualJourneyEventInVault(app, settings, existingEvent);
    return { changed: false, date: project.completedAt, event: existingEvent };
  }
  await writeProjectProperties(app, project.file, { ...(needsIdentity ? { "项目ID": projectId } : {}), "完成情况": true, "状态": "已完成", "结项日期": date });
  adoptProjectIdentity(project, projectId);
  await upsertManualJourneyEventInVault(app, settings, event);
  return { changed: true, date, event };
}

export function projectCompletionEvent(project: Pick<ProjectItem, "name" | "file">, projectId: string, date: string): JourneyEvent {
  return {
    id: automaticJourneyEventId("project", projectId, "completed"),
    date,
    type: "project",
    importance: "landmark",
    title: `${project.name} 项目结项`,
    description: "项目生命周期已确认结项。",
    sourceType: "project",
    sourceId: projectId,
    sourcePath: project.file.path,
    autoGenerated: true
  };
}

/** Explicit migration: copy only reliably matched historical completion facts into project frontmatter. */
export async function syncHistoricalProjectCompletions(app: App, projects: ProjectItem[]): Promise<{ synced: number; paths: string[] }> {
  const targets = projects.filter((project) => project.historicalCompletionDate && !project.frontmatterCompleted && !project.phaseOneReopenedAt);
  for (const project of targets) {
    await writeProjectProperties(app, project.file, {
      "完成情况": true,
      "状态": "已完成",
      "结项日期": project.historicalCompletionDate
    });
  }
  return { synced: targets.length, paths: targets.map((project) => project.file.path) };
}

async function writeProjectProperties(app: App, file: ProjectItem["file"], patch: Record<string, unknown>): Promise<void> {
  await app.fileManager.processFrontMatter(file, (frontmatter) => {
    Object.assign(frontmatter, patch);
  });
}

function adoptProjectIdentity(project: ProjectItem, projectId: string): void {
  if (project.hasPersistentId) return;
  project.stableId = projectId;
  project.runtimeKey = projectId;
  project.hasPersistentId = true;
}
