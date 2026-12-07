import { propertyText } from "../utils/property-text";
import { PROJECT_METRIC_ZONE, localDateAt } from "../todo/metric-evaluator";
import { legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { sharedMachineJournalEnabled } from "./machine-sync-store";
import { upsertProjectEvent } from "./project-non-todo";
import { parseYaml, stringifyYaml, normalizePath, type App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { loadProjects, type ProjectItem } from "./projects";
import { createProjectStableId } from "./project-identity";
import { projectCompletionEvent, projectMaintenanceCompletionGateSatisfied } from "./project-lifecycle";
import { upsertManualJourneyEventInVault } from "./journey-service";
import { commitMarkdownBatch, type MarkdownChange } from "./markdown-batch";
import { formatDate, dateOnlyOrdinal } from "../utils/date";
import { updateProjectSidecar } from "./project-storage";

/** Persist completion identity/date first; a fenced retry repairs the remaining history writes. */
export async function closeProject(app: App, settings: SmartHomepageSettings, project: ProjectItem, date = formatDate(new Date()),
  checkProgressPlan?: (project: ProjectItem) => Promise<void>,
  phaseOneEvaluation?: (project: ProjectItem) => Promise<import("../todo/project-metric-phase1").ProjectEvaluationSnapshot>, expectedContent?: string): Promise<void> {
  if (!phaseOneEvaluation && !projectMaintenanceCompletionGateSatisfied(project, date)) throw new Error(`维护型项目需维持至 ${project.dueDate ? formatDate(project.dueDate) : "计划日期"} 后方可结项。`);
  const fenced = legacyDailyTodoFenceEnabled(app.vault.adapter);
  if (!Number.isFinite(dateOnlyOrdinal(date))) throw new Error("结项日期无效。");
  if (fenced && !sharedMachineJournalEnabled(app.vault.adapter)) throw new Error("Project close requires shared Journal");
  if (fenced && ["invalid-sidecar", "sidecar-conflict"].includes(project.legacyReadOnly?.reason ?? "")) throw new Error("Project owner requires review before closing");
  if (!fenced && (!project.completionEligible || project.completed || project.abolished || project.lifecycleState === "establishing")) throw new Error("项目结项条件已变化，请重新检查。");
  const read = async (rawPath: string): Promise<{ path: string; content: string | null }> => {
    const path = normalizePath(rawPath.trim());
    if (!path || !path.endsWith(".md")) throw new Error("结项目标必须是 Markdown 文件。");
    const file = app.vault.getAbstractFileByPath(path);
    if (file && !(file instanceof TFile)) throw new Error(`目标路径为文件夹：${path}`);
    return { path, content: file ? await app.vault.read(file) : null };
  };
  const source = await read(project.file.path);
  if (source.content === null) throw new Error("项目文件已移动或删除。");
  if (expectedContent !== undefined && source.content !== expectedContent) throw new Error("项目内容已更新，请重新打开后结项。");
  const frontmatterMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source.content);
  const frontmatter = frontmatterMatch ? parseYaml(frontmatterMatch[1]) as Record<string, unknown> : {};
  if (!frontmatter || typeof frontmatter !== "object" || Array.isArray(frontmatter)) throw new Error("项目 frontmatter 无法读取。");
  const completedDate = propertyText(frontmatter['结项日期']);
  const retry = fenced && frontmatter['完成情况'] === true && frontmatter['状态'] === '已完成' && Number.isFinite(dateOnlyOrdinal(completedDate));
  const hasPlanConditions = project.sidecar?.progressPlan?.members.some(member => member.requiredForCompletion);
  const completionEligible = project.completionEligible || Boolean(checkProgressPlan && hasPlanConditions && project.completionConditionTotal === 0);
  if (!retry && (frontmatter["完成情况"] === true || ["已完成", "废止", "立项中"].includes(String(frontmatter["状态"])))) throw new Error("项目状态已变化，请重新打开后结项。");
  if (fenced && !retry && ((!completionEligible && !phaseOneEvaluation) || project.completed || project.abolished || project.lifecycleState === 'establishing')) throw new Error('项目结项条件已变化，请重新检查。');
  if (retry) date = completedDate;
  if (fenced && project.hasPersistentId && frontmatter['项目ID'] !== project.stableId) throw new Error('Project identity changed before close');
  if (retry && !frontmatter['项目ID']) throw new Error('Completed Project identity requires historical review');
  const projectId = propertyText(frontmatter["项目ID"]) || (project.hasPersistentId ? project.stableId : createProjectStableId());
  const changes: MarkdownChange[] = [];
  const body = frontmatterMatch ? source.content.slice(frontmatterMatch[0].length) : source.content;
  const snapshot = !retry && phaseOneEvaluation ? await phaseOneEvaluation(project) : undefined;
  if (snapshot?.blockers.length) throw new Error(`待达成：${snapshot.blockers.join("、")}`);
  const previous = frontmatter["项目结项评价"];
  const previousEvaluations: unknown[] = Array.isArray(previous) ? previous : [];
  const history = snapshot ? { "项目结项评价": [...previousEvaluations, snapshot] } : {};
  const after = `---\n${stringifyYaml({ ...frontmatter, ...history, "项目ID": projectId, "完成情况": true, "状态": "已完成", "结项日期": date }).trimEnd()}\n---\n${body}`;
  if (!retry && hasPlanConditions && !phaseOneEvaluation) {
    if (!checkProgressPlan) throw new Error('请从支持项目进度计划的工作台结项。');
    await checkProgressPlan(project);
  }
  if (!retry) changes.push({ path: source.path, before: source.content, after });
  await commitMarkdownBatch(app, changes);
  const savedSnapshot = snapshot ?? (retry && phaseOneEvaluation ? project.lastEvaluationSnapshot : undefined);
  const attempt = savedSnapshot?.version === 1 ? Date.parse(savedSnapshot.recordedAt) : NaN;
  const event = projectCompletionEvent(project, projectId, date);
  if (Number.isFinite(attempt)) event.id = event.id.replace(/:completed$/, `:phase-one-${attempt}:completed`);
  await upsertManualJourneyEventInVault(app, settings, event);
  const structural = { id: `project-complete:${projectId}${Number.isFinite(attempt) ? ':' + attempt : ''}`, date, kind: 'completed' as const, title: '项目结项', summary: '完成条件已严格满足，项目正式结项。' };
  if (fenced) await upsertProjectEvent(app, { ...project, stableId: projectId, hasPersistentId: true }, structural);
  else await updateProjectSidecar(app, projectId, sidecar => {
    sidecar.events = [structural, ...sidecar.events.filter(event => event.id !== structural.id)];
  });
}

export async function closeVerifiedProject(app: App, settings: SmartHomepageSettings, project: ProjectItem,
  evaluate: (fresh: ProjectItem, at: string) => Promise<import("../todo/project-metric-phase1").ProjectEvaluationSnapshot>): Promise<ProjectItem> {
  const at = new Date().toISOString();
  const expectedContent = await app.vault.read(project.file);
  const matches = (await loadProjects(app, settings)).filter(item => item.hasPersistentId && item.stableId === project.stableId);
  const fresh = matches.length === 1 ? matches[0] : null;
  if (!fresh || (fresh.retention && fresh.retention !== "active") || fresh.file.path !== project.file.path) throw new Error("项目来源已变化，请重新打开。");
  let snapshot: import("../todo/project-metric-phase1").ProjectEvaluationSnapshot | undefined;
  await closeProject(app, settings, fresh, localDateAt(at, PROJECT_METRIC_ZONE), undefined,
    async item => snapshot = await evaluate(item, at), expectedContent);
  return { ...fresh, lastEvaluationSnapshot: snapshot ?? fresh.lastEvaluationSnapshot,
    completedAt: snapshot?.asOf ?? fresh.completedAt, frontmatterCompleted: true, completed: true, lifecycleState: "completed", status: "已完成" };
}
