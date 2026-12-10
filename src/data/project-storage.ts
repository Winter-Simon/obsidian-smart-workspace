import { isRendererRecord } from "../utils/desktop-runtime";
import { propertyText } from "../utils/property-text";
import { serializeOwnerWrite } from "../utils/serialized-write";
import { trackVaultOperation } from "./vault-write-lifecycle";
import { replaceLegacyMigrationSource } from "./legacy-migration-source";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { assertLegacyProjectTodoUnchanged } from "./project-todo-fence";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { formatDate } from "../utils/date";
import { findHeadingSection, parseSemanticHeading } from "../utils/markdown";
import { parseProjectLogs, projectLogTimeline } from "./dossier-logic";
import { createProjectStableId } from "./project-identity";
import { inheritSharedMachineOrigin, readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "./machine-sync-store";
import {
  aggregateMetricRecords,
  parseProjectMetricDefinitions,
  parseProjectMetricRecords,
  recordsForWindow,
  type NumericMetricDefinition,
  type NumericMetricRecord
} from "./project-metrics";
import { parseProjectOccurrences } from "./project-occurrences";
import { parseProjectTasks, type ProjectTask } from "./project-tasks";
import { stripLegacyTodoMetadata } from "./project-progress";
import { projectTaskStorePath, readProjectTaskContent, removeProjectTaskContent, updateProjectTaskContent, writeProjectTaskContent } from "./project-task-store";
import type { ProjectTodoDisplayState } from "./project-todo-display-state";

export const PROJECT_SIDECAR_SCHEMA_VERSION = 2;
export const PROJECT_SIDECAR_FOLDER = ".smart-workspace/projects";
export const PROJECT_MIGRATION_BACKUP_FOLDER = ".smart-workspace/backups/project-storage-0130";

export interface ProjectCover {
  kind: "preset" | "image";
  icon?: string;
  tone?: "slate" | "violet" | "indigo" | "blue" | "sky" | "cyan" | "green" | "mint" | "yellow" | "amber" | "orange" | "red" | "rose" | "pink" | "brown";
  path?: string;
}

export interface ProjectMachineEvent {
  id: string;
  date: string;
  kind: "created" | "established" | "target-changed" | "deadline-changed" | "eligible" | "completed" | "abolished" | "restored" | "note";
  title: string;
  summary: string;
}

export type ProjectSidecarMetric = Omit<NumericMetricDefinition, "dataKind" | "current" | "legacy">;
export interface ProjectSidecarRecord extends Omit<NumericMetricRecord, "line"> {
  line?: number;
  source?: string;
}
export interface ProjectProgressPlan {
  version?: 1 | 2;
  members: Array<{ kind: 'metric'; metricId: string; includeInProgress?: boolean; weight: number; requiredForCompletion: boolean } |
    { kind: 'todo'; todoId: string; includeInProgress?: boolean; weight: number; requiredForCompletion: boolean }>;
}

export interface ProjectLegacyArchive {
  recurringTasks: ProjectTask[];
  metricDeltaTasks: ProjectTask[];
  occurrences: ReturnType<typeof parseProjectOccurrences>;
  projectLogs: ReturnType<typeof parseProjectLogs>;
  completionStrategy: unknown;
}

export interface ProjectMigrationReport {
  retiredRecurringTasks: string[];
  retiredMetricDeltaTasks: string[];
  taskCount: number;
  recordCount: number;
  needsBaselineConfirmation: string[];
}

export interface ProjectSidecar {
  schemaVersion: 2;
  projectId: string;
  bodyPath: string;
  taskPath: string;
  todoDisplay?: ProjectTodoDisplayState;
  handoff?: string;
  description: string;
  cover: ProjectCover;
  weights: { metrics: number; todos: number };
  progressPlan?: ProjectProgressPlan;
  featuredMetricIds: string[];
  metrics: ProjectSidecarMetric[];
  records: ProjectSidecarRecord[];
  events: ProjectMachineEvent[];
  reviewPolicy: { intervalDays: number; lastReviewedDate: string | null };
  legacyArchive: ProjectLegacyArchive;
  migration: {
    version: "0.13.0";
    status: "writing" | "complete";
    backupPath: string;
    migratedAt: string;
    report: ProjectMigrationReport;
  };
}

export interface ProjectMigrationSnapshot {
  projectId: string;
  bodyPath: string;
  taskPath: string;
  sidecarPath: string;
  backupPath: string;
  bodyContent: string;
  todoContent: string;
  sidecar: ProjectSidecar;
}

export interface ProjectMigrationResult {
  changed: boolean;
  snapshot: ProjectMigrationSnapshot;
}

export function projectSidecarPath(projectId: string): string {
  return normalizePath(`${PROJECT_SIDECAR_FOLDER}/${safeProjectId(projectId)}.json`);
}

export function projectTodoPath(projectId: string): string {
  return projectTaskStorePath(projectId);
}

export function legacyProjectTodoPath(bodyPath: string): string {
  const normalized = normalizePath(bodyPath);
  const slash = normalized.lastIndexOf("/");
  const folder = slash >= 0 ? normalized.slice(0, slash) : "";
  const basename = normalized.slice(slash + 1).replace(/\.md$/i, "");
  return normalizePath(`${folder ? `${folder}/` : ""}_tasks/${basename}.md`);
}

export function projectMigrationBackupPath(projectId: string): string {
  return normalizePath(`${PROJECT_MIGRATION_BACKUP_FOLDER}/${safeProjectId(projectId)}.md`);
}

export function buildProjectMigrationSnapshot(
  source: string,
  bodyPath: string,
  options: { projectId?: string; migrationDate?: string; frontmatter?: Record<string, unknown>; reviewIntervalDays?: number } = {}
): ProjectMigrationSnapshot {
  const frontmatter = options.frontmatter ?? parseFrontmatter(source);
  const projectId = text(frontmatter["项目ID"] ?? frontmatter.id) || options.projectId || createProjectStableId();
  const migrationDate = options.migrationDate ?? formatDate(new Date());
  const tasks = parseProjectTasks(source);
  const ordinary = tasks.filter((task) => task.kind !== "metric-delta");
  const recurring = ordinary.filter((task) => Boolean(task.recurrence));
  const metricDelta = tasks.filter((task) => task.kind === "metric-delta");
  const records = parseProjectMetricRecords(source);
  const legacyMetrics = legacyMetricInputs(frontmatter);
  const parsedMetrics = parseProjectMetricDefinitions(frontmatter, legacyMetrics);
  const migrated = migrateMetrics(parsedMetrics, records, migrationDate);
  const taskPath = projectTodoPath(projectId);
  const backupPath = projectMigrationBackupPath(projectId);
  const logs = parseProjectLogs(source);
  const events = substantiveEvents(logs, frontmatter, migrationDate, projectId);
  const report: ProjectMigrationReport = {
    retiredRecurringTasks: recurring.map((task) => task.title),
    retiredMetricDeltaTasks: metricDelta.map((task) => task.title),
    taskCount: ordinary.length,
    recordCount: migrated.records.length,
    needsBaselineConfirmation: migrated.metrics.filter((metric) => metric.needsBaselineConfirmation).map((metric) => metric.name)
  };
  const sidecar: ProjectSidecar = {
    schemaVersion: PROJECT_SIDECAR_SCHEMA_VERSION,
    projectId,
    bodyPath: normalizePath(bodyPath),
    taskPath,
    handoff: text(frontmatter['项目交接']),
    description: text(frontmatter["项目描述"] ?? frontmatter.description) || inferDescription(source),
    cover: defaultProjectCover(text(frontmatter["项目类型"])),
    weights: { metrics: 0.7, todos: 0.3 },
    progressPlan: readProgressPlan(frontmatter['项目进度构成']),
    featuredMetricIds: featuredMetricIds(frontmatter, migrated.metrics),
    metrics: migrated.metrics.map(toSidecarMetric),
    records: migrated.records.map((record) => ({ ...record })),
    events,
    reviewPolicy: {
      intervalDays: normalizeReviewInterval(options.reviewIntervalDays ?? 7),
      lastReviewedDate: dateOnly(text(frontmatter["起始日期"]))
    },
    legacyArchive: {
      recurringTasks: recurring,
      metricDeltaTasks: metricDelta,
      occurrences: parseProjectOccurrences(source),
      projectLogs: logs,
      completionStrategy: frontmatter["结项策略"] ?? frontmatter.completionStrategy ?? null
    },
    migration: { version: "0.13.0", status: "writing", backupPath, migratedAt: migrationDate, report }
  };
  return {
    projectId,
    bodyPath: normalizePath(bodyPath),
    taskPath,
    sidecarPath: projectSidecarPath(projectId),
    backupPath,
    bodyContent: cleanProjectBody(source, projectId),
    todoContent: buildPlainProjectTodo(projectId, ordinary),
    sidecar
  };
}

async function recoverMigrationId(app: App, bodyPath: string): Promise<string> {
  const adapter = app.vault.adapter;
  const matches: string[] = [];
  if (await adapter.exists(PROJECT_SIDECAR_FOLDER)) {
    for (const path of (await adapter.list(PROJECT_SIDECAR_FOLDER)).files.filter(p => p.endsWith('.json'))) {
      const item: unknown = JSON.parse(await adapter.read(path));
      if (isRendererRecord(item) && item.bodyPath === bodyPath && isRendererRecord(item.migration)
        && item.migration.status === 'writing' && typeof item.projectId === 'string') matches.push(item.projectId);
    }
  }
  if (matches.length > 1) throw new Error(`Project migration identity conflict: ${bodyPath}`);
  if (matches.length) return matches[0];
  // Before the first sidecar exists, the immutable backup must be discoverable by path alone.
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizePath(bodyPath)));
  const base = 'project-' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  let id = base;
  for (let index = 2; await adapter.exists(projectSidecarPath(id)); index++) id = base + '-' + index;
  return id;
}

/**
 * Safe migration transaction: parse source -> backup -> sidecar -> todo -> body -> verify -> complete marker.
 * A writing sidecar is deliberately detectable and resumes from the immutable backup.
 */
export const ensureProjectStorageMigration = trackVaultOperation('project-storage:ensureProjectStorageMigration', (
  app: App, settings: Pick<SmartHomepageSettings, "projectFolder" | "defaultProjectReviewDays">, file: TFile, source: string
) => serializeOwnerWrite(app.vault.adapter, file.path, () => migrateProject(app, settings, file, source)));

async function migrateProject(
  app: App,
  settings: Pick<SmartHomepageSettings, "projectFolder" | "defaultProjectReviewDays">,
  file: TFile,
  source: string
): Promise<ProjectMigrationResult> {
  const initialFrontmatter = parseFrontmatter(source);
  const initialId = text(initialFrontmatter["项目ID"] ?? initialFrontmatter.id);
  const id = initialId || (legacyDailyTodoFenceEnabled(app.vault.adapter) ? '' : await recoverMigrationId(app, file.path));
  const existing = id ? await readProjectSidecar(app, id, settings.defaultProjectReviewDays) : null;
  if (!existing && id && await app.vault.adapter.exists(projectSidecarPath(id)))
    throw new Error(`Project migration sidecar is unreadable: ${id}`);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    if (!existing || existing.migration.status !== 'complete')
      throw new Error('Legacy Project migration blocked: preserve original sources; compatibility baseline is unavailable');
    return { changed: false, snapshot: snapshotFromCompletedSidecar(existing, source) };
  }
  if (existing?.migration.status === "complete") {
    if (await shouldCleanCompletedLegacyDescription(app, existing)) {
      assertLegacyTodoWriteAllowed(app.vault.adapter);
      const cleaned = { ...existing, description: "" };
      if (sharedMachineJournalEnabled(app.vault.adapter))
        await writeSyncedMachineStore(app.vault.adapter, projectSidecarPath(existing.projectId),
          inheritSharedMachineOrigin(existing, cleaned), () => readLegacyProjectSidecar(app, existing.projectId, settings.defaultProjectReviewDays).then(x => x!));
      else await app.vault.adapter.write(projectSidecarPath(existing.projectId), `${JSON.stringify(cleaned, null, 2)}\n`);
      return { changed: true, snapshot: snapshotFromCompletedSidecar(cleaned, source) };
    }
    return { changed: false, snapshot: snapshotFromCompletedSidecar(existing, source) };
  }

  const backupPath = projectMigrationBackupPath(id);
  const hasBackup = await app.vault.adapter.exists(backupPath);
  if (existing && (!hasBackup || existing.bodyPath !== file.path || existing.migration.backupPath !== backupPath))
    throw new Error(`Project migration backup or identity mismatch: ${file.path}`);
  const migrationSource = hasBackup ? await app.vault.adapter.read(backupPath) : source;
  const snapshot = buildProjectMigrationSnapshot(migrationSource, file.path, { projectId: id,
    migrationDate: existing?.migration.migratedAt, reviewIntervalDays: settings.defaultProjectReviewDays });
  if ((source !== migrationSource && source !== snapshot.bodyContent) || await app.vault.read(file) !== source)
    throw new Error(`Project source changed during interrupted migration: ${file.path}`);
  if (await app.vault.adapter.exists(snapshot.taskPath) && await readProjectTaskContent(app, snapshot.taskPath) !== snapshot.todoContent)
    throw new Error(`Project task content changed during migration: ${snapshot.taskPath}`);
  await ensureAdapterFolder(app, PROJECT_MIGRATION_BACKUP_FOLDER);
  if (!await app.vault.adapter.exists(snapshot.backupPath)) {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    await app.vault.adapter.write(snapshot.backupPath, migrationSource);
  }
  await ensureAdapterFolder(app, PROJECT_SIDECAR_FOLDER);
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  await app.vault.adapter.write(snapshot.sidecarPath, stableJson(snapshot.sidecar));
  await writeMarkdownFile(app, snapshot.taskPath, snapshot.todoContent);
  await replaceLegacyMigrationSource(app, file, source, snapshot.bodyContent);

  const [writtenBody, writtenTodo, writtenSidecarRaw] = await Promise.all([
    app.vault.read(file),
    app.vault.adapter.read(snapshot.taskPath),
    app.vault.adapter.read(snapshot.sidecarPath)
  ]);
  validateMigration(snapshot, writtenBody, writtenTodo, writtenSidecarRaw);
  snapshot.sidecar.migration.status = "complete";
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  await app.vault.adapter.write(snapshot.sidecarPath, stableJson(snapshot.sidecar));
  return { changed: true, snapshot };
}

export function legacyProjectWeights(metadata: Record<string, unknown>): ProjectSidecar['weights'] {
  const value = metadata['项目进度权重'] as ProjectSidecar['weights'] | undefined;
  return value && Number.isFinite(value.metrics) && Number.isFinite(value.todos) ? value : { metrics: 0.7, todos: 0.3 };
}
export function legacyProjectEvents(metadata: Record<string, unknown>): ProjectMachineEvent[] {
  const value = metadata['项目事件'];
  return Array.isArray(value) ? value.filter((item: unknown): item is ProjectMachineEvent => isRendererRecord(item) && ['id', 'date', 'kind', 'title', 'summary'].every(key => typeof item[key] === 'string')) : [];
}

export function legacyProjectMetricDefinitions(frontmatter: Record<string, unknown>): NumericMetricDefinition[] {
  return parseProjectMetricDefinitions(frontmatter, legacyMetricInputs(frontmatter));
}

export interface LegacyProjectReadOnlyState {
  reason: 'missing-sidecar' | 'incomplete-sidecar' | 'invalid-sidecar' | 'missing-task-source' | 'sidecar-conflict';
  sourcePath: string;
}
export interface ProjectArchiveProjection {
  sidecar: ProjectSidecar;
  todoContent: string;
  metrics: NumericMetricDefinition[];
  records: NumericMetricRecord[];
  legacyReadOnly?: LegacyProjectReadOnlyState;
}
/** Compatibility read only: no migration plan, ID generation, metric seeds or source repairs. */
export const readProjectArchiveProjection = trackVaultOperation('project-storage:readProjectArchiveProjection', async function readProjectArchiveProjection(
  app: App, file: TFile, source: string, defaultReviewDays: number = 7
): Promise<ProjectArchiveProjection> {
  const frontmatter = parseFrontmatter(source);
  const id = text(frontmatter['项目ID'] ?? frontmatter.id);
  let sidecar: ProjectSidecar | null = null;
  let reason: LegacyProjectReadOnlyState['reason'] = 'missing-sidecar';
  if (id) {
    try {
      sidecar = await readProjectSidecar(app, id, defaultReviewDays);
      if (!sidecar && await app.vault.adapter.exists(projectSidecarPath(id))) reason = 'invalid-sidecar';
    } catch { reason = 'sidecar-conflict'; }
  }
  const valid = sidecar && Array.isArray(sidecar.metrics) && Array.isArray(sidecar.records)
    && Array.isArray(sidecar.events) && Array.isArray(sidecar.featuredMetricIds) && sidecar.weights && sidecar.reviewPolicy
    && Number.isFinite(sidecar.weights.metrics) && Number.isFinite(sidecar.weights.todos)
    && sidecar.metrics.every(metric => metric && typeof metric.id === 'string' && metric.window && typeof metric.window.kind === 'string')
    && sidecar.records.every(record => record && typeof record.metricId === 'string' && typeof record.date === 'string' && Number.isFinite(record.value))
    && sidecar.cover && sidecar.legacyArchive && sidecar.migration && ['complete', 'writing'].includes(sidecar.migration.status)
    && typeof sidecar.taskPath === 'string';
  if (valid && sidecar) {
    if (sidecar.migration.status === 'complete') {
      try {
        const todoContent = await readProjectTaskContent(app, sidecar.taskPath);
        return { sidecar, todoContent, metrics: sidecar.metrics.map(runtimeMetricFromSidecar), records: sidecar.records.map(runtimeRecordFromSidecar) };
      } catch {
        // A missing/unreadable archive is not permission to regenerate it from backups.
        return { sidecar, todoContent: source, metrics: sidecar.metrics.map(runtimeMetricFromSidecar),
          records: sidecar.records.map(runtimeRecordFromSidecar), legacyReadOnly: { reason: 'missing-task-source', sourcePath: sidecar.taskPath } };
      }
    }
    let todoContent = source;
    try { todoContent = await readProjectTaskContent(app, sidecar.taskPath); } catch { /* Keep the available original body. */ }
    return { sidecar, todoContent, metrics: sidecar.metrics.map(runtimeMetricFromSidecar), records: sidecar.records.map(runtimeRecordFromSidecar),
      legacyReadOnly: { reason: 'incomplete-sidecar', sourcePath: sidecar.taskPath } };
  } else if (sidecar) reason = 'invalid-sidecar';
  const metrics = legacyProjectMetricDefinitions(frontmatter);
  const records = parseProjectMetricRecords(source), tasks = parseProjectTasks(source), logs = parseProjectLogs(source);
  // This temporary interface projection is explicitly incomplete and cannot be published by updateProjectSidecar.
  // A project without a persistent ID keeps its existing path locator; it receives no invented persistent identity.
  const projectId = id || normalizePath(file.path);
  const persistedEvents = legacyProjectEvents(frontmatter);
  const inferredEvents = substantiveEvents(logs, frontmatter, '', projectId).filter(event => !persistedEvents.some(item =>
    item.id === event.id || (item.kind === event.kind && item.date === event.date && ['created', 'completed'].includes(event.kind))));
  const projected: ProjectSidecar = {
    schemaVersion: 2, projectId, bodyPath: file.path, taskPath: file.path,
    handoff: text(frontmatter['项目交接']),
    description: text(frontmatter['项目描述'] ?? frontmatter.description) || inferDescription(source),
    cover: (frontmatter['项目封面'] as ProjectCover | undefined) ?? defaultProjectCover(text(frontmatter['项目类型'])), weights: legacyProjectWeights(frontmatter),
    featuredMetricIds: Array.isArray(frontmatter['项目展示指标']) ? (frontmatter['项目展示指标'] as string[]).filter(id => metrics.some(metric => metric.id === id)).slice(0, 2) : featuredMetricIds(frontmatter, metrics), metrics: metrics.map(toSidecarMetric), records,
    events: [...persistedEvents, ...inferredEvents],
    progressPlan: readProgressPlan(frontmatter['项目进度构成']),
    reviewPolicy: { intervalDays: normalizeReviewInterval(frontmatter['项目审议周期'] ?? defaultReviewDays), lastReviewedDate: dateOnly(text(frontmatter['项目上次审议日期'] ?? frontmatter['起始日期'])) },
    legacyArchive: { recurringTasks: tasks.filter(task => Boolean(task.recurrence)), metricDeltaTasks: tasks.filter(task => task.kind === 'metric-delta'),
      occurrences: parseProjectOccurrences(source), projectLogs: logs, completionStrategy: frontmatter['结项策略'] ?? frontmatter.completionStrategy ?? null },
    migration: { version: '0.13.0', status: 'writing', backupPath: '', migratedAt: '', report: {
      retiredRecurringTasks: [], retiredMetricDeltaTasks: [], taskCount: tasks.length, recordCount: records.length, needsBaselineConfirmation: [] } }
  };
  return { sidecar: projected, metrics, records, todoContent: source, legacyReadOnly: { reason, sourcePath: file.path } };
});

export function readProgressPlan(value: unknown): ProjectProgressPlan | undefined {
  if (!value || typeof value !== 'object' || !('members' in value) || !Array.isArray(value.members)) return undefined;
  const source = value as { version?: unknown; members: unknown[] };
  if (source.version !== undefined && source.version !== 1 && source.version !== 2) return undefined;
  const version: 1 | 2 = source.version === 2 ? 2 : 1;
  const valid = source.members.every(raw => {
    if (!raw || typeof raw !== 'object') return false;
    const member = raw as Record<string, unknown>;
    const identity = member.kind === 'todo' && typeof member.todoId === 'string' ||
      member.kind === 'metric' && typeof member.metricId === 'string';
    return identity && Number.isFinite(member.weight) && Number(member.weight) >= 0 && Number(member.weight) <= 100 &&
      typeof member.requiredForCompletion === 'boolean' &&
      (version === 1 || typeof member.includeInProgress === 'boolean');
  });
  return valid ? { ...(source.version === undefined ? {} : { version }), members: source.members as ProjectProgressPlan['members'] } : undefined;
}

export const readProjectSidecar = trackVaultOperation('project-storage:readProjectSidecar', async function readProjectSidecar(app: App, projectId: string, defaultReviewDays: number = 7): Promise<ProjectSidecar | null> {
  const source = await readLegacyProjectSidecar(app, projectId, defaultReviewDays);
  return source ? readSyncedMachineStore(app.vault.adapter, projectSidecarPath(projectId), source) : null;
});

async function readLegacyProjectSidecar(app: App, projectId: string, defaultReviewDays = 7): Promise<ProjectSidecar | null> {
  const path = projectSidecarPath(projectId);
  if (!await app.vault.adapter.exists(path)) return null;
  let parsed: Omit<ProjectSidecar, "schemaVersion" | "reviewPolicy"> & { schemaVersion: number; reviewPolicy?: ProjectSidecar["reviewPolicy"] };
  try {
    parsed = JSON.parse(await app.vault.adapter.read(path)) as typeof parsed;
  } catch {
    return null;
  }
  if (parsed.projectId !== projectId || ![1, PROJECT_SIDECAR_SCHEMA_VERSION].includes(parsed.schemaVersion)) return null;
  if (parsed.schemaVersion === 1 || !parsed.reviewPolicy) {
    let anchor: string | null = null;
    if (parsed.bodyPath && await app.vault.adapter.exists(parsed.bodyPath)) {
      const body = await app.vault.adapter.read(parsed.bodyPath);
      anchor = dateOnly(text(parseFrontmatter(body)["起始日期"]));
    }
    const migrated = {
      ...parsed,
      schemaVersion: PROJECT_SIDECAR_SCHEMA_VERSION,
      reviewPolicy: { intervalDays: normalizeReviewInterval(defaultReviewDays), lastReviewedDate: anchor }
    } as ProjectSidecar;
    // Invalid input can be a compatibility miss. A failed repair is a failed
    // write and must reach its caller and the operation's drain outcome.
    if (!sharedMachineJournalEnabled(app.vault.adapter) && !legacyDailyTodoFenceEnabled(app.vault.adapter)) await app.vault.adapter.write(path, stableJson(migrated));
    return migrated;
  }
  parsed.reviewPolicy = {
    intervalDays: normalizeReviewInterval(parsed.reviewPolicy.intervalDays),
    lastReviewedDate: dateOnly(parsed.reviewPolicy.lastReviewedDate)
  };
  return parsed as ProjectSidecar;
}

export const ensureProjectTaskStorage = trackVaultOperation('project-storage:ensureProjectTaskStorage', async function ensureProjectTaskStorage(app: App, sidecar: ProjectSidecar): Promise<ProjectSidecar> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return sidecar;
  const canonicalTaskPath = await ensureCanonicalProjectTaskStorage(app, sidecar);
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (canonicalTaskPath === sidecar.taskPath) return sidecar;
  const migrated = { ...sidecar, taskPath: canonicalTaskPath };
  if (sharedMachineJournalEnabled(app.vault.adapter))
    await writeSyncedMachineStore(app.vault.adapter, projectSidecarPath(sidecar.projectId),
      inheritSharedMachineOrigin(sidecar, migrated), () => readLegacyProjectSidecar(app, sidecar.projectId).then(x => x!));
  else await app.vault.adapter.write(projectSidecarPath(sidecar.projectId), stableJson(migrated));
  return migrated;
});

const pendingSidecarWrites = new WeakMap<object, Map<string, Promise<ProjectSidecar>>>();

export interface ProjectSidecarWriteOptions { allowIncompleteNonTodo?: boolean; }
export const updateProjectSidecar = trackVaultOperation('project-storage:updateProjectSidecar', function updateProjectSidecar(app: App, projectId: string, mutate: (sidecar: ProjectSidecar) => void, options: ProjectSidecarWriteOptions = {}): Promise<ProjectSidecar> {
  let pending = pendingSidecarWrites.get(app.vault.adapter);
  if (!pending) { pending = new Map(); pendingSidecarWrites.set(app.vault.adapter, pending); }
  const write = (pending.get(projectId) ?? Promise.resolve()).catch(() => {}).then(() => performProjectSidecarUpdate(app, projectId, mutate, options));
  pending.set(projectId, write);
  void write.finally(() => { if (pending.get(projectId) === write) pending.delete(projectId); }).catch(() => {});
  return write;
});

async function performProjectSidecarUpdate(app: App, projectId: string, mutate: (sidecar: ProjectSidecar) => void, options: ProjectSidecarWriteOptions): Promise<ProjectSidecar> {
  const sidecar = await readProjectSidecar(app, projectId);
  const incompleteAllowed = options.allowIncompleteNonTodo && legacyDailyTodoFenceEnabled(app.vault.adapter) && sidecar?.migration.status === "writing";
  if (!sidecar || (sidecar.migration.status !== "complete" && !incompleteAllowed)) throw new Error(`Project sidecar is unavailable: ${projectId}`);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter) && !sharedMachineJournalEnabled(app.vault.adapter))
    throw new Error('Project Todo fence requires shared Journal; original JSON cannot be rewritten');
  const before = JSON.parse(JSON.stringify(sidecar)) as ProjectSidecar;
  mutate(sidecar);
  assertLegacyProjectTodoUnchanged(app.vault.adapter, projectSidecarPath(projectId), before, sidecar);
  sidecar.metrics = sidecar.metrics.map((metric) => ({ ...metric, weight: Math.max(0, Number(metric.weight) || 0) }));
  if (sharedMachineJournalEnabled(app.vault.adapter))
    return await writeSyncedMachineStore(app.vault.adapter, projectSidecarPath(projectId), sidecar,
      () => readLegacyProjectSidecar(app, projectId).then(x => x!));
  const serialized = stableJson(sidecar);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter))
    throw new Error('Project Todo fence requires shared Journal; in-flight original JSON write blocked');
  await app.vault.adapter.write(projectSidecarPath(projectId), serialized);
  if (await app.vault.adapter.read(projectSidecarPath(projectId)) !== serialized) throw new Error("项目侧车保存验证失败，请保留原数据。");
  return sidecar;
}

/** Stable machine-event upsert; ProjectSidecar.events remains the structural fact owner. */
export const upsertProjectMachineEvent = trackVaultOperation('project-storage:upsertProjectMachineEvent', async function upsertProjectMachineEvent(app: App, projectId: string, event: ProjectMachineEvent, options: ProjectSidecarWriteOptions = {}): Promise<ProjectSidecar> {
  return updateProjectSidecar(app, projectId, (sidecar) => {
    sidecar.events = [
      event,
      ...sidecar.events.filter((candidate) => candidate.id !== event.id)
    ].sort((left, right) => right.date.localeCompare(left.date));
  }, options);
});

export const updateProjectReviewPolicy = trackVaultOperation('project-storage:updateProjectReviewPolicy', async function updateProjectReviewPolicy(
  app: App,
  projectId: string,
  patch: Partial<ProjectSidecar["reviewPolicy"]>,
  options: ProjectSidecarWriteOptions = {}
): Promise<ProjectSidecar> {
  return updateProjectSidecar(app, projectId, (sidecar) => {
    sidecar.reviewPolicy = {
      intervalDays: normalizeReviewInterval(patch.intervalDays ?? sidecar.reviewPolicy.intervalDays),
      lastReviewedDate: patch.lastReviewedDate === undefined ? sidecar.reviewPolicy.lastReviewedDate : dateOnly(patch.lastReviewedDate)
    };
  }, options);
});

export const saveProjectMetricsToSidecar = trackVaultOperation('project-storage:saveProjectMetricsToSidecar', async function saveProjectMetricsToSidecar(
  app: App,
  projectId: string,
  metrics: NumericMetricDefinition[],
  featuredMetricIds: string[],
  options: ProjectSidecarWriteOptions = {}
): Promise<void> {
  await updateProjectSidecar(app, projectId, (sidecar) => {
    sidecar.metrics = metrics.map((metric) => toSidecarMetric({
      ...metric,
      dataKind: "record",
      current: null,
      legacy: false,
      weight: Number.isFinite(metric.weight) ? Math.max(0, metric.weight) : metric.required ? 1 : 0
    }));
    const ids = new Set(sidecar.metrics.map((metric) => metric.id));
    sidecar.featuredMetricIds = [...new Set(featuredMetricIds)].filter((id) => ids.has(id)).slice(0, 2);
  }, options);
});

/** Removes one metric and every canonical reference owned by the Project sidecar. */
export const deleteProjectMetricFromSidecar = trackVaultOperation('project-storage:deleteProjectMetricFromSidecar', async function deleteProjectMetricFromSidecar(app: App, projectId: string, metricId: string, options: ProjectSidecarWriteOptions = {}): Promise<ProjectSidecar> {
  return updateProjectSidecar(app, projectId, (sidecar) => removeProjectMetricState(sidecar, metricId), options);
});

export function removeProjectMetricState(sidecar: ProjectSidecar, metricId: string): void {
  sidecar.metrics = sidecar.metrics.filter((metric) => metric.id !== metricId);
  sidecar.records = sidecar.records.filter((record) => record.metricId !== metricId);
  sidecar.featuredMetricIds = sidecar.featuredMetricIds.filter((id) => id !== metricId);
}

/** Recoverably trashes Project-owned files. External cover images are intentionally excluded. */
export const trashProjectStorage = trackVaultOperation('project-storage:trashProjectStorage', async function trashProjectStorage(app: App, paths: { bodyPath: string; taskPath: string; projectId: string }): Promise<string[]> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const bodyPath = normalizePath(paths.bodyPath);
  const machinePaths = [normalizePath(paths.taskPath), projectSidecarPath(paths.projectId)];
  if (new Set([bodyPath, ...machinePaths]).size !== 3)
    throw new Error("Project archive paths overlap; manual review required");
  const bodyFile = app.vault.getAbstractFileByPath(bodyPath);
  const sources: Array<{ path: string; name: string; raw: string; file?: TFile }> = [];
  if (bodyFile instanceof TFile) sources.push({ path: bodyPath, name: "body.md", raw: await app.vault.read(bodyFile), file: bodyFile });
  for (const [index, path] of machinePaths.entries()) {
    if (await app.vault.adapter.exists(path))
      sources.push({ path, name: index === 0 ? "tasks.md" : "sidecar.json", raw: await app.vault.adapter.read(path) });
  }
  if (!sources.length) throw new Error("Project archive has no source; manual review required");
  // Archive all sources before any destructive operation. No old Todo state is
  // copied into the new owner; these are immutable recovery bytes only.
  const archiveFolder = normalizePath(".smart-workspace/trash/project-storage/"
    + safeProjectId(paths.projectId) + "/" + Date.now() + "-" + createProjectStableId());
  await ensureAdapterFolder(app, archiveFolder);
  for (const source of sources) {
    const archivePath = normalizePath(archiveFolder + "/" + source.name);
    if (await app.vault.adapter.exists(archivePath)) throw new Error("Project archive already exists: " + archivePath);
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    await app.vault.adapter.write(archivePath, source.raw);
    if (await app.vault.adapter.read(archivePath) !== source.raw)
      throw new Error("Project archive verification failed: " + source.path);
  }
  // Detect external edits before trash/removal. Vault has no atomic CAS-trash,
  // so a competing writer after this read remains an explicit P2-G blocker.
  for (const source of sources) {
    const current = source.file ? await app.vault.read(source.file) : await app.vault.adapter.read(source.path);
    if (current !== source.raw) throw new Error("Project archive source changed; manual review required: " + source.path);
  }
  const trashed: string[] = [];
  for (const source of sources) {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    const current = source.file ? await app.vault.read(source.file) : await app.vault.adapter.read(source.path);
    if (current !== source.raw) throw new Error("Project archive source changed; manual review required: " + source.path);
    if (source.file) await app.fileManager.trashFile(source.file);
    else await app.vault.adapter.remove(source.path);
    trashed.push(source.path);
  }
  return trashed;
});

export const upsertProjectMetricSidecarRecord = trackVaultOperation('project-storage:upsertProjectMetricSidecarRecord', async function upsertProjectMetricSidecarRecord(app: App, projectId: string, metricId: string, date: string, value: number, note: string = ""): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value)) throw new Error("指标记录无效");
  await updateProjectSidecar(app, projectId, (sidecar) => {
    const existing = sidecar.records.find((record) => record.metricId === metricId && record.date === date);
    if (existing) Object.assign(existing, { value, note });
    else sidecar.records.push({ metricId, date, value, note, source: "manual" });
    sidecar.records.sort((a, b) => a.date.localeCompare(b.date) || a.metricId.localeCompare(b.metricId));
  });
});

/** Canonical same-day write used by Data, Today and Review actions. */
export const writeProjectMetricSidecarRecord = trackVaultOperation('project-storage:writeProjectMetricSidecarRecord', async function writeProjectMetricSidecarRecord(
  app: App,
  projectId: string,
  metric: Pick<NumericMetricDefinition, "id" | "aggregate"> & { focusAutoTrack?: boolean },
  date: string,
  value: number,
  note: string = "",
  mode: "normal" | "edit" = "normal",
  options: ProjectSidecarWriteOptions = {}
): Promise<number> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value)) throw new Error("指标记录无效");
  if (metric.focusAutoTrack) throw new Error("Focus 自动累计指标只能由专注会话更新。");
  let written = value;
  await updateProjectSidecar(app, projectId, (sidecar) => {
    const existing = sidecar.records.find((record) => record.metricId === metric.id && record.date === date);
    written = sameDayMetricValue(existing?.value ?? null, value, metric.aggregate, mode);
    if (existing) Object.assign(existing, { value: written, note });
    else sidecar.records.push({ metricId: metric.id, date, value: written, note, source: mode === "edit" ? "manual-edit" : "manual" });
    sidecar.records.sort((left, right) => left.date.localeCompare(right.date) || left.metricId.localeCompare(right.metricId));
  }, options);
  return written;
});

export function sameDayMetricValue(existing: number | null, incoming: number, aggregate: NumericMetricDefinition["aggregate"], mode: "normal" | "edit"): number {
  if (!Number.isFinite(incoming)) throw new Error("指标记录数值无效");
  return mode === "normal" && aggregate === "sum" ? (existing ?? 0) + incoming : incoming;
}

export const appendProjectTodoTitles = trackVaultOperation('project-storage:appendProjectTodoTitles', async function appendProjectTodoTitles(app: App, taskPath: string, titles: string[]): Promise<void> {
  if (!titles.length) return;
  // Keep deduplication and append in the one serialized Project Task owner queue.
  // A read before entering this queue could overwrite a simultaneous checkbox edit.
  await updateProjectTaskContent(app, taskPath, (existing) => {
    const beforeActions = existing.split(/^##\s+日常待办\s*$/m)[0];
    const known = new Set(beforeActions.split(/\r?\n/).map((line) => /^\s*-\s+\[[ xX]\]\s+(.+)$/.exec(line)?.[1]?.trim()).filter(Boolean));
    const additions = titles.map((title) => stripLegacyTodoMetadata(title)).filter((title) => title && !known.has(title));
    if (!additions.length) return existing;
    const lines = existing.trimEnd().split(/\r?\n/);
    const actionSection = lines.findIndex((line) => /^##\s+日常待办\s*$/.test(line));
    lines.splice(actionSection < 0 ? lines.length : actionSection, 0, ...additions.map((title) => `- [ ] ${title}`));
    return `${lines.join("\n")}\n`;
  });
});

export const updateProjectPresentationSidecar = trackVaultOperation('project-storage:updateProjectPresentationSidecar', async function updateProjectPresentationSidecar(app: App, projectId: string, description: string, cover: ProjectCover, options: ProjectSidecarWriteOptions = {}): Promise<void> {
  await updateProjectSidecar(app, projectId, (sidecar) => {
    sidecar.description = description.trim();
    sidecar.cover = cover.kind === "image" && cover.path
      ? { kind: "image", path: normalizePath(cover.path) }
      : { kind: "preset", icon: cover.icon || "folder-kanban", tone: cover.tone || "slate" };
  }, options);
});

export const updateProjectStoragePaths = trackVaultOperation('project-storage:updateProjectStoragePaths', async function updateProjectStoragePaths(app: App, projectId: string, bodyPath: string): Promise<string> {
  const sidecar = await readProjectSidecar(app, projectId);
  if (!sidecar) throw new Error("Project sidecar missing during rename");
  const taskPath = legacyDailyTodoFenceEnabled(app.vault.adapter) ? sidecar.taskPath : projectTodoPath(projectId);
  await updateProjectSidecar(app, projectId, (next) => {
    next.bodyPath = normalizePath(bodyPath);
    next.taskPath = taskPath;
  });
  return taskPath;
});

export function runtimeMetricFromSidecar(metric: ProjectSidecarMetric): NumericMetricDefinition {
  return { ...metric, dataKind: "record", current: null, legacy: false };
}

export function runtimeRecordFromSidecar(record: ProjectSidecarRecord, index: number): NumericMetricRecord {
  return { metricId: record.metricId, date: record.date, value: record.value, note: record.note ?? "", line: record.line ?? index };
}

export function cleanProjectBody(source: string, projectId: string): string {
  const frontmatter = parseFrontmatter(source);
  const withoutSections = removeMachineSections(source, ["项目任务", "结项清单", "指标记录", "度量记录", "周期执行记录"]);
  const withoutMachineLog = removeMachineOnlyProjectLog(withoutSections);
  const body = withoutMachineLog.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
  const minimal = minimalProjectFrontmatter(frontmatter, projectId);
  return `---\n${minimal}---\n\n${body || "# 项目正文"}\n`;
}

export function buildPlainProjectTodo(projectId: string, tasks: ProjectTask[]): string {
  const ordered = [
    ...tasks.filter((task) => task.section === "checklist"),
    ...tasks.filter((task) => task.section !== "checklist")
  ];
  const blocks = ordered.map(plainTaskBlock).filter(Boolean);
  return `---\n项目ID: ${yamlScalar(projectId)}\n---\n\n# 项目待办\n${blocks.length ? `\n${blocks.join("\n")}` : ""}\n`;
}

export function validateMigration(snapshot: ProjectMigrationSnapshot, body: string, todo: string, sidecarRaw: string): void {
  const sidecar = JSON.parse(sidecarRaw) as ProjectSidecar;
  if (sidecar.projectId !== snapshot.projectId || sidecar.schemaVersion !== PROJECT_SIDECAR_SCHEMA_VERSION) throw new Error("Project migration sidecar identity mismatch");
  if (!body.includes(`项目ID: ${yamlScalar(snapshot.projectId)}`) && !body.includes(`项目ID: ${snapshot.projectId}`)) throw new Error("Project migration body lost stable ID");
  if (!todo.includes("# 项目待办") || !todo.includes(snapshot.projectId)) throw new Error("Project migration todo validation failed");
  if (/sws:project-task|sws:project-metric-delta|sws:metric:|周期执行记录/.test(body)) throw new Error("Project migration left machine metadata in body");
  const expectedTasks = snapshot.sidecar.migration.report.taskCount;
  const actualTasks = (todo.match(/^\s*-\s+\[[ xX]\]/gm) ?? []).length;
  if (actualTasks < expectedTasks) throw new Error("Project migration lost checklist tasks");
  if (sidecar.records.length !== snapshot.sidecar.records.length) throw new Error("Project migration lost metric records");
}

function migrateMetrics(metrics: NumericMetricDefinition[], records: NumericMetricRecord[], migrationDate: string): { metrics: NumericMetricDefinition[]; records: ProjectSidecarRecord[] } {
  const migratedRecords: ProjectSidecarRecord[] = records.map(({ line, ...record }) => ({ ...record, line }));
  const result = metrics.map((source) => {
    const metric: NumericMetricDefinition = { ...source, dataKind: "record", current: null, legacy: false };
    if (source.dataKind === "current" && source.current !== null && !migratedRecords.some((record) => record.metricId === source.id)) {
      migratedRecords.push({ metricId: source.id, date: migrationDate, value: source.current, note: "0.13 migration seed", source: "legacy-current-seed" });
      if (source.comparator === ">=" && source.target !== null && source.target >= source.current) {
        metric.aggregate = "sum";
        metric.window = { kind: "all-history" };
        metric.baseline = metric.baseline ?? 0;
        metric.needsBaselineConfirmation = false;
      } else if (metric.baseline === null) metric.needsBaselineConfirmation = true;
    }
    if (metric.baseline === null) {
      const owned = migratedRecords.filter((record) => record.metricId === metric.id).map((record, index) => ({ ...record, line: record.line ?? index }));
      const firstDate = owned.map((record) => record.date).sort()[0];
      if (firstDate) {
        metric.baseline = aggregateMetricRecords(metric.aggregate, recordsForWindow(metric.window, owned, firstDate));
        metric.needsBaselineConfirmation = metric.baseline === null;
        if (metric.window.kind === "rolling-days") {
          const distinct = new Set(recordsForWindow(metric.window, owned, firstDate).map((record) => record.date)).size;
          metric.baselineCoverage = { coveredDays: distinct, requiredDays: metric.window.days };
          metric.baselineProvisional = distinct < metric.window.days;
        }
      } else metric.needsBaselineConfirmation = true;
    }
    metric.weight = Number.isFinite(metric.weight) ? Math.max(0, metric.weight) : metric.required ? 1 : 0;
    return metric;
  });
  const seen = new Set<string>();
  const deduped = migratedRecords
    .sort((a, b) => a.date.localeCompare(b.date) || a.metricId.localeCompare(b.metricId) || (a.line ?? 0) - (b.line ?? 0))
    .filter((record) => {
      const key = `${record.metricId}\u0000${record.date}\u0000${record.value}\u0000${record.note}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return { metrics: result, records: deduped };
}

function toSidecarMetric(metric: NumericMetricDefinition): ProjectSidecarMetric {
  const { dataKind: _dataKind, current: _current, legacy: _legacy, ...sidecar } = metric;
  return sidecar;
}

function legacyMetricInputs(frontmatter: Record<string, unknown>) {
  const metric = (kind: "input" | "output") => ({
    label: text(frontmatter[kind === "input" ? "输入类型" : "输出类型"] ?? frontmatter[kind === "input" ? "特征量类型" : "输出类型"]),
    current: numberOrNull(frontmatter[kind === "input" ? "当前输入" : "当前输出"] ?? frontmatter[kind === "input" ? "当前特征量" : "当前输出"]),
    target: numberOrNull(frontmatter[kind === "input" ? "目标输入" : "目标输出"] ?? frontmatter[kind === "input" ? "目标特征量" : "目标输出"]),
    unit: text(frontmatter[kind === "input" ? "输入单位" : "输出单位"] ?? frontmatter[kind === "input" ? "特征量单位" : "输出单位"])
  });
  return { input: metric("input"), output: metric("output") };
}

function featuredMetricIds(frontmatter: Record<string, unknown>, metrics: NumericMetricDefinition[]): string[] {
  const preferred = text(frontmatter["项目主指标"] ?? frontmatter.primaryMetricId);
  return [...new Set([preferred, ...metrics.map((metric) => metric.id)].filter(Boolean))].slice(0, 2);
}

export function defaultProjectCover(type: string): ProjectCover {
  if (/健康|运动|健身/.test(type)) return { kind: "preset", icon: "activity", tone: "mint" };
  if (/学习|读书|研究/.test(type)) return { kind: "preset", icon: "book-open", tone: "sky" };
  if (/创作|写作/.test(type)) return { kind: "preset", icon: "pen-tool", tone: "violet" };
  if (/工作|事业/.test(type)) return { kind: "preset", icon: "briefcase-business", tone: "amber" };
  return { kind: "preset", icon: "folder-kanban", tone: "slate" };
}

function substantiveEvents(logs: ReturnType<typeof parseProjectLogs>, frontmatter: Record<string, unknown>, migrationDate: string, projectId: string): ProjectMachineEvent[] {
  const events: ProjectMachineEvent[] = [];
  const start = text(frontmatter["起始日期"]);
  if (start) events.push({ id: `${projectId}:created`, date: start, kind: "created", title: "建立项目", summary: "项目建立" });
  for (const event of projectLogTimeline(logs)) {
    if (!(["reschedule", "completion"] as const).includes(event.kind as "reschedule" | "completion")) continue;
    events.push({
      id: `${projectId}:${event.kind}:${event.date}`,
      date: event.date,
      kind: event.kind === "completion" ? "completed" : "deadline-changed",
      title: event.title,
      summary: event.summary
    });
  }
  const completedAt = text(frontmatter["结项日期"] ?? frontmatter.completedAt);
  if (truth(frontmatter["完成情况"]) && completedAt && !events.some((event) => event.kind === "completed")) {
    events.push({ id: `${projectId}:completed`, date: completedAt, kind: "completed", title: "正式结项", summary: "项目已结项" });
  }
  const abolishedAt = text(frontmatter["废止日期"]);
  if (abolishedAt) events.push({ id: `${projectId}:abolished`, date: abolishedAt, kind: "abolished", title: "废止项目", summary: "项目已废止" });
  if (!events.length) events.push({ id: `${projectId}:migrated`, date: migrationDate, kind: "note", title: "迁移项目存储", summary: "已迁移到 0.13 存储结构" });
  return dedupeBy(events.sort((a, b) => b.date.localeCompare(a.date)), (event) => event.id);
}

function plainTaskBlock(task: ProjectTask): string {
  const lines = [`- [${task.completed ? "x" : " "}] ${stripLegacyTodoMetadata(task.title)}`];
  for (const child of task.subtasks ?? []) lines.push(`  - [${child.completed ? "x" : " "}] ${stripLegacyTodoMetadata(child.text)}`);
  return lines.join("\n");
}

function removeMachineSections(source: string, subjects: string[]): string {
  const lines = source.split(/\r?\n/);
  const ranges = subjects.flatMap((subject) => {
    const section = findHeadingSection(lines.join("\n"), `## ${subject}`);
    return section ? [section] : [];
  }).sort((a, b) => b.startLine - a.startLine);
  for (const range of ranges) lines.splice(range.startLine, range.endLine - range.startLine);
  return lines.join("\n");
}

function removeMachineOnlyProjectLog(source: string): string {
  const section = findHeadingSection(source, "# 项目日志");
  if (!section) return source;
  const lines = source.split(/\r?\n/);
  const content = lines.slice(section.startLine + 1, section.endLine);
  const hasUserProse = content.some((line) => {
    const trimmed = line.trim();
    if (!trimmed || parseSemanticHeading(line)) return false;
    if (/^-\s*(?:启|末|执行|逾期审议|重新提请|时间|指标|变化|输入|输出|状态|决策|原计划日期|新计划日期)[：:]/.test(trimmed)) return false;
    return !/^<!--.*-->$/.test(trimmed);
  });
  if (hasUserProse) return source;
  lines.splice(section.startLine, section.endLine - section.startLine);
  return lines.join("\n");
}

function minimalProjectFrontmatter(frontmatter: Record<string, unknown>, projectId: string): string {
  const fields: Array<[string, unknown]> = [
    ["项目ID", projectId], ["项目类型", frontmatter["项目类型"]], ["项目性质", frontmatter["项目性质"]],
    ["项目从属", frontmatter["项目从属"] ?? frontmatter["项目联系"]], ["起始日期", frontmatter["起始日期"]],
    ["计划日期", frontmatter["计划日期"]], ["状态", frontmatter["状态"]], ["完成情况", frontmatter["完成情况"]],
    ["结项日期", frontmatter["结项日期"]], ["废止日期", frontmatter["废止日期"]]
  ];
  return fields.filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}: ${yamlValue(value)}`).join("\n") + "\n";
}

function inferDescription(source: string): string {
  const withoutFrontmatter = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const section = findHeadingSection(withoutFrontmatter, "# 项目正文");
  if (!section) return "";
  const lines = withoutFrontmatter.split(/\r?\n/).slice(section.startLine + 1, section.endLine);
  const paragraph: string[] = [];
  let inComment = false;
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^```|^~~~/.test(trimmed)) { inFence = !inFence; continue; }
    if (inFence) continue;
    if (inComment) {
      if (trimmed.includes("-->")) inComment = false;
      continue;
    }
    if (trimmed.startsWith("<!--")) {
      if (!trimmed.includes("-->")) inComment = true;
      continue;
    }
    if (!trimmed) {
      if (paragraph.length) break;
      continue;
    }
    if (isNonProseDescriptionLine(trimmed)) {
      if (paragraph.length) break;
      continue;
    }
    paragraph.push(trimmed);
  }
  return paragraph.join(" ").slice(0, 160);
}

export function isLegacyControlDescription(value: string): boolean {
  return /^[-*+]\s*(?:启|末|执行|决策|逾期审议|重新提请|时间|指标|变化|输入|输出|状态|原计划日期|新计划日期)\s*[：:].*$/u.test(value.trim());
}

async function shouldCleanCompletedLegacyDescription(app: App, sidecar: ProjectSidecar): Promise<boolean> {
  if (!isLegacyControlDescription(sidecar.description)) return false;
  try {
    const backup = await app.vault.adapter.read(sidecar.migration.backupPath);
    const frontmatter = parseFrontmatter(backup);
    const explicit = text(frontmatter["项目描述"] ?? frontmatter.description);
    return !explicit;
  } catch {
    // Without the immutable migration source we cannot distinguish inferred text from a user-authored value.
    return false;
  }
}

function isNonProseDescriptionLine(value: string): boolean {
  return Boolean(
    parseSemanticHeading(value)
    || /^[-*+]\s+/.test(value)
    || /^\d+[.)、]\s+/.test(value)
    || /^>/.test(value)
    || /^\|.*\|$/.test(value)
    || /^\s*:?-{3,}:?\s*$/.test(value)
    || /^(?:启|末|执行|决策|逾期审议|重新提请|时间|指标|变化|输入|输出|状态|原计划日期|新计划日期)\s*[：:]/u.test(value)
  );
}

function parseFrontmatter(source: string): Record<string, unknown> {
  const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1];
  if (!raw) return {};
  try { return (parseYaml(raw) as Record<string, unknown>) ?? {}; } catch { return {}; }
}

function snapshotFromCompletedSidecar(sidecar: ProjectSidecar, source: string): ProjectMigrationSnapshot {
  return {
    projectId: sidecar.projectId,
    bodyPath: sidecar.bodyPath,
    taskPath: sidecar.taskPath,
    sidecarPath: projectSidecarPath(sidecar.projectId),
    backupPath: sidecar.migration.backupPath,
    bodyContent: source,
    todoContent: "",
    sidecar
  };
}

async function ensureCanonicalProjectTaskStorage(app: App, sidecar: ProjectSidecar): Promise<string> {
  const canonical = projectTaskStorePath(sidecar.projectId);
  const currentPath = normalizePath(sidecar.taskPath);
  const canonicalExists = await app.vault.adapter.exists(canonical);
  const currentExists = currentPath !== canonical && await app.vault.adapter.exists(currentPath);

  if (canonicalExists) {
    const canonicalContent = await readProjectTaskContent(app, canonical);
    if (!canonicalContent.includes(sidecar.projectId)) throw new Error(`Project task store ownership mismatch: ${canonical}`);
    if (currentExists) {
      const legacyContent = await app.vault.adapter.read(currentPath);
      if (legacyContent !== canonicalContent) throw new Error(`Project task migration conflict: ${currentPath}`);
      await removeProjectTaskContent(app, currentPath);
    }
    return canonical;
  }

  let content: string | null = null;
  if (currentExists) {
    content = await app.vault.adapter.read(currentPath);
    if (!content.includes(sidecar.projectId)) throw new Error(`Project task source ownership mismatch: ${currentPath}`);
  } else if (sidecar.migration.backupPath && await app.vault.adapter.exists(sidecar.migration.backupPath)) {
    const backup = await app.vault.adapter.read(sidecar.migration.backupPath);
    const tasks = parseProjectTasks(backup).filter((task) => task.kind !== "metric-delta");
    content = buildPlainProjectTodo(sidecar.projectId, tasks);
  }

  if (content === null) throw new Error(`Project task source is missing: ${sidecar.projectId}`);
  await writeProjectTaskContent(app, canonical, content);
  if (currentExists) await removeProjectTaskContent(app, currentPath);
  return canonical;
}

async function writeMarkdownFile(app: App, path: string, content: string): Promise<void> {
  if (await app.vault.adapter.exists(path)) {
    const current = await readProjectTaskContent(app, path);
    if (current !== content) throw new Error(`Project task content changed during migration: ${path}`);
    return;
  }
  await writeProjectTaskContent(app, path, content);
}

async function ensureAdapterFolder(app: App, path: string): Promise<void> {
  const parts = normalizePath(path).split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!await app.vault.adapter.exists(current)) await app.vault.adapter.mkdir(current);
  }
}

function stableJson(value: unknown): string { return `${JSON.stringify(value, null, 2)}\n`; }
function normalizeReviewInterval(value: unknown): number { const parsed = Math.trunc(Number(value)); return Number.isFinite(parsed) ? Math.min(365, Math.max(1, parsed)) : 7; }
function dateOnly(value: unknown): string | null { const normalized = propertyText(value ?? "").trim(); return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null; }
function safeProjectId(value: string): string { return value.replace(/[^A-Za-z0-9._-]/g, "-"); }
function text(value: unknown): string { return propertyText(value ?? "").trim(); }
function truth(value: unknown): boolean { return value === true || ["true", "1", "yes", "是"].includes(text(value).toLocaleLowerCase()); }
function numberOrNull(value: unknown): number | null { const number = Number(value); return value === "" || value === null || value === undefined || !Number.isFinite(number) ? null : number; }
function yamlScalar(value: string): string { return /^[A-Za-z0-9._-]+$/.test(value) ? value : JSON.stringify(value); }
function yamlValue(value: unknown): string {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return `[${value.map((item) => yamlScalar(text(item))).join(", ")}]`;
  return yamlScalar(text(value));
}
function dedupeBy<T>(items: T[], key: (item: T) => string): T[] { const seen = new Set<string>(); return items.filter((item) => { const id = key(item); if (seen.has(id)) return false; seen.add(id); return true; }); }
