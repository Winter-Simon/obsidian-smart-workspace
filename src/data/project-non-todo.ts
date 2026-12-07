import { isRendererRecord } from "../utils/desktop-runtime";
import { canonical } from "../todo/model";
import { parseYaml, normalizePath, type App } from 'obsidian';
import type { ProjectItem, ProjectRetention } from './projects';
import { parseProjectMetricRecords, serializeProjectMetricDefinitions, upsertProjectMetricRecord, type NumericMetricDefinition } from './project-metrics';
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { preserveLegacyProjectTaskContent } from './project-todo-fence';
import { markdownCacheFor } from './markdown-cache';
import { dateOnlyOrdinal, formatDate } from '../utils/date';
import { projectEstablishedEvent, projectDeadlineChangedEvent } from './project-structural-history';
import { sharedMachineJournalEnabled } from './machine-sync-store';
import { buildProjectUpdateFrontmatter, type ProjectCreateDraft } from './project-create';
import { updateProjectProperties } from './projects';
import { serializeOwnerWrite } from '../utils/serialized-write';
import * as storage from './project-storage';

function options(project: ProjectItem): storage.ProjectSidecarWriteOptions {
  return { allowIncompleteNonTodo: project.legacyReadOnly?.reason === 'incomplete-sidecar' };
}
function requireProjectFields(value: unknown): asserts value is Record<string, unknown> {
  if (!isRendererRecord(value)) throw new Error('Project owner metadata is invalid');
}
function fieldText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) return value.toString();
  throw new Error('Invalid project metadata field');
}
function metadata(raw: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!match) throw new Error('Project owner metadata is unavailable');
  const value: unknown = parseYaml(match[1]);
  requireProjectFields(value);
  return value;
}
function verifyIdentity(project: ProjectItem, value: Record<string, unknown>): void {
  const id = fieldText(value['项目ID'] ?? value.id ?? '').trim();
  if ((project.hasPersistentId ? id !== project.stableId : Boolean(id)) || project.file.path !== project.legacyReadOnly?.sourcePath)
    throw new Error('Project identity changed; reload before editing');
}
async function bodyOwner(app: App, project: ProjectItem): Promise<boolean> {
  if (!legacyDailyTodoFenceEnabled(app.vault.adapter)) return false;
  if (project.legacyReadOnly?.reason === 'invalid-sidecar' || project.legacyReadOnly?.reason === 'sidecar-conflict')
    throw new Error('Project owner requires source review before editing');
  if (project.legacyReadOnly?.reason !== 'missing-sidecar') return false;
  if (await app.vault.adapter.exists(storage.projectSidecarPath(project.stableId)))
    throw new Error('Project owner changed; reload before editing');
  return true;
}
async function patchBodyMetadata(app: App, project: ProjectItem, change: (value: Record<string, unknown>) => void): Promise<void> {
  await serializeOwnerWrite(app, project.file.path, async () => {
    await bodyOwner(app, project);
    let expected: Record<string, unknown> | undefined;
    await app.fileManager.processFrontMatter(project.file, (value: unknown) => {
      requireProjectFields(value);
      verifyIdentity(project, value); change(value); expected = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
    });
    if (!expected) throw new Error('Project metadata callback did not run');
    const saved = metadata(await app.vault.read(project.file));
    for (const key of Object.keys(expected)) if (JSON.stringify(saved[key]) !== JSON.stringify(expected[key]))
      throw new Error(`Project metadata verification failed: ${key}`);
  }, app.vault.adapter);
  markdownCacheFor(app).invalidate(project.file.path);
}
export async function updateProjectPresentation(app: App, project: ProjectItem, description: string, cover: storage.ProjectCover): Promise<void> {
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, value => {
    value['项目描述'] = description.trim(); value['项目封面'] = cover;
  });
  else await storage.updateProjectPresentationSidecar(app, project.stableId, description, cover, options(project));
}

/** A continuation note belongs to project metadata, never to Todo or the description. */
export async function updateProjectHandoff(app: App, project: ProjectItem, expected: string, next: string): Promise<void> {
  const assertCurrent = (value: unknown) => {
    if ((value ?? '') !== expected) throw new Error('交接文字已变更，请重新打开项目列表后再修改。');
  };
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, fields => {
    assertCurrent(fields['项目交接']); fields['项目交接'] = next;
  }); else await storage.updateProjectSidecar(app, project.stableId, sidecar => {
    if (sidecar.bodyPath !== project.file.path) throw new Error('项目来源已变更');
    assertCurrent(sidecar.handoff); sidecar.handoff = next;
  }, options(project));
}

/** Cover-only edit through the existing presentation owner, with a freshness
 * check inside its serialized mutation. Never overwrites a newer description. */
export async function updateProjectCover(app: App, project: ProjectItem, cover: storage.ProjectCover): Promise<void> {
  const expected = JSON.stringify(project.cover);
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, value => {
    const current = value['项目封面'] ?? storage.defaultProjectCover(fieldText(value['项目类型'] ?? ''));
    if (JSON.stringify(current) !== expected) throw new Error('Project cover changed; reload before editing');
    value['项目封面'] = structuredClone(cover);
  });
  else await storage.updateProjectSidecar(app, project.stableId, sidecar => {
    if (sidecar.bodyPath !== project.file.path || JSON.stringify(sidecar.cover) !== expected)
      throw new Error('Project presentation owner changed; reload before editing');
    sidecar.cover = structuredClone(cover);
  }, options(project));
}
export async function updateProjectReview(app: App, project: ProjectItem, patch: Partial<storage.ProjectSidecar['reviewPolicy']>): Promise<void> {
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, value => {
    if (patch.intervalDays !== undefined) {
      if (!Number.isInteger(patch.intervalDays) || patch.intervalDays < 1 || patch.intervalDays > 365) throw new Error('Invalid Project review interval');
      value['项目审议周期'] = patch.intervalDays;
    }
    if (patch.lastReviewedDate !== undefined) value['项目上次审议日期'] = patch.lastReviewedDate;
  });
  else await storage.updateProjectReviewPolicy(app, project.stableId, patch, options(project));
}
export async function saveProjectMetrics(app: App, project: ProjectItem, metrics: NumericMetricDefinition[], featured: string[]): Promise<void> {
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, value => {
    const fresh = storage.legacyProjectMetricDefinitions(value);
    if (JSON.stringify(fresh) !== JSON.stringify(project.metrics)) throw new Error('Project metric definitions changed; reload before editing');
    value['项目指标'] = serializeProjectMetricDefinitions(metrics);
    value['项目展示指标'] = [...new Set(featured)].filter(id => metrics.some(metric => metric.id === id)).slice(0, 2);
  });
  else await storage.saveProjectMetricsToSidecar(app, project.stableId, metrics, featured, options(project));
}
function currentMetric(project: ProjectItem, value: Record<string, unknown>, expected: NumericMetricDefinition): NumericMetricDefinition {
  verifyIdentity(project, value);
  const metric = storage.legacyProjectMetricDefinitions(value).find(item => item.id === expected.id);
  if (!metric || metric.dataKind !== expected.dataKind || metric.aggregate !== expected.aggregate)
    throw new Error('Project metric definition changed; reload before recording');
  if (metric.focusAutoTrack) throw new Error('Focus automatic metrics cannot be manually recorded');
  return metric;
}
export async function writeProjectMetric(app: App, project: ProjectItem, metric: NumericMetricDefinition, date: string, value: number, note = '', mode: 'normal' | 'edit' = 'normal'): Promise<number> {
  if (!Number.isFinite(dateOnlyOrdinal(date)) || !Number.isFinite(value)) throw new Error('Invalid Project metric record');
  if (metric.focusAutoTrack) throw new Error('Focus automatic metrics cannot be manually recorded');
  if (!await bodyOwner(app, project)) return storage.writeProjectMetricSidecarRecord(app, project.stableId, metric, date, value, note, mode, options(project));
  if (metric.dataKind === 'current') {
    await patchBodyMetadata(app, project, fields => {
      const fresh = currentMetric(project, fields, metric);
      const definitions = storage.legacyProjectMetricDefinitions(fields);
      fresh.current = value;
      fields['项目指标'] = serializeProjectMetricDefinitions(definitions.map(item => item.id === fresh.id ? fresh : item));
    });
    return value;
  }
  let written = value;
  await serializeOwnerWrite(app, project.file.path, async () => {
    await bodyOwner(app, project);
    await app.vault.process(project.file, raw => {
      currentMetric(project, metadata(raw), metric);
      const previous = parseProjectMetricRecords(raw).find(item => item.metricId === metric.id && item.date === date);
      written = storage.sameDayMetricValue(previous?.value ?? null, value, metric.aggregate, mode);
      return preserveLegacyProjectTaskContent(app.vault.adapter, raw, upsertProjectMetricRecord(raw, metric, date, written, note));
    });
    const verified = parseProjectMetricRecords(await app.vault.read(project.file)).find(item => item.metricId === metric.id && item.date === date);
    if (!verified || verified.value !== written || verified.note !== note) throw new Error('Project metric record verification failed');
  }, app.vault.adapter);
  markdownCacheFor(app).invalidate(project.file.path);
  return written;
}
export async function deleteProjectMetric(app: App, project: ProjectItem, metricId: string): Promise<void> {
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, value => {
    const metrics = storage.legacyProjectMetricDefinitions(value);
    if (!metrics.some(metric => metric.id === metricId)) throw new Error('Project metric no longer exists');
    value['项目指标'] = serializeProjectMetricDefinitions(metrics.filter(metric => metric.id !== metricId));
    value['项目展示指标'] = project.featuredMetricIds.filter(id => id !== metricId);
    if (value['项目主指标'] === metricId) delete value['项目主指标'];
    // Raw historical record rows remain readable after the definition leaves active presentation.
  });
  else await storage.deleteProjectMetricFromSidecar(app, project.stableId, metricId, options(project));
}

function upsertBodyEvent(fields: Record<string, unknown>, event: storage.ProjectMachineEvent): void {
  const raw = fields['项目事件'];
  const events = storage.legacyProjectEvents(fields);
  if (raw !== undefined && (!Array.isArray(raw) || events.length !== raw.length)) throw new Error('Project event history requires review');
  fields['项目事件'] = [event, ...events.filter(item => item.id !== event.id)].sort((a, b) => b.date.localeCompare(a.date));
}
export async function establishProject(app: App, project: ProjectItem, metrics: NumericMetricDefinition[], titles: string[], date: string): Promise<void> {
  if (!Number.isFinite(dateOnlyOrdinal(date))) throw new Error('Invalid Project establishment date');
  // Reject the old Todo intent before metrics, status, Review or events can be saved.
  if (titles.some(title => title.trim())) assertLegacyTodoWriteAllowed(app.vault.adapter);
  const event = projectEstablishedEvent(project.stableId, date);
  if (await bodyOwner(app, project)) {
    await patchBodyMetadata(app, project, fields => {
      const fresh = serializeProjectMetricDefinitions(storage.legacyProjectMetricDefinitions(fields));
      const requested = serializeProjectMetricDefinitions(metrics);
      if (JSON.stringify(fresh) !== JSON.stringify(serializeProjectMetricDefinitions(project.metrics)) && JSON.stringify(fresh) !== JSON.stringify(requested))
        throw new Error('Project metric definitions changed; reload before establishing');
      fields['项目指标'] = requested; fields['项目展示指标'] = metrics.slice(0, 2).map(metric => metric.id);
      fields['状态'] = '进行中'; fields['项目上次审议日期'] = date; upsertBodyEvent(fields, event);
    });
    return;
  }
  await saveProjectMetrics(app, project, metrics, metrics.slice(0, 2).map(metric => metric.id));
  await storage.appendProjectTodoTitles(app, project.taskPath, titles);
  await updateProjectProperties(app, project.file, { '状态': '进行中' });
  await updateProjectReview(app, project, { lastReviewedDate: date });
  await upsertProjectEvent(app, project, event);
}
export async function saveProjectWeights(app: App, project: ProjectItem, weights: storage.ProjectSidecar['weights']): Promise<storage.ProjectSidecar['weights']> {
  if (!Number.isFinite(weights.metrics) || !Number.isFinite(weights.todos)) throw new Error('Invalid Project weights');
  const metrics = Math.max(0, Math.min(1, weights.metrics)), todos = Math.max(0, Math.min(1, weights.todos)), total = metrics + todos;
  const normalized = total ? { metrics: metrics / total, todos: todos / total } : { metrics: 0.7, todos: 0.3 };
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, fields => { fields['项目进度权重'] = normalized; });
  else await storage.updateProjectSidecar(app, project.stableId, sidecar => { sidecar.weights = normalized; }, options(project));
  return normalized;
}

export async function saveProjectProgressPlan(app: App, project: ProjectItem, plan: storage.ProjectProgressPlan): Promise<void> {
  if (plan.version !== undefined && plan.version !== 1 && plan.version !== 2) throw new Error('项目进度计划版本无效');
  const seen = new Set<string>();
  for (const member of plan.members) {
    const identity = member.kind + ':' + (member.kind === 'metric' ? member.metricId : member.todoId);
    if (!identity || seen.has(identity) || !Number.isFinite(member.weight) || member.weight < 0 || member.weight > 100 ||
        (plan.version === 2 && typeof member.includeInProgress !== 'boolean'))
      throw new Error('项目进度成员、参与状态或权重无效');
    seen.add(identity);
  }
  if (plan.version === 1 || plan.version === 2) {
    if (!project.hasPersistentId) throw new Error('项目缺少稳定 ID');
    const expected = canonical(project.phaseOnePlan ?? null);
    await serializeOwnerWrite(app, project.file.path, async () => {
      await app.fileManager.processFrontMatter(project.file, (fields: unknown) => {
        requireProjectFields(fields);
        if (fieldText(fields['项目ID'] ?? fields.id ?? '').trim() !== project.stableId ||
            canonical(storage.readProgressPlan(fields['项目评价一期']) ?? null) !== expected)
          throw new Error('项目或评价配置已变化，请刷新后重试');
        fields['项目评价一期'] = structuredClone(plan);
      });
      const after = metadata(await app.vault.read(project.file));
      if (canonical(storage.readProgressPlan(after['项目评价一期']) ?? null) !== canonical(plan))
        throw new Error('项目评价配置未保存');
    }, app.vault.adapter);
    markdownCacheFor(app).invalidate(project.file.path);
    project.phaseOnePlan = structuredClone(plan);
    return;
  }
  const expected = canonical(project.sidecar.progressPlan ?? null);
  if (await bodyOwner(app, project)) {
    await patchBodyMetadata(app, project, fields => {
      if (canonical(fields['项目进度构成'] ?? null) !== expected)
        throw new Error('项目进度构成已变更，请刷新后重试');
      fields['项目进度构成'] = structuredClone(plan);
    });
  } else {
    await storage.updateProjectSidecar(app, project.stableId, sidecar => {
      if (canonical(sidecar.progressPlan ?? null) !== expected)
        throw new Error('项目进度构成已变更，请刷新后重试');
      sidecar.progressPlan = structuredClone(plan);
    }, options(project));
  }
  project.sidecar.progressPlan = structuredClone(plan);
}
export async function upsertProjectEvent(app: App, project: ProjectItem, event: storage.ProjectMachineEvent): Promise<void> {
  if (!event.id || !Number.isFinite(dateOnlyOrdinal(event.date))) throw new Error('Invalid Project event');
  if (await bodyOwner(app, project)) await patchBodyMetadata(app, project, fields => { upsertBodyEvent(fields, event); });
  else await storage.upsertProjectMachineEvent(app, project.stableId, event, options(project));
}


/** Caught-error compensation only. A process crash still needs a durable operation/recovery manifest. */
export async function editProjectDetails(app: App, project: ProjectItem, draft: ProjectCreateDraft, destination: string, date: string): Promise<void> {
  draft = JSON.parse(JSON.stringify(draft)) as ProjectCreateDraft;
  const source = project.file.path, target = normalizePath(destination);
  if (!target || !target.toLowerCase().endsWith('.md') || target.split('/').some(part => !part || part === '..' || part === '.') || target.startsWith('/') || target.includes(':')) throw new Error('Invalid Project destination');
  if (target !== source && !project.hasPersistentId) throw new Error('Project rename requires a stable identity and historical reference review');
  const cover: storage.ProjectCover = draft.coverKind === 'image' ? { kind: 'image', path: draft.coverPath }
    : { kind: 'preset', icon: draft.coverIcon, tone: draft.coverTone };
  const event = projectDeadlineChangedEvent(project.stableId, date, project.dueDate ? formatDate(project.dueDate) : '', draft.dueDate);
  if (!Number.isFinite(dateOnlyOrdinal(date))) throw new Error('Invalid Project edit date');
  await serializeOwnerWrite(app.vault.adapter, `project-edit:${project.stableId}`, async () => {
    if (target !== source && app.vault.getAbstractFileByPath(target)) throw new Error('Project destination already exists');
    const rawOwner = await bodyOwner(app, project);
    if (!rawOwner && !sharedMachineJournalEnabled(app.vault.adapter)) throw new Error('Project edit requires shared Journal');
    if (!rawOwner) {
      const baseline = await storage.readProjectSidecar(app, project.stableId);
      if (!baseline || baseline.bodyPath !== source) throw new Error('Project owner path changed; reload before editing');
    }
    const original = await app.vault.read(project.file);
    const owned = (sidecar: storage.ProjectSidecar) => JSON.stringify({ bodyPath: sidecar.bodyPath, description: sidecar.description, cover: sidecar.cover, events: sidecar.events });
    let bodyWritten: string | undefined, before: storage.ProjectSidecar | undefined, applied: storage.ProjectSidecar | undefined;
    const body = (raw: string) => raw.replace(/^---\r?\n[\s\S]*?\r?\n---/, '');
    try {
      const parent = target.split('/').slice(0, -1).join('/');
      if (parent && !await app.vault.adapter.exists(parent)) await app.vault.adapter.mkdir(parent);
      let expected: Record<string, unknown> | undefined;
      await app.fileManager.processFrontMatter(project.file, (fields: unknown) => {
        requireProjectFields(fields);
        const id = fieldText(fields['项目ID'] ?? fields.id ?? '').trim();
        if (project.hasPersistentId ? id !== project.stableId : Boolean(id)) throw new Error('Project identity changed');
        for (const [key, value] of Object.entries(buildProjectUpdateFrontmatter(draft))) {
          if (value === undefined || value === null || value === '') delete fields[key]; else fields[key] = value;
        }
        if (rawOwner) { fields['项目描述'] = draft.description.trim(); fields['项目封面'] = cover; if (event) upsertBodyEvent(fields, event); }
        expected = JSON.parse(JSON.stringify(fields)) as Record<string, unknown>;
      });
      const written = await app.vault.read(project.file), verified = metadata(written);
      if (!expected || JSON.stringify(verified) !== JSON.stringify(expected) || body(written) !== body(original)) throw new Error('Project source verification failed');
      bodyWritten = written;
      if (target !== source) await app.fileManager.renameFile(project.file, target);
      if (project.file.path !== target || await app.vault.read(project.file) !== bodyWritten) throw new Error('Project rename verification failed');
      if (!rawOwner) await storage.updateProjectSidecar(app, project.stableId, sidecar => {
        if (sidecar.bodyPath !== source) throw new Error('Project owner path changed during edit');
        before = JSON.parse(JSON.stringify(sidecar)) as storage.ProjectSidecar;
        sidecar.bodyPath = target; sidecar.description = draft.description.trim(); sidecar.cover = cover;
        if (event) sidecar.events = [event, ...sidecar.events.filter(item => item.id !== event.id)].sort((a, b) => b.date.localeCompare(a.date));
        applied = JSON.parse(JSON.stringify(sidecar)) as storage.ProjectSidecar;
      }, options(project));
      if (rawOwner && await app.vault.adapter.exists(storage.projectSidecarPath(project.stableId))) throw new Error('Project owner changed during edit');
    } catch (error) {
      try {
        if (rawOwner && await app.vault.adapter.exists(storage.projectSidecarPath(project.stableId))) throw new Error('Project owner changed during recovery');
        const current = await app.vault.read(project.file);
        if (current !== original && current !== bodyWritten) throw new Error('Project source changed after the attempted write');
        if (project.file.path !== source && app.vault.getAbstractFileByPath(source)) throw new Error('Original Project path is occupied');
        if (before && applied) {
          const fresh = await storage.readProjectSidecar(app, project.stableId);
          if (!fresh) throw new Error('Project Journal state is unavailable');
          if (owned(fresh) !== owned(before)) {
            if (owned(fresh) !== owned(applied)) throw new Error('Project metadata changed externally');
            await storage.updateProjectSidecar(app, project.stableId, sidecar => {
              if (owned(sidecar) !== owned(applied!)) throw new Error('Project metadata changed during recovery');
              Object.assign(sidecar, { bodyPath: before!.bodyPath, description: before!.description, cover: before!.cover, events: before!.events });
            }, options(project));
          }
        }
        if (project.file.path !== source) await app.fileManager.renameFile(project.file, source);
        if (current !== original) await app.vault.process(project.file, raw => {
          if (raw !== bodyWritten) throw new Error('Project source changed during recovery');
          return original;
        });
        if (project.file.path !== source || await app.vault.read(project.file) !== original) throw new Error('Project recovery verification failed');
      } catch (recovery) {
        throw new Error(`Project edit failed; recovery requires review: ${recovery instanceof Error ? recovery.message : String(recovery)}`);
      }
      throw error;
    } finally {
      markdownCacheFor(app).invalidate(source); markdownCacheFor(app).invalidate(target);
    }
  });
}

export async function setProjectRetention(app: App, project: ProjectItem, next: ProjectRetention): Promise<void> {
  if (!project.hasPersistentId) throw new Error('项目缺少稳定 ID');
  await serializeOwnerWrite(app, project.file.path, async () => {
    if (app.vault.getAbstractFileByPath(project.file.path) !== project.file)
      throw new Error('项目来源已变化');
    await app.fileManager.processFrontMatter(project.file, (value: unknown) => {
      requireProjectFields(value);
      const current = value['项目保留状态'] ?? 'active';
      const id = fieldText(value['项目ID'] ?? value.id ?? '').trim();
      if (id !== project.stableId || current !== (project.retention ?? 'active'))
        throw new Error('项目状态已变化，请重新打开');
      if (next === 'active') delete value['项目保留状态'];
      else value['项目保留状态'] = next;
    });
    const saved = metadata(await app.vault.read(project.file));
    if ((saved['项目保留状态'] ?? 'active') !== next) throw new Error('项目状态未保存');
  }, app.vault.adapter);
  markdownCacheFor(app).invalidate(project.file.path);
  project.retention = next;
}

export async function reopenPhaseOneProject(app: App, project: ProjectItem): Promise<void> {
  if (!project.hasPersistentId || !project.completed) throw new Error('项目当前无法重新打开');
  const reopenedAt = new Date().toISOString();
  await serializeOwnerWrite(app, project.file.path, async () => {
    await app.fileManager.processFrontMatter(project.file, (fields: unknown) => {
      requireProjectFields(fields);
      if (fieldText(fields['项目ID'] ?? fields.id ?? '').trim() !== project.stableId ||
          fields['状态'] !== '已完成' || fields['完成情况'] !== true ||
          fieldText(fields['结项日期'] ?? '') !== project.completedAt ||
          ['archived', 'deleted'].includes(fieldText(fields['项目保留状态'])))
        throw new Error('项目状态已变化，请重新打开');
      fields['状态'] = '进行中';
      fields['完成情况'] = false;
      delete fields['结项日期'];
      fields['项目重新打开时间'] = reopenedAt;
    });
    const saved = metadata(await app.vault.read(project.file));
    if (saved['完成情况'] !== false || saved['状态'] !== '进行中' || saved['项目重新打开时间'] !== reopenedAt) throw new Error('重新打开项目失败');
  }, app.vault.adapter);
  markdownCacheFor(app).invalidate(project.file.path);
  Object.assign(project, { phaseOneReopenedAt: reopenedAt, completed: false, frontmatterCompleted: false, completedAt: '', lifecycleState: 'running', status: '进行中' });
}
