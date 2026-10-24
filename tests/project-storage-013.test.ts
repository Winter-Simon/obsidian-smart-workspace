import test from "node:test";
import assert from "node:assert/strict";
import { TFile } from "obsidian";
import { appendProjectTaskContent } from "../src/data/project-tasks.ts";
import { normalizeRecurrenceDraft, reviseRecurrence } from "../src/data/recurrence.ts";
import { upsertProjectMetricRecord } from "../src/data/project-metrics.ts";
import { buildProjectMigrationSnapshot, ensureProjectStorageMigration, ensureProjectTaskStorage, isLegacyControlDescription, projectSidecarPath, updateProjectStoragePaths } from "../src/data/project-storage.ts";
import { projectTaskStorePath } from "../src/data/project-task-store.ts";
import { builtInAchievements } from "../src/feedback/achievements/builtins.ts";
import { evaluateAchievement } from "../src/feedback/achievements/engine.ts";
import type { AchievementFacts } from "../src/feedback/achievements/types.ts";
import { isProjectBodyPath } from "../src/data/project-path.ts";


test("project discovery excludes generated _tasks trees", () => {
  const root = "个人工作区/项目与执行委员会";
  assert.equal(isProjectBodyPath(root, `${root}/研习部/示例项目Ⅱ.md`), true);
  assert.equal(isProjectBodyPath(root, `${root}/研习部/_tasks/示例项目Ⅱ.md`), false);
  assert.equal(isProjectBodyPath(root, `${root}/研习部/_tasks/_tasks/示例项目Ⅱ.md`), false);
  assert.equal(isProjectBodyPath(root, "项目与执行委员会/研习部/示例项目Ⅱ.md"), false);
});

test("legacy _tasks owner migrates into stable machine task store", async () => {
  const projectId = "project-stable-legacy";
  const legacyPath = "Projects/_tasks/旧项目.md";
  const canonical = projectTaskStorePath(projectId);
  const todo = `---\n项目ID: ${projectId}\n---\n\n# 项目待办\n\n- [ ] 保留任务\n`;
  const sidecar = {
    schemaVersion: 2, projectId, bodyPath: "Projects/旧项目.md", taskPath: legacyPath, description: "",
    cover: { kind: "preset", icon: "folder-kanban", tone: "slate" }, weights: { metrics: 0.7, todos: 0.3 },
    featuredMetricIds: [], metrics: [], records: [], events: [], reviewPolicy: { intervalDays: 7, lastReviewedDate: null },
    legacyArchive: { recurringTasks: [], metricDeltaTasks: [], occurrences: [], projectLogs: [], completionStrategy: null },
    migration: { version: "0.13.0", status: "complete", backupPath: "backup", migratedAt: "2026-09-01", report: { retiredRecurringTasks: [], retiredMetricDeltaTasks: [], taskCount: 1, recordCount: 0, needsBaselineConfirmation: [] } }
  } as any;
  const files = new Map<string, string>([[legacyPath, todo], [projectSidecarPath(projectId), JSON.stringify(sidecar)]]);
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path),
    read: async (path: string) => { const value = files.get(path); if (value === undefined) throw new Error(path); return value; },
    write: async (path: string, value: string) => { files.set(path, value); },
    remove: async (path: string) => { files.delete(path); },
    mkdir: async () => undefined
  } } } as never;
  const migrated = await ensureProjectTaskStorage(app, sidecar);
  assert.equal(migrated.taskPath, canonical);
  assert.equal(files.get(canonical), todo);
  assert.equal(files.has(legacyPath), false);
});

test("renaming project body keeps stable machine task owner", async () => {
  const projectId = "project-stable-rename";
  const taskPath = projectTaskStorePath(projectId);
  const sidecar = {
    schemaVersion: 2, projectId, bodyPath: "Projects/旧名.md", taskPath, description: "",
    cover: { kind: "preset", icon: "folder-kanban", tone: "slate" }, weights: { metrics: 0.7, todos: 0.3 },
    featuredMetricIds: [], metrics: [], records: [], events: [], reviewPolicy: { intervalDays: 7, lastReviewedDate: null },
    legacyArchive: { recurringTasks: [], metricDeltaTasks: [], occurrences: [], projectLogs: [], completionStrategy: null },
    migration: { version: "0.13.0", status: "complete", backupPath: "backup", migratedAt: "2026-09-01", report: { retiredRecurringTasks: [], retiredMetricDeltaTasks: [], taskCount: 0, recordCount: 0, needsBaselineConfirmation: [] } }
  } as any;
  const sidecarPath = projectSidecarPath(projectId);
  const files = new Map<string, string>([[sidecarPath, JSON.stringify(sidecar)]]);
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path),
    read: async (path: string) => files.get(path) ?? "",
    write: async (path: string, value: string) => { files.set(path, value); }
  } } } as never;
  const result = await updateProjectStoragePaths(app, projectId, "Projects/新名.md");
  const updated = JSON.parse(files.get(sidecarPath) ?? "{}");
  assert.equal(result, taskPath);
  assert.equal(updated.taskPath, taskPath);
  assert.equal(updated.bodyPath, "Projects/新名.md");
});

function complexSource(): { source: string; frontmatter: Record<string, unknown> } {
  const frontmatter = {
    项目ID: "project-stable-1", 项目类型: "健康", 项目性质: "普通项目", 起始日期: "2026-09-01", 计划日期: "2026-10-01", 状态: "进行中", 完成情况: false,
    结项策略: "children-all",
    项目指标: [{ id: "metric-weight", 名称: "体重", 数据方式: "record", 单位: "kg", 必需: true, 统计: "average", 窗口: "rolling-7-days", 比较: "<=", 目标: 70, 采样: "daily" }]
  };
  let source = `---\n项目ID: project-stable-1\n项目类型: 健康\n项目性质: 普通项目\n起始日期: 2026-09-01\n计划日期: 2026-10-01\n状态: 进行中\n完成情况: false\n结项策略: children-all\n项目指标:\n  - id: metric-weight\n---\n\n# 项目正文\n\n这是用户写的自由正文，必须保留。\n\n## 项目任务\n\n## 结项清单\n\n## 指标记录\n\n# 项目日志\n`;
  source = appendProjectTaskContent(source, { id: "PT-DONE", section: "checklist", title: "完成验收", completed: true, childLines: ["  - [x] 子项一", "  - [ ] 子项二"] }).content;
  const recurrence = reviseRecurrence(null, normalizeRecurrenceDraft({ kind: "daily" }, "2026-09-01"), "2026-09-01", "once");
  source = appendProjectTaskContent(source, { id: "PT-RECUR", title: "每日训练", recurrence, quantity: { current: 2, total: 5, unit: "组" } }).content;
  source = appendProjectTaskContent(source, { id: "PT-PLAIN", title: "普通任务" }).content;
  source = appendProjectTaskContent(source, { id: "PT-DELTA", title: "体重 · 今日推进", metricId: "metric-weight", metricCommittedQuantity: 1, quantity: { current: 1, total: 2, unit: "kg" } }).content;
  source = upsertProjectMetricRecord(source, { id: "metric-weight", name: "体重" }, "2026-09-02", 72, "起点");
  source = upsertProjectMetricRecord(source, { id: "metric-weight", name: "体重" }, "2026-09-09", 71, "复测");
  return { source, frontmatter };
}

test("complex migration preserves prose/tasks/records and archives retired semantics", () => {
  const { source, frontmatter } = complexSource();
  const snapshot = buildProjectMigrationSnapshot(source, "Projects/减脂.md", { frontmatter, migrationDate: "2026-09-10" });
  assert.equal(snapshot.projectId, "project-stable-1");
  assert.match(snapshot.bodyContent, /这是用户写的自由正文/);
  assert.doesNotMatch(snapshot.bodyContent, /项目任务|结项清单|指标记录|sws:project-task|sws:project-metric-delta/);
  assert.match(snapshot.todoContent, /完成验收/);
  assert.match(snapshot.todoContent, /每日训练/);
  assert.match(snapshot.todoContent, /普通任务/);
  assert.doesNotMatch(snapshot.todoContent, /今日推进|sws:|recurrence|:\d+\/\d+/);
  assert.equal(snapshot.sidecar.records.length, 2);
  assert.equal(snapshot.sidecar.legacyArchive.recurringTasks.length, 1);
  assert.equal(snapshot.sidecar.legacyArchive.metricDeltaTasks.length, 1);
  assert.equal(snapshot.sidecar.metrics[0].baseline, 72);
  assert.equal(snapshot.sidecar.metrics[0].baselineProvisional, true);
});

test("simple legacy project gets record seed without losing identity or body", () => {
  const source = `---\n项目ID: project-simple\n项目类型: 学习\n当前输入: 3\n目标输入: 10\n输入类型: 章节\n输入单位: 章\n完成情况: false\n---\n\n# 项目正文\n\n简单项目说明。\n`;
  const snapshot = buildProjectMigrationSnapshot(source, "Projects/简单.md", { migrationDate: "2026-09-10" });
  assert.equal(snapshot.projectId, "project-simple");
  assert.match(snapshot.bodyContent, /简单项目说明/);
  assert.equal(snapshot.sidecar.metrics.length, 1);
  assert.equal(snapshot.sidecar.records[0].source, "legacy-current-seed");
  assert.equal(snapshot.sidecar.records[0].value, 3);
});

test("description fallback only accepts prose inside the explicit body section", () => {
  const source = `---\n项目ID: project-description\n项目类型: 健康\n---\n\n- 启：建立项目\n\n# 项目正文\n\n- 启：正文控制行\n- [ ] 待办\n\n这是一段用户自然描述。\n\n| 日期 | 值 |\n| --- | --- |\n`;
  const snapshot = buildProjectMigrationSnapshot(source, "Projects/描述.md", { migrationDate: "2026-09-10" });
  assert.equal(snapshot.sidecar.description, "这是一段用户自然描述。");
});

test("explicit description wins over inferred body prose", () => {
  const source = `---\n项目ID: project-explicit-description\n项目描述: 用户手工描述\n---\n\n# 项目正文\n\n另一段正文。\n`;
  const snapshot = buildProjectMigrationSnapshot(source, "Projects/显式描述.md", { migrationDate: "2026-09-10" });
  assert.equal(snapshot.sidecar.description, "用户手工描述");
  assert.equal(isLegacyControlDescription("- 启：建立项目"), true);
  assert.equal(isLegacyControlDescription("这是用户手工描述"), false);
});

test("completed project remains completed with stable achieved date", () => {
  const source = `---\n项目ID: project-completed\n项目类型: 工作\n状态: 已完成\n完成情况: true\n结项日期: 2026-08-31\n---\n\n# 项目正文\n\n完成后的总结。\n`;
  const snapshot = buildProjectMigrationSnapshot(source, "Projects/完成.md", { migrationDate: "2026-09-10" });
  assert.match(snapshot.bodyContent, /完成情况: true/);
  assert.match(snapshot.bodyContent, /结项日期: 2026-08-31/);
  assert.ok(snapshot.sidecar.events.some((event) => event.kind === "completed" && event.date === "2026-08-31"));
  const facts: AchievementFacts = {
    today: "2026-09-10", guardCurrent: 0, guardBest: 0, records: 0, closures: 0, habits: [], decisions: [],
    projects: [{ id: snapshot.projectId, path: "Projects/完成.md", name: "完成", progress: 100, completed: true, active: false, milestones: [] }],
    finance: { transactionCount: 0, reconcileBest: 0, positiveMonthCount: 0, currentMonth: { savingsRate: null, budgetUsage: null, emergencyFundProgress: null, emergencyFundTargetCents: 0 } }
  };
  const completion = builtInAchievements(facts).find((item) => item.id === `builtin:project:${snapshot.projectId}:completed`)!;
  assert.equal(evaluateAchievement(completion, facts, []).unlocked, true);
});

test("vault migration creates one backup/todo/sidecar and reruns idempotently", async () => {
  const { source } = complexSource();
  const files = new Map<string, string>([["Projects/减脂.md", source]]);
  const objects = new Map<string, TFile>();
  const body = Object.assign(new TFile(), { path: "Projects/减脂.md", basename: "减脂" });
  objects.set(body.path, body);
  const adapter = {
    exists: async (path: string) => files.has(path) || [...files.keys()].some((key) => key.startsWith(`${path}/`)),
    read: async (path: string) => { const value = files.get(path); if (value === undefined) throw new Error(path); return value; },
    write: async (path: string, value: string) => { files.set(path, value); },
    mkdir: async (_path: string) => undefined
  };
  const vault = {
    adapter,
    getAbstractFileByPath: (path: string) => objects.get(path) ?? null,
    read: async (file: TFile) => files.get((file as TFile & { path: string }).path)!,
    modify: async (file: TFile, value: string) => { files.set((file as TFile & { path: string }).path, value); },
    create: async (path: string, value: string) => { const file = Object.assign(new TFile(), { path, basename: path.split("/").at(-1)!.replace(/\.md$/, "") }); objects.set(path, file); files.set(path, value); return file; }
  };
  const app = { vault } as never;
  const first = await ensureProjectStorageMigration(app, { projectFolder: "Projects" } as never, body, source);
  const counts = { files: files.size, todo: files.get(first.snapshot.taskPath), sidecar: files.get(first.snapshot.sidecarPath), backup: files.get(first.snapshot.backupPath) };
  const second = await ensureProjectStorageMigration(app, { projectFolder: "Projects" } as never, body, files.get(body.path)!);
  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(files.size, counts.files);
  assert.equal(files.get(first.snapshot.taskPath), counts.todo);
  assert.equal(files.get(first.snapshot.sidecarPath), counts.sidecar);
  assert.equal(files.get(first.snapshot.backupPath), counts.backup);
});

test("completed migration clears only an inferred legacy control-line description", async () => {
  const original = `---\n项目ID: project-contaminated\n项目类型: 健康\n---\n\n# 项目正文\n\n- 启：建立项目\n`;
  const built = buildProjectMigrationSnapshot(original, "Projects/污染.md", { migrationDate: "2026-09-10" });
  built.sidecar.description = "- 启：建立项目";
  built.sidecar.migration.status = "complete";
  const bodyContent = `---\n项目ID: project-contaminated\n项目类型: 健康\n---\n\n# 项目正文\n`;
  const files = new Map<string, string>([
    [built.bodyPath, bodyContent],
    [built.backupPath, original],
    [built.sidecarPath, JSON.stringify(built.sidecar)]
  ]);
  const body = Object.assign(new TFile(), { path: built.bodyPath, basename: "污染" });
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path),
    read: async (path: string) => files.get(path)!,
    write: async (path: string, value: string) => { files.set(path, value); }
  } } } as never;
  const result = await ensureProjectStorageMigration(app, { projectFolder: "Projects" } as never, body, bodyContent);
  assert.equal(result.changed, true);
  assert.equal(result.snapshot.sidecar.description, "");
  assert.equal(JSON.parse(files.get(built.sidecarPath)!).description, "");
});

test("completed migration preserves an explicit user description from its backup", async () => {
  const original = `---\n项目ID: project-explicit-control\n项目描述: - 启：用户原文\n---\n\n# 项目正文\n`;
  const built = buildProjectMigrationSnapshot(original, "Projects/显式控制描述.md", { migrationDate: "2026-09-10" });
  built.sidecar.description = "- 启：用户原文";
  built.sidecar.migration.status = "complete";
  const bodyContent = `---\n项目ID: project-explicit-control\n---\n\n# 项目正文\n`;
  const files = new Map<string, string>([
    [built.bodyPath, bodyContent],
    [built.backupPath, original],
    [built.sidecarPath, JSON.stringify(built.sidecar)]
  ]);
  const body = Object.assign(new TFile(), { path: built.bodyPath, basename: "显式控制描述" });
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path),
    read: async (path: string) => files.get(path)!,
    write: async (path: string, value: string) => { files.set(path, value); }
  } } } as never;
  const result = await ensureProjectStorageMigration(app, { projectFolder: "Projects" } as never, body, bodyContent);
  assert.equal(result.changed, false);
  assert.equal(result.snapshot.sidecar.description, "- 启：用户原文");
});
