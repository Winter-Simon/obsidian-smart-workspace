import { propertyText } from "../utils/property-text";
import { App } from "obsidian";
import type { ProjectItem } from "./projects";
import { evaluateNumericMetric, type NumericMetricDefinition } from "./project-metrics";
import { addDateOnlyDays, dateOnlyOrdinal, formatDate, todayDateOnly } from "../utils/date";
import { readDailySidecar, updateDailySidecar, writeDailySidecar, type DailyProjectAction, type DailySidecar } from "./daily-sidecar";
import { readProjectSidecar } from "./project-storage";
import { updateProjectReview } from "./project-non-todo";
import { readProjectTaskContent, updateProjectTaskContent } from "./project-task-store";
import { parseProjectTodoMarkdown, projectTodoItemSatisfied, setProjectTodoItemCompletion, type ProjectTodoItem } from "./project-progress";
import { orderProjectTodoDisplayItems, projectTodoDisplayKey } from "./project-todo-order";
import { copyProjectTodoDisplayState, identifyProjectTodoDisplayItems, projectTodoOrdersFromState, waitForProjectTodoDisplaySave } from "./project-todo-display-state";
import { focusMetricUnitSeconds } from "./project-focus-time";

export interface ProjectReviewStatus {
  due: boolean;
  intervalDays: number;
  lastReviewedDate: string | null;
  nextReviewDate: string | null;
}

export type TodayProjectAction = Omit<DailyProjectAction, "kind"> & {
  projectName: string;
  kind: DailyProjectAction["kind"] | "metric-record";
  derived: boolean;
  /** Sum of this metric's deltas recorded for the action date. */
  todayDelta?: number;
  metricName?: string;
  /** Focus-tracked or time-unit daily quota; the UI must not allow manual edits. */
  focusOnly?: boolean;
};

/** One completion truth for all Today project-action presentations. */
export function partitionTodayProjectActions(actions: readonly TodayProjectAction[]): {
  active: TodayProjectAction[];
  completed: TodayProjectAction[];
} {
  return {
    active: actions.filter(action => action.status !== "completed"),
    completed: actions.filter(action => action.status === "completed")
  };
}

export interface ProjectReviewSelection {
  checklistSources: NonNullable<DailyProjectAction["checklistSource"]>[];
  adHocTitle: string;
  metricQuota?: { metricId: string; quota: number; unit: string };
}

export function projectReviewStatus(project: Pick<ProjectItem, "lifecycleState" | "sidecar">, date = todayDateOnly()): ProjectReviewStatus {
  const policy = project.sidecar.reviewPolicy;
  const intervalDays = Math.min(365, Math.max(1, Math.trunc(policy.intervalDays || 7)));
  const lastReviewedDate = validDate(policy.lastReviewedDate);
  const nextReviewDate = lastReviewedDate ? addDateOnlyDays(lastReviewedDate, intervalDays) : null;
  return {
    due: project.lifecycleState === "running" && (!nextReviewDate || nextReviewDate <= date),
    intervalDays,
    lastReviewedDate,
    nextReviewDate
  };
}

export function dueProjectReviews(projects: ProjectItem[], date = todayDateOnly()): ProjectItem[] {
  return projects.filter((project) => projectReviewStatus(project, date).due);
}

export function pendingTodayProjectDispatchIds(projects: ProjectItem[], sidecar: DailySidecar | null): string[] {
  const handled = new Set(sidecar?.projectDispatchHandledIds ?? []);
  for (const action of sidecar?.projectActions ?? []) handled.add(action.projectId);
  return projects
    .filter((project) => project.lifecycleState === "running" && !handled.has(project.stableId))
    .map((project) => project.stableId);
}

/**
 * Cumulative metrics that can be planned through Review belong to the quota
 * path, not the automatic sample-reminder path. Keep this eligibility check
 * separate from the recommendation amount: a metric that has already reached
 * its target is still cumulative and must not fall back to `metric-record`.
 */
export function isCumulativeQuotaMetric(project: ProjectItem, metric: NumericMetricDefinition, date = todayDateOnly()): boolean {
  if (project.lifecycleState !== "running"
    || metric.dataKind !== "record"
    || metric.aggregate !== "sum"
    || metric.window.kind !== "all-history"
    || metric.comparator !== ">="
    || metric.baseline === null
    || !Number.isFinite(metric.baseline)
    || metric.target === null
    || !Number.isFinite(metric.target)
    || !project.dueDate) return false;
  const startOrdinal = dateOnlyOrdinal(date);
  const dueOrdinal = dateOnlyOrdinal(formatDate(project.dueDate));
  return Number.isFinite(startOrdinal) && Number.isFinite(dueOrdinal) && dueOrdinal >= startOrdinal;
}

export function cumulativeQuotaRecommendation(project: ProjectItem, metric: NumericMetricDefinition, date = todayDateOnly()): number | null {
  if (!isCumulativeQuotaMetric(project, metric, date) || metric.target === null) return null;
  const evaluation = project.metricEvaluations.find((item) => item.metric.id === metric.id);
  const current = evaluation?.value;
  if (current === null || current === undefined || current >= metric.target || !project.dueDate) return null;
  const due = formatDate(project.dueDate);
  const startOrdinal = dateOnlyOrdinal(date);
  const dueOrdinal = dateOnlyOrdinal(due);
  if (!Number.isFinite(startOrdinal) || !Number.isFinite(dueOrdinal) || dueOrdinal < startOrdinal) return null;
  const periods = Math.max(1, dueOrdinal - startOrdinal + 1);
  return (metric.target - current) / periods;
}

export function checklistSourceFor(project: ProjectItem, item: ProjectTodoItem, parentTrail: string[] = []): NonNullable<DailyProjectAction["checklistSource"]> {
  return {
    taskPath: project.taskPath,
    textSnapshot: item.text,
    parentTrail,
    fingerprint: checklistFingerprint(project.taskPath, item.text, parentTrail),
    lineHint: item.line
  };
}

/** Resolve the current Markdown and synchronized display-order sidecar at modal open.
 * A previously loaded Today project may hold an older workspace/cache snapshot. */
export async function currentProjectDispatchSnapshot(app: App, project: ProjectItem): Promise<ProjectItem> {
  await waitForProjectTodoDisplaySave(app, project.stableId);
  const sidecar = await readProjectSidecar(app, project.stableId);
  if (!sidecar || sidecar.migration.status !== "complete") throw new Error("项目清单尚未准备好，请重新打开项目后重试。");
  const content = await readProjectTaskContent(app, sidecar.taskPath);
  return {
    ...project,
    sidecar,
    taskPath: sidecar.taskPath,
    projectTodos: parseProjectTodoMarkdown(content)
  };
}

export interface ProjectDispatchChecklistCandidate {
  item: ProjectTodoItem;
  source: NonNullable<DailyProjectAction["checklistSource"]>;
  /** Number displayed on the Project page (e.g. 03.2), not the Markdown line order. */
  displayNumber: string;
  depth: number;
}

/** Today dispatch is a read-only projection of the same pending, sidecar-ordered tree shown by Project. */
export function incompleteChecklistCandidates(project: ProjectItem): ProjectDispatchChecklistCandidate[] {
  const displayState = copyProjectTodoDisplayState(project.sidecar.todoDisplay);
  identifyProjectTodoDisplayItems(project.projectTodos, displayState);
  const orders = projectTodoOrdersFromState(displayState);
  const candidates: ProjectDispatchChecklistCandidate[] = [];
  const visit = (item: ProjectTodoItem, parentKey: string, trail: string[], displayNumber: string, depth: number) => {
    if (!projectTodoItemSatisfied(item)) {
      candidates.push({ item, source: checklistSourceFor(project, item, trail), displayNumber, depth });
    }
    const rowKey = projectTodoDisplayKey(item, parentKey);
    const childScope = `children:${rowKey}`;
    const children = orderProjectTodoDisplayItems(item.children, rowKey, orders, childScope);
    children.forEach((child, index) => visit(child, rowKey, [...trail, item.text], `${displayNumber}.${index + 1}`, depth + 1));
  };
  const roots = orderProjectTodoDisplayItems(
    project.projectTodos.filter((item) => !projectTodoItemSatisfied(item)), "root", orders, "root:pending"
  );
  roots.forEach((item, index) => visit(item, "root", [], String(index + 1).padStart(2, "0"), 0));
  return candidates;
}

export async function commitTodayProjectDispatch(
  app: App,
  project: ProjectItem,
  selection: ProjectReviewSelection,
  date = todayDateOnly(),
  diaryPath = "",
  replaceExisting = true
): Promise<void> {
  await updateDailySidecar(app, date, diaryPath, (sidecar) => {
    if (!sidecar.projectDispatchHandledIds.includes(project.stableId)) {
      sidecar.projectDispatchHandledIds.push(project.stableId);
      sidecar.projectDispatchHandledIds.sort();
    }
    const additions: DailyProjectAction[] = [];
    selection.checklistSources.forEach((source) => additions.push({
      id: actionId(project.stableId, "checklist", source.fingerprint, date), projectId: project.stableId, kind: "checklist",
      title: source.textSnapshot, status: "pending", createdAt: new Date().toISOString(), checklistSource: source
    }));
    const adHocTitle = selection.adHocTitle.trim();
    if (adHocTitle) additions.push({
      id: actionId(project.stableId, "ad-hoc", adHocTitle, date), projectId: project.stableId, kind: "ad-hoc",
      title: adHocTitle, status: "pending", createdAt: new Date().toISOString()
    });
    if (selection.metricQuota && Number.isFinite(selection.metricQuota.quota) && selection.metricQuota.quota > 0) additions.push({
      id: actionId(project.stableId, "metric-quota", selection.metricQuota.metricId, date), projectId: project.stableId, kind: "metric-quota",
      title: "完成今日指标配额", status: "pending", createdAt: new Date().toISOString(), metricId: selection.metricQuota.metricId,
      quota: selection.metricQuota.quota, unit: selection.metricQuota.unit
    });
    const retained = replaceExisting
      ? sidecar.projectActions.filter((item) =>
        item.projectId !== project.stableId || (item.kind === "ad-hoc" && item.status === "completed")
      )
      : sidecar.projectActions;
    const byId = new Map(retained.map((item) => [item.id, item]));
    additions.forEach((item) => byId.set(item.id, item));
    sidecar.projectActions = Array.from(byId.values());
  });
}

export async function commitProjectReview(
  app: App,
  project: ProjectItem,
  selection: ProjectReviewSelection,
  date = todayDateOnly(),
  diaryPath = ""
): Promise<void> {
  await commitTodayProjectDispatch(app, project, selection, date, diaryPath, false);
  await updateProjectReview(app, project, { lastReviewedDate: date });
}

export async function loadTodayProjectActions(app: App, projects: ProjectItem[], date = todayDateOnly()): Promise<TodayProjectAction[]> {
  const persisted = (await readDailySidecar(app, date))?.projectActions ?? [];
  const result: TodayProjectAction[] = [];
  for (const action of persisted) {
    const project = projects.find((item) => item.stableId === action.projectId);
    if (!project) continue;
    const todayDelta = action.kind === "metric-quota" && action.metricId
      ? metricDeltaForDate(project, action.metricId, date)
      : undefined;
    const metric = action.metricId ? project.metrics.find((item) => item.id === action.metricId) : undefined;
    const metricName = metric?.name;
    const focusOnly = action.kind === "metric-quota" && Boolean(metric?.focusAutoTrack || (metric && focusMetricUnitSeconds(metric.unit) !== null));
    const completed = action.kind === "metric-quota" && action.quota !== undefined
      ? todayDelta !== undefined && todayDelta >= action.quota
      : persistedActionCompleted(project, action, date);
    result.push({ ...action, status: completed ? "completed" : "pending", projectName: project.name, derived: false, todayDelta, metricName, focusOnly });
  }
  projects.filter((project) => project.lifecycleState === "running").forEach((project) => {
    const quotaMetricIds = new Set(persisted.filter((item) => item.projectId === project.stableId && item.kind === "metric-quota").map((item) => item.metricId));
    project.metrics.filter((metric) => metric.dataKind === "record"
      && metric.sampleFrequency !== "manual"
      && !quotaMetricIds.has(metric.id)
      && !isCumulativeQuotaMetric(project, metric, date)).forEach((metric) => {
      const evaluation = evaluateNumericMetric(metric, project.metricRecords, date);
      result.push({
        id: actionId(project.stableId, "metric-record", metric.id, date), projectId: project.stableId,
        projectName: project.name, kind: "metric-record", title: `记录 ${metric.name}`, status: evaluation.sampleDue ? "pending" : "completed",
        createdAt: `${date}T00:00:00.000Z`, metricId: metric.id, unit: metric.unit, derived: true
      });
    });
  });
  return result;
}

export async function setPersistedProjectActionCompleted(app: App, date: string, actionIdValue: string, completed: boolean): Promise<void> {
  const sidecar = await readDailySidecar(app, date);
  const action = sidecar?.projectActions.find((item) => item.id === actionIdValue);
  if (!sidecar || !action || action.kind !== "ad-hoc") return;
  action.status = completed ? "completed" : "pending";
  if (completed) action.completedAt = new Date().toISOString();
  else delete action.completedAt;
  await writeDailySidecar(app, sidecar);
}

/**
 * The quota's numeric completion is derived from metric records. Its Today
 * checkbox instead marks that the planned action was handled; never alter
 * recorded hours or the quota's derived status on a manual toggle.
 */
export async function setMetricQuotaActionAcknowledged(app: App, date: string, actionIdValue: string, acknowledged: boolean): Promise<void> {
  const sidecar = await readDailySidecar(app, date);
  const action = sidecar?.projectActions.find((item) => item.id === actionIdValue);
  if (!sidecar || !action || action.kind !== "metric-quota") throw new Error("今日指标行动不存在，请刷新后重试。");
  if (Boolean(action.completedAt) === acknowledged) return;
  if (acknowledged) action.completedAt = new Date().toISOString();
  else delete action.completedAt;
  await writeDailySidecar(app, sidecar);
}

/** Clears only today's active references; historical sidecars and close snapshots remain immutable. */
export async function clearTodayProjectActionReferences(app: App, projectId: string, metricId?: string, date = todayDateOnly()): Promise<void> {
  const sidecar = await readDailySidecar(app, date);
  if (!sidecar) return;
  sidecar.projectActions = sidecar.projectActions.filter((action) => action.projectId !== projectId || (metricId !== undefined && action.metricId !== metricId));
  await writeDailySidecar(app, sidecar);
}

export async function setChecklistProjectActionCompleted(app: App, action: TodayProjectAction, completed: boolean): Promise<void> {
  const source = action.checklistSource;
  if (!source) throw new Error("项目行动缺少清单来源，请重新选择。");
  // Re-read and locate inside the same Project Task owner write queue; concurrent
  // edits to neighboring tasks must not be overwritten by a stale snapshot.
  await updateProjectTaskContent(app, source.taskPath, (content) => {
    const match = locateChecklistSource(content, source);
    if (!match) throw new Error("项目清单内容已变化或存在重复项，无法安全判断；请打开来源重新选择。");
    return setProjectTodoItemCompletion(content, match, completed);
  });
}

export function locateChecklistSource(content: string, source: NonNullable<DailyProjectAction["checklistSource"]>): ProjectTodoItem | null {
  const flattened = flattenWithTrail(parseProjectTodoMarkdown(content));
  const fingerprintMatches = flattened.filter((entry) => checklistFingerprint(source.taskPath, entry.item.text, entry.trail) === source.fingerprint);
  if (fingerprintMatches.length === 1) return fingerprintMatches[0].item;
  if (fingerprintMatches.length > 1) return null;
  const semantic = flattened.filter((entry) => entry.item.text === source.textSnapshot && sameTrail(entry.trail, source.parentTrail ?? []));
  return semantic.length === 1 ? semantic[0].item : null;
}

function persistedActionCompleted(project: ProjectItem, action: DailyProjectAction, date: string): boolean {
  if (action.kind === "ad-hoc") return action.status === "completed";
  if (action.kind === "checklist" && action.checklistSource) {
    return Boolean(locateChecklistSourceFromItems(project.projectTodos, action.checklistSource)?.completed);
  }
  if (action.kind === "metric-quota" && action.metricId && action.quota !== undefined) {
    return metricDeltaForDate(project, action.metricId, date) >= action.quota;
  }
  return action.status === "completed";
}

function metricDeltaForDate(project: ProjectItem, metricId: string, date: string): number {
  return project.metricRecords
    .filter((record) => record.metricId === metricId && record.date === date)
    .reduce((sum, record) => sum + record.value, 0);
}

function locateChecklistSourceFromItems(items: ProjectTodoItem[], source: NonNullable<DailyProjectAction["checklistSource"]>): ProjectTodoItem | null {
  const flattened = flattenWithTrail(items);
  const matches = flattened.filter((entry) => checklistFingerprint(source.taskPath, entry.item.text, entry.trail) === source.fingerprint);
  return matches.length === 1 ? matches[0].item : null;
}

function flattenWithTrail(items: ProjectTodoItem[], trail: string[] = []): Array<{ item: ProjectTodoItem; trail: string[] }> {
  return items.flatMap((item) => [{ item, trail }, ...flattenWithTrail(item.children, [...trail, item.text])]);
}

function checklistFingerprint(path: string, text: string, trail: string[]): string { return stableHash(`${path}|${trail.join(" › ")}|${text}`); }
function actionId(projectId: string, kind: string, source: string, date: string): string { return `project-action-${stableHash(`${projectId}|${kind}|${source}|${date}`)}`; }
function sameTrail(left: string[], right: string[]): boolean { return left.length === right.length && left.every((value, index) => value === right[index]); }
function validDate(value: unknown): string | null { const normalized = propertyText(value ?? ""); return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null; }
function stableHash(value: string): string { let hash = 2166136261; for (const char of value) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); } return (hash >>> 0).toString(36).toUpperCase(); }
