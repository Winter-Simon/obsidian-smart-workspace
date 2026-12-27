import { isRendererRecord } from "../utils/desktop-runtime";
import type { ProjectMetricDisplayDefinition } from "../todo/project-metric-phase1";
import { assertFrontmatter } from "../utils/frontmatter";
import { propertyText } from "../utils/property-text";
import { knownContextNote, contextHeader } from "./project-context-files";
import { readProgressPlan, type ProjectProgressPlan } from "./project-storage";
import { legacyDailyTodoFenceEnabled, legacyTodoRetiredForActiveView } from "./daily-todo-fence";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { daysBetween, formatDate, parseDate } from "../utils/date";
import { observeProjectProgress, readProjectProgressDeltas } from "./project-progress-snapshots";
import type { ProjectCreateDraft } from "./project-create";
import { buildProjectCreateFrontmatter, projectCreateMarkdown, projectIconCover } from "./project-create";
import { normalizeProjectStatus } from "./status";
import { markdownCacheFor } from "./markdown-cache";
import { isProjectBodyPath } from "./project-path";
import type { CustomProjectMilestone } from "../feedback/milestones";
import { createProjectStableId, projectRuntimeIdentityKey } from "./project-identity";
import { type ProjectLifecycleState } from "./project-lifecycle";
import { evaluateProjectMetrics, type NumericMetricDefinition, type NumericMetricEvaluation, type NumericMetricRecord } from "./project-metrics";
import { calculateProjectOverallProgress, parseProjectTodoMarkdown, type ProjectTodoItem } from "./project-progress";
import { readProjectArchiveProjection, type LegacyProjectReadOnlyState, ensureProjectStorageMigration, ensureProjectTaskStorage, readProjectSidecar, runtimeMetricFromSidecar, runtimeRecordFromSidecar, updateProjectPresentationSidecar, type ProjectCover, type ProjectMachineEvent, type ProjectSidecar } from "./project-storage";
import { projectTaskModifiedAt, readProjectTaskContent } from "./project-task-store";
import { FocusStore } from "../focus/store";
import { linkedFocusMetricRecordsByProject } from "./project-focus-time";
export { createProjectStableId } from "./project-identity";
export { normalizeProjectStatus } from "./status";

export type ProjectRetention = "active" | "archived" | "deleted";

interface HistoricalProjectMetric {
  definition: ProjectMetricDisplayDefinition & { metricId: string; name: string };
  evaluation?: { value?: number | boolean | null } | null;
}

interface HistoricalProjectEvaluation {
  version: 1;
  recordedAt: string;
  asOf: string;
  evaluation?: unknown;
  blockers?: unknown;
  metrics: HistoricalProjectMetric[];
}

function isHistoricalProjectMetric(value: unknown): value is HistoricalProjectMetric {
  if (!isRendererRecord(value) || !isRendererRecord(value.definition)) return false;
  const { metricId, name, measurement, unitCode, windowAggregate, projectPolicy } = value.definition;
  if (typeof metricId !== "string" || typeof name !== "string" || typeof measurement !== "string" ||
      (unitCode != null && typeof unitCode !== "string") ||
      (windowAggregate !== undefined && typeof windowAggregate !== "string")) return false;
  if (projectPolicy != null && (!isRendererRecord(projectPolicy) ||
      (projectPolicy.bucket !== undefined && typeof projectPolicy.bucket !== "string") ||
      (projectPolicy.state !== undefined && typeof projectPolicy.state !== "string"))) return false;
  const evaluation = value.evaluation;
  return evaluation == null || (isRendererRecord(evaluation) &&
    (evaluation.value == null || typeof evaluation.value === "number" || typeof evaluation.value === "boolean"));
}

function isHistoricalProjectEvaluation(value: unknown): value is HistoricalProjectEvaluation {
  return isRendererRecord(value) && value.version === 1 && typeof value.recordedAt === "string" &&
    typeof value.asOf === "string" && Array.isArray(value.metrics) && value.metrics.every(isHistoricalProjectMetric);
}

function lastProjectEvaluation(history: unknown): HistoricalProjectEvaluation | undefined {
  const last: unknown = Array.isArray(history) ? history.at(-1) : undefined;
  return isHistoricalProjectEvaluation(last) ? last : undefined;
}

export interface ProjectItem {
  retention?: ProjectRetention;
  phaseOnePlan?: ProjectProgressPlan;
  phaseOneReopenedAt?: string;
  file: TFile;
  id: string;
  name: string;
  type: string;
  nature: string;
  linkTargets: string[];
  startDate: Date | null;
  dueDate: Date | null;
  remainingDays: number | null;
  metrics: NumericMetricDefinition[];
  /** Presentation-only stable metric identity; never part of completion truth. */
  primaryMetricId?: string;
  metricRecords: NumericMetricRecord[];
  metricEvaluations: NumericMetricEvaluation[];
  completionEligible: boolean;
  semanticSummary: string;
  frontmatterCompleted: boolean;
  completed: boolean;
  completedAt: string;
  historicalCompletionDate: string;
  lastEvaluationSnapshot?: HistoricalProjectEvaluation;
  effectiveProgress: number | null;
  lifecycleState: ProjectLifecycleState;
  completionConditionCompleted: number;
  completionConditionTotal: number;
  abolished: boolean;
  /** The lifecycle projection can label paused and unstarted notes as running. */
  sourceStatus?: string;
  status: string;
  stableId: string;
  runtimeKey: string;
  hasPersistentId: boolean;
  milestones: CustomProjectMilestone[];
  handoff?: string;
  description: string;
  cover: ProjectCover;
  featuredMetricIds: string[];
  overallWeights: { metrics: number; todos: number };
  overallProgress: number | null;
  /** Presentation-only day-over-day change in overall progress, in percentage points. */
  progressDeltaFromYesterday?: number | null;
  metricBlockProgress: number | null;
  todoBlockProgress: number | null;
  projectTodos: ProjectTodoItem[];
  taskPath: string;
  /** File mtime is runtime evidence only; it is never written to sidecar/frontmatter. */
  taskModifiedAt: number;
  machineEvents: ProjectMachineEvent[];
  sidecar: ProjectSidecar;
  /** Legacy reference projection only; never an active new Todo dataset. */
  legacyReadOnly?: LegacyProjectReadOnlyState;
}

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(propertyText).join("、");
  return propertyText(value ?? "").trim();
}

function textArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(propertyText).filter(Boolean);
  const raw = propertyText(value ?? "").trim();
  return raw ? [raw] : [];
}

function cleanWikiTarget(value: string): string {
  const match = /\[\[([^|\]]+)/.exec(value);
  const target = match ? match[1] : value;
  return target.replace(/\.md$/, "").trim();
}

function firstValue(frontmatter: Record<string, unknown>, keys: string[]): unknown {
  const key = keys.find((candidate) => frontmatter[candidate] !== undefined && frontmatter[candidate] !== null && frontmatter[candidate] !== "");
  return key ? frontmatter[key] : undefined;
}

export async function loadProjects(app: App, settings: SmartHomepageSettings, createdFile?: TFile): Promise<ProjectItem[]> {
  if (createdFile && !legacyDailyTodoFenceEnabled(app.vault.adapter)) throw Error('缺少项目只读兼容保护。');
  const files = (createdFile ? [createdFile] : app.vault.getMarkdownFiles())
    .filter((file) => isProjectBodyPath(settings.projectFolder, file.path));
  const today = new Date();
  const projects: ProjectItem[] = [];

  for (const file of files) {
    if (await knownContextNote(app,file)) continue;
    const cache = app.metadataCache.getFileCache(file);
    let content = await markdownCacheFor(app).read(file);
    if (contextHeader(content)) continue;
    let sidecar: ProjectSidecar;
    let todoContent: string;
    let legacyReadOnly: LegacyProjectReadOnlyState | undefined;
    let archive: Awaited<ReturnType<typeof readProjectArchiveProjection>> | undefined;
    if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
      archive = await readProjectArchiveProjection(app, file, content, settings.defaultProjectReviewDays);
      ({ sidecar, todoContent, legacyReadOnly } = archive);
    } else {
      const migration = await ensureProjectStorageMigration(app, settings, file, content);
      content = migration.snapshot.bodyContent;
      sidecar = migration.snapshot.sidecar ?? await readProjectSidecar(app, migration.snapshot.projectId, settings.defaultProjectReviewDays);
      if (!sidecar) continue;
      sidecar = await ensureProjectTaskStorage(app, sidecar);
      todoContent = await readProjectTaskContent(app, sidecar.taskPath);
    }
    const taskModifiedAt = await projectTaskModifiedAt(app, sidecar.taskPath);
    const rawFrontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
    const parsed = parseFrontmatterSafe(rawFrontmatter);
    const frontmatter = (parsed ?? cache?.frontmatter ?? {}) as Record<string, unknown>;
    if (!frontmatter?.["项目类型"]) continue;
    const dueDate = parseDate(frontmatter["计划日期"]);
    const startDate = parseDate(frontmatter["起始日期"]);
    const completedRaw = frontmatter["完成情况"];
    const status = text(frontmatter["状态"]);
    const normalizedStatus = normalizeProjectStatus(status, completedRaw);
    const completed = normalizedStatus === "已完成";
    const abolished = normalizedStatus === "废止";
    const persistentId = text(firstValue(frontmatter, ["项目ID", "id"]));
    const metrics = archive?.metrics ?? sidecar.metrics.map(runtimeMetricFromSidecar);
    const metricRecords = archive?.records ?? sidecar.records.map(runtimeRecordFromSidecar);
    const metricEvaluations = evaluateProjectMetrics(metrics, metricRecords, formatDate(today));
    // Project history and metrics remain sourced from their original owners;
    // the legacy task list is excluded only from the fresh active projection.
    const projectTodos = legacyTodoRetiredForActiveView(app.vault.adapter) ? [] : parseProjectTodoMarkdown(todoContent);
    const overall = calculateProjectOverallProgress(metricEvaluations, projectTodos, sidecar.weights);
    projects.push({
      file,
      id: normalizePath(file.path),
      name: file.basename,
      type: text(frontmatter["项目类型"]) || "未分类",
      nature: text(frontmatter["项目性质"]) || "未定",
      linkTargets: textArray(frontmatter["项目联系"])
        .map(cleanWikiTarget)
        .filter(Boolean),
      retention: frontmatter["项目保留状态"] === "archived" || frontmatter["项目保留状态"] === "deleted"
        ? frontmatter["项目保留状态"] : undefined,
      phaseOnePlan: readProgressPlan(frontmatter["项目评价一期"]),
      phaseOneReopenedAt: typeof frontmatter["项目重新打开时间"] === "string" ? frontmatter["项目重新打开时间"] : undefined,
      startDate,
      dueDate,
      remainingDays: dueDate ? daysBetween(today, dueDate) : null,
      metrics,
      metricRecords,
      metricEvaluations,
      primaryMetricId: text(firstValue(frontmatter, ["项目主指标", "primaryMetricId"])) || undefined,
      completionEligible: false,
      semanticSummary: "",
      frontmatterCompleted: completed,
      completed,
      completedAt: text(firstValue(frontmatter, ["结项日期", "completedAt"])),
      historicalCompletionDate: "",
      lastEvaluationSnapshot: lastProjectEvaluation(frontmatter["项目结项评价"]),
      effectiveProgress: null,
      lifecycleState: abolished ? "abolished" : completed ? "completed" : "running",
      completionConditionCompleted: 0,
      completionConditionTotal: 0,
      abolished,
      sourceStatus: normalizedStatus,
      status: normalizedStatus
      ,stableId: persistentId || normalizePath(file.path),
      runtimeKey: persistentId || normalizePath(file.path),
      hasPersistentId: Boolean(persistentId),
      milestones: parseProjectMilestones(firstValue(frontmatter, ["里程碑", "milestones"])),
      handoff: sidecar.handoff,
      description: sidecar.description,
      cover: sidecar.cover,
      featuredMetricIds: sidecar.featuredMetricIds.slice(0, 2),
      overallWeights: sidecar.weights,
      overallProgress: overall.value,
      progressDeltaFromYesterday: null,
      metricBlockProgress: overall.metricBlock,
      todoBlockProgress: overall.todoBlock,
      projectTodos,
      taskPath: sidecar.taskPath,
      taskModifiedAt,
      machineEvents: sidecar.events,
      sidecar,
      ...(legacyReadOnly ? { legacyReadOnly } : {})
    });
  }

  // Only projects explicitly opted into Focus require history I/O.
  // Do not persist these derived rows into Project Sidecars: archived Focus
  // sessions and their immutable revisions remain the sole automatic owner.
  if (projects.some(project => project.metrics.some(metric => metric.focusAutoTrack))) {
    const history = await new FocusStore(app.vault.adapter).history();
    const automaticByProject = linkedFocusMetricRecordsByProject(projects, history);
    for (const project of projects) {
      const automatic = automaticByProject.get(project.stableId) ?? [];
      if (!automatic.length) continue;
      project.metricRecords.push(...automatic);
      project.metricRecords.sort((a, b) => a.date.localeCompare(b.date) || a.metricId.localeCompare(b.metricId) || a.line - b.line);
      project.metricEvaluations = evaluateProjectMetrics(project.metrics, project.metricRecords, formatDate(today));
      const overall = calculateProjectOverallProgress(project.metricEvaluations, project.projectTodos, project.sidecar.weights);
      project.overallProgress = overall.value;
      project.metricBlockProgress = overall.metricBlock;
      project.todoBlockProgress = overall.todoBlock;
    }
  }
  projects.forEach((project) => { project.runtimeKey = projectRuntimeIdentityKey(project, projects); });
  projects.forEach((project) => { project.effectiveProgress = project.overallProgress; });

  // A newly allocated identity has no progress history. Avoid reading the global snapshot.
  if (createdFile) return projects;
  try {
    const deltas = legacyDailyTodoFenceEnabled(app.vault.adapter)
      ? await readProjectProgressDeltas(app.vault.adapter, formatDate(today))
      : await observeProjectProgress(
      app.vault.adapter,
      formatDate(today),
      projects.map((project) => ({ projectId: project.stableId, value: project.overallProgress }))
    );
    projects.forEach((project) => {
      project.progressDeltaFromYesterday = deltas.get(project.stableId) ?? null;
    });
  } catch (error) {
    console.warn("[Smart WorkSpace] project progress snapshot skipped", error);
  }

  return projects.sort((a, b) => {
    if (a.type !== b.type) return a.type.localeCompare(b.type, "zh-Hans-CN");
    const ad = a.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bd = b.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return ad - bd || a.name.localeCompare(b.name, "zh-Hans-CN");
  });
}

function parseProjectMilestones(value: unknown): CustomProjectMilestone[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    const raw = item as Record<string, unknown>;
    const threshold = raw.threshold ?? raw["阈值"];
    const numeric = threshold === null || threshold === undefined || threshold === "" ? null : Number(threshold);
    return {
      id: propertyText(raw.id ?? `milestone-${index + 1}`).trim(),
      name: propertyText(raw.name ?? raw["名称"] ?? "未命名节点").trim(),
      threshold: numeric !== null && Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : null,
      completed: raw.completed === true || raw["完成"] === true
    };
  }).filter((item) => item.id && item.name);
}

function parseFrontmatterSafe(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return parseYaml(raw) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/**
 * 更新项目 frontmatter 属性（一次提交一个 patch，走 processFrontMatter，
 * 禁止手写字符串正则改 YAML）。
 */
export async function updateProjectProperties(app: App, file: TFile, patch: Record<string, unknown>): Promise<void> {
  await app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
    assertFrontmatter(frontmatter);
    Object.entries(patch).forEach(([key, value]) => {
      if (value === undefined || value === null || value === "") {
        delete frontmatter[key];
      } else {
        frontmatter[key] = value;
      }
    });
  });
}

/** 仅在项目第一次产生历程相关事件时调用，避免升级时批量改写 Vault。 */
export async function ensureProjectStableId(app: App, project: Pick<ProjectItem, "file" | "stableId" | "hasPersistentId">): Promise<string> {
  if (project.hasPersistentId) return project.stableId;
  const id = createProjectStableId();
  await updateProjectProperties(app, project.file, { "项目ID": id });
  return id;
}

/** 新建项目的完整表单值。 */
export type ProjectCreateValue = ProjectCreateDraft;

/** 项目创建 Modal 的预选选项。 */
export interface ProjectCreateOptions {
  types: string[];
  natures: string[];
  projects: string[];
  folders: string[];
  allowRoot?: boolean;
  rootLabel?: string;
}

/**
 * 创建项目文件：先建文件再写 frontmatter（processFrontMatter），
 * 文件名用安全命名思想避免覆盖同名文件。
 * 正文生成不带编号的 # 项目正文 与 # 项目日志，由 Number Headings 处理编号。
 */
export async function createProjectFile(app: App, settings: SmartHomepageSettings, value: ProjectCreateValue): Promise<TFile | null> {
  const folder = normalizePath(`${settings.projectFolder}/${value.folder}`.replace(/\/+$/, ""));
  await app.vault.adapter.mkdir(folder);
  const safeBase = value.name.replace(/[\\/:*?"<>|]/g, "-");
  let index = 0;
  let path = "";
  while (true) {
    const suffix = index === 0 ? "" : `-${index + 1}`;
    const candidate = normalizePath(`${folder}/${safeBase}${suffix}.md`);
    if (!app.vault.getAbstractFileByPath(candidate)) { path = candidate; break; }
    index++;
  }
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    const raw = projectCreateMarkdown(value, createProjectStableId());
    const file = await app.vault.create(path, raw);
    if (await app.vault.read(file) !== raw) throw new Error('New Project source verification failed');
    return file;
  }
  const file = await app.vault.create(path, `# 项目正文\n`);
  await app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
    assertFrontmatter(frontmatter);
    Object.assign(frontmatter, buildProjectCreateFrontmatter(value), { "项目ID": createProjectStableId() });
  });
  const migration = await ensureProjectStorageMigration(app, settings, file, await app.vault.read(file));
  await updateProjectPresentationSidecar(app, migration.snapshot.projectId, value.description ?? "", value.coverKind === "image"
    ? { kind: "image", path: value.coverPath }
    : projectIconCover(value.coverIcon, value.coverTone));
  return file;
}
