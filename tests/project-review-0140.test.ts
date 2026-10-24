import assert from "node:assert/strict";
import test from "node:test";
import { TFile } from "obsidian";
import { evaluateProjectMetrics, type NumericMetricDefinition, type NumericMetricRecord } from "../src/data/project-metrics.ts";
import { checklistSourceFor, commitProjectReview, commitTodayProjectDispatch, cumulativeQuotaRecommendation, currentProjectDispatchSnapshot, incompleteChecklistCandidates, isCumulativeQuotaMetric, loadTodayProjectActions, locateChecklistSource, partitionTodayProjectActions, pendingTodayProjectDispatchIds, projectReviewStatus, setMetricQuotaActionAcknowledged, setPersistedProjectActionCompleted } from "../src/data/project-review.ts";
import { parseProjectTodoMarkdown } from "../src/data/project-progress.ts";
import { projectTodoDisplayKey } from "../src/data/project-todo-order.ts";
import { copyProjectTodoDisplayState, identifyProjectTodoDisplayItems } from "../src/data/project-todo-display-state.ts";
import { createDailySidecar, dailySidecarPath, readDailySidecar } from "../src/data/daily-sidecar.ts";
import { projectSidecarPath, readProjectSidecar, sameDayMetricValue, writeProjectMetricSidecarRecord } from "../src/data/project-storage.ts";
import type { ProjectItem } from "../src/data/projects.ts";
import { calculateTodayProgress, createTodayScoreItem } from "../src/feedback/today-progress.ts";

function metric(id: string, frequency: NumericMetricDefinition["sampleFrequency"] = "daily", aggregate: NumericMetricDefinition["aggregate"] = "latest"): NumericMetricDefinition {
  return { id, name: id, dataKind: "record", unit: "页", required: true, current: null, aggregate, window: { kind: "all-history" }, comparator: ">=", target: 100, targetMax: null, sustain: 1, sampleFrequency: frequency, legacy: false, baseline: 0, weight: 1, needsBaselineConfirmation: false };
}

function project(metrics: NumericMetricDefinition[] = [], records: NumericMetricRecord[] = [], date = "2026-09-11"): ProjectItem {
  return {
    stableId: "P1", name: "示例项目", lifecycleState: "running", dueDate: new Date("2026-09-15T12:00:00"),
    metrics, metricRecords: records, metricEvaluations: evaluateProjectMetrics(metrics, records, date), projectTodos: [], taskPath: "projects/_tasks/p.md",
    sidecar: { reviewPolicy: { intervalDays: 7, lastReviewedDate: "2026-09-04" } }
  } as ProjectItem;
}

function mockApp(sidecar?: ReturnType<typeof createDailySidecar>) {
  const files = new Map<string, string>();
  if (sidecar) files.set(dailySidecarPath(sidecar.date), `${JSON.stringify(sidecar, null, 2)}\n`);
  return {
    vault: { adapter: {
      exists: async (path: string) => files.has(path),
      read: async (path: string) => files.get(path) ?? "",
      write: async (path: string, value: string) => { files.set(path, value); },
      mkdir: async () => undefined
    } }
  } as never;
}

function projectSidecar(projectId = "P1") {
  return {
    schemaVersion: 2, projectId, bodyPath: "projects/p.md", taskPath: "projects/_tasks/p.md", description: "",
    cover: { kind: "preset", icon: "folder-kanban", tone: "slate" }, weights: { metrics: 0.7, todos: 0.3 },
    featuredMetricIds: [], metrics: [], records: [], events: [], reviewPolicy: { intervalDays: 7, lastReviewedDate: null },
    legacyArchive: { recurringTasks: [], metricDeltaTasks: [], occurrences: [], projectLogs: [], completionStrategy: null },
    migration: { version: "0.13.0", status: "complete", backupPath: "backup", migratedAt: "now", report: { retiredRecurringTasks: [], retiredMetricDeltaTasks: [], taskCount: 0, recordCount: 0, needsBaselineConfirmation: [] } }
  };
}

test("Today dispatch mirrors the Project page's pending visual order, numbering and nested tasks", async () => {
  const item = project();
  const markdown = [
    "# 项目任务",
    "- [ ] 三维中心势下转动不变问题的解",
    "- [x] 已完成",
    "- [ ] 算符矩阵元的计算与意义",
    "- [ ] 坐标基下角动量的本征函数",
    "- [ ] 各向同性谐振子问题",
    "- [ ] 角动量算符的坐标表示",
    "- [ ] 球谐函数问题",
    "  - [ ] 了解求解球谐函数的两种方法",
    "  - [ ] 计算几项波函数并了解物理图像",
    ""
  ].join("\n");
  item.projectTodos = parseProjectTodoMarkdown(markdown);
  const state = copyProjectTodoDisplayState();
  identifyProjectTodoDisplayItems(item.projectTodos, state);
  const byName = (name: string) => item.projectTodos.find((entry) => entry.text === name)!;
  const rootKey = (name: string) => projectTodoDisplayKey(byName(name), "root");
  state.orders["root:pending"] = { sequence: JSON.stringify([
    rootKey("角动量算符的坐标表示"), rootKey("坐标基下角动量的本征函数"),
    rootKey("球谐函数问题"), rootKey("三维中心势下转动不变问题的解"),
    rootKey("各向同性谐振子问题"), rootKey("算符矩阵元的计算与意义")
  ]) };
  const spherical = byName("球谐函数问题");
  const sphericalKey = rootKey("球谐函数问题");
  state.orders[`children:${sphericalKey}`] = { sequence: JSON.stringify([
    projectTodoDisplayKey(spherical.children[1]!, sphericalKey), projectTodoDisplayKey(spherical.children[0]!, sphericalKey)
  ]) };
  item.sidecar.todoDisplay = state;
  const expected = [
    ["01", "角动量算符的坐标表示", 0],
    ["02", "坐标基下角动量的本征函数", 0],
    ["03", "球谐函数问题", 0],
    ["03.1", "计算几项波函数并了解物理图像", 1],
    ["03.2", "了解求解球谐函数的两种方法", 1],
    ["04", "三维中心势下转动不变问题的解", 0],
    ["05", "各向同性谐振子问题", 0],
    ["06", "算符矩阵元的计算与意义", 0]
  ] as const;
  const direct = incompleteChecklistCandidates(item);
  assert.deepEqual(direct.map(({ displayNumber, item: row, depth }) => [displayNumber, row.text, depth]), expected);
  assert.deepEqual(direct.slice(3, 5).map(({ source }) => source.parentTrail), [["球谐函数问题"], ["球谐函数问题"]]);

  // A Today workspace snapshot may precede a Project rename, subtask or order save.
  // Opening the picker must replace both the Markdown rows and the sidecar revision.
  const currentSidecar = { ...projectSidecar(), todoDisplay: state };
  const files = new Map<string, string>([
    [projectSidecarPath("P1"), JSON.stringify(currentSidecar)],
    [currentSidecar.taskPath, markdown]
  ]);
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path),
    read: async (path: string) => files.get(path) ?? "",
    write: async (path: string, value: string) => { files.set(path, value); },
    mkdir: async () => undefined
  } } } as never;
  const stale = { ...item, projectTodos: parseProjectTodoMarkdown("# 项目任务\n- [ ] 旧缓存\n"),
    sidecar: { ...item.sidecar, todoDisplay: undefined } };
  const fresh = await currentProjectDispatchSnapshot(app, stale);
  assert.equal(fresh.taskPath, currentSidecar.taskPath);
  assert.deepEqual(
    incompleteChecklistCandidates(fresh).map(({ displayNumber, item: row, depth }) => [displayNumber, row.text, depth]), expected
  );
  const selected = incompleteChecklistCandidates(fresh).filter((entry) => ["03", "03.1"].includes(entry.displayNumber));
  await commitTodayProjectDispatch(app, fresh, {
    checklistSources: selected.map(({ source }) => source), adHocTitle: ""
  }, "2026-09-11", "日记/2026-09-11.md");
  const saved = await readDailySidecar(app, "2026-09-11");
  assert.deepEqual(saved?.projectActions.map(({ title }) => title), [
    "球谐函数问题", "计算几项波函数并了解物理图像"
  ]);
  assert.equal(files.get(currentSidecar.taskPath), markdown, "dispatch never reorders or writes original project Markdown");
  assert.deepEqual(JSON.parse(files.get(projectSidecarPath("P1")) ?? "{}").todoDisplay, state, "dispatch preserves custom order");
});

test("project review interval observes due boundaries and missing anchors are due", () => {
  assert.equal(projectReviewStatus(project(), "2026-09-10").due, false);
  assert.equal(projectReviewStatus(project(), "2026-09-11").due, true);
  const legacy = project(); legacy.sidecar.reviewPolicy.lastReviewedDate = null;
  assert.equal(projectReviewStatus(legacy, "2026-09-01").due, true);
  legacy.lifecycleState = "completed";
  assert.equal(projectReviewStatus(legacy, "2026-09-01").due, false);
});

test("daily weekly and manual sampleDue project to Today while a quota suppresses the generic record action", async () => {
  const metrics = [metric("daily", "daily"), metric("weekly", "weekly"), metric("manual", "manual"), metric("sum", "daily", "sum")];
  const item = project(metrics, []);
  const sidecar = createDailySidecar("2026-09-11", "日记/2026-09-11.md");
  sidecar.projectActions.push({ id: "Q", projectId: "P1", kind: "metric-quota", title: "今日页数", status: "pending", createdAt: "now", metricId: "sum", quota: 10, unit: "页" });
  const actions = await loadTodayProjectActions(mockApp(sidecar), [item], "2026-09-11");
  assert.deepEqual(actions.filter((action) => action.kind === "metric-record").map((action) => action.metricId).sort(), ["daily", "weekly"]);
  assert.ok(actions.some((action) => action.kind === "metric-quota" && action.metricId === "sum"));
  assert.ok(!actions.some((action) => action.metricId === "manual"));
});

test("automatic Today actions split ordinary records from Review-eligible cumulative quotas", async () => {
  const weight = metric("weight", "daily", "latest");
  weight.name = "体重";
  const cumulative = metric("book", "daily", "sum");
  cumulative.name = "《漫步华尔街》";
  const rollingSum = metric("rolling", "daily", "sum");
  rollingSum.window = { kind: "rolling-days", days: 7 };
  const item = project([weight, cumulative, rollingSum], []);

  assert.equal(isCumulativeQuotaMetric(item, cumulative, "2026-09-11"), true);
  assert.equal(isCumulativeQuotaMetric(item, weight, "2026-09-11"), false);
  assert.equal(isCumulativeQuotaMetric(item, rollingSum, "2026-09-11"), false);
  const actions = await loadTodayProjectActions(mockApp(), [item], "2026-09-11");
  assert.deepEqual(actions.filter((action) => action.kind === "metric-record").map((action) => action.metricId).sort(), ["rolling", "weight"]);
  assert.ok(!actions.some((action) => action.metricId === "book"));

  item.dueDate = null;
  const withoutDeadline = await loadTodayProjectActions(mockApp(), [item], "2026-09-11");
  assert.ok(withoutDeadline.some((action) => action.kind === "metric-record" && action.metricId === "book"));
});

test("historical metric-record actions evaluate sample completion at the requested date", async () => {
  const weight = metric("weight", "daily", "latest");
  weight.name = "体重";
  const records: NumericMetricRecord[] = [
    { metricId: "weight", date: "2026-09-19", value: 72.6, note: "", line: 0 }
  ];
  const item = project([weight], records, "2026-09-20");
  assert.equal(item.metricEvaluations[0]?.sampleDue, true);

  const actions = await loadTodayProjectActions(mockApp(), [item], "2026-09-19");
  const historical = actions.find((action) => action.kind === "metric-record" && action.metricId === "weight");
  assert.equal(historical?.status, "completed");
});

test("one review persists checklist ad-hoc and quota actions and advances cadence", async () => {
  const item = project([metric("sum", "daily", "sum")]);
  item.projectTodos = parseProjectTodoMarkdown("# 项目待办\n- [ ] 选择我\n");
  const selected = checklistSourceFor(item, item.projectTodos[0]);
  const files = new Map<string, string>([[projectSidecarPath("P1"), `${JSON.stringify(projectSidecar(), null, 2)}\n`]]);
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path), read: async (path: string) => files.get(path) ?? "",
    write: async (path: string, value: string) => { files.set(path, value); }, mkdir: async () => undefined
  } } } as never;
  await commitProjectReview(app, item, {
    checklistSources: [selected], adHocTitle: "临时推进",
    metricQuota: { metricId: "sum", quota: 12, unit: "页" }
  }, "2026-09-11", "日记/2026-09-11.md");
  await commitProjectReview(app, item, {
    checklistSources: [], adHocTitle: "",
    metricQuota: { metricId: "sum", quota: 18, unit: "页" }
  }, "2026-09-11", "日记/2026-09-11.md");
  const daily = JSON.parse(files.get(dailySidecarPath("2026-09-11")) ?? "{}") as any;
  assert.deepEqual(daily.projectActions.map((action: any) => action.kind).sort(), ["ad-hoc", "checklist", "metric-quota"]);
  assert.equal(daily.projectActions.filter((action: any) => action.kind === "metric-quota").length, 1);
  assert.equal(daily.projectActions.find((action: any) => action.kind === "metric-quota")?.quota, 18);
  assert.equal((await readProjectSidecar(app, "P1"))?.reviewPolicy.lastReviewedDate, "2026-09-11");
});

test("Today project dispatch writes daily actions without advancing project review cadence", async () => {
  const item = project([metric("sum", "daily", "sum")]);
  const files = new Map<string, string>([[projectSidecarPath("P1"), `${JSON.stringify(projectSidecar(), null, 2)}\n`]]);
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path), read: async (path: string) => files.get(path) ?? "",
    write: async (path: string, value: string) => { files.set(path, value); }, mkdir: async () => undefined
  } } } as never;

  await commitTodayProjectDispatch(app, item, {
    checklistSources: [], adHocTitle: "只安排今天",
    metricQuota: { metricId: "sum", quota: 8, unit: "页" }
  }, "2026-09-11", "日记/2026-09-11.md");

  const daily = JSON.parse(files.get(dailySidecarPath("2026-09-11")) ?? "{}") as any;
  assert.equal(daily.projectActions.length, 2);
  assert.equal(daily.projectActions.some((action: any) => action.title === "只安排今天"), true);
  assert.deepEqual(daily.projectDispatchHandledIds, ["P1"]);
  assert.equal((await readProjectSidecar(app, "P1"))?.reviewPolicy.lastReviewedDate, null);
});

test("redispatch replaces today's active project plan and empty selection truly means no推进", async () => {
  const item = project([metric("sum", "daily", "sum")]);
  const sidecar = createDailySidecar("2026-09-11", "日记/2026-09-11.md");
  sidecar.projectActions.push(
    { id: "old-quota", projectId: "P1", kind: "metric-quota", title: "旧配额", status: "pending", createdAt: "old", metricId: "sum", quota: 8, unit: "页" },
    { id: "old-pending", projectId: "P1", kind: "ad-hoc", title: "旧临时行动", status: "pending", createdAt: "old" },
    { id: "old-complete", projectId: "P1", kind: "ad-hoc", title: "已完成临时行动", status: "completed", createdAt: "old", completedAt: "old" },
    { id: "other", projectId: "P2", kind: "ad-hoc", title: "其他项目", status: "pending", createdAt: "old" }
  );
  const app = mockApp(sidecar);

  await commitTodayProjectDispatch(app, item, { checklistSources: [], adHocTitle: "" }, "2026-09-11", "日记/2026-09-11.md");
  const persisted = await readDailySidecar(app, "2026-09-11");

  assert.deepEqual(persisted?.projectActions.map((action) => action.id).sort(), ["old-complete", "other"]);
  assert.deepEqual(persisted?.projectDispatchHandledIds, ["P1"]);
});

test("Today dispatch reminder clears only after every running project is explicitly handled", async () => {
  const first = project();
  const second = project(); second.stableId = "P2"; second.name = "第二项目";
  const sidecar = createDailySidecar("2026-09-11", "日记/2026-09-11.md");
  const app = mockApp(sidecar);
  assert.deepEqual(pendingTodayProjectDispatchIds([first, second], sidecar), ["P1", "P2"]);

  await commitTodayProjectDispatch(app, first, { checklistSources: [], adHocTitle: "" }, "2026-09-11", "日记/2026-09-11.md");
  const persisted = await readDailySidecar(app, "2026-09-11");
  assert.deepEqual(persisted?.projectDispatchHandledIds, ["P1"]);
  assert.deepEqual(pendingTodayProjectDispatchIds([first, second], persisted), ["P2"]);

  persisted?.projectActions.push({ id: "legacy", projectId: "P2", kind: "ad-hoc", title: "已有行动", status: "pending", createdAt: "now" });
  assert.deepEqual(pendingTodayProjectDispatchIds([first, second], persisted), []);
});

test("quota checkbox persists acknowledgment independently of recorded hours", async () => {
  const date = "2026-09-11";
  const sidecar = createDailySidecar(date, "日记/2026-09-11.md");
  sidecar.projectActions.push({ id: "quota-check", projectId: "P1", kind: "metric-quota", title: "今日时长", status: "pending", createdAt: "now", metricId: "study", quota: 3, unit: "h" });
  const item = project([metric("study", "daily", "sum")], [{ metricId: "study", date, value: 0.9, note: "", line: 0 }]);
  const app = mockApp(sidecar);
  await setMetricQuotaActionAcknowledged(app, date, "quota-check", true);
  const saved = (await readDailySidecar(app, date))?.projectActions[0];
  assert.ok(saved?.completedAt);
  assert.equal(saved?.status, "pending");
  const [action] = await loadTodayProjectActions(app, [item], date);
  assert.equal(action.todayDelta, 0.9);
  assert.equal(action.status, "pending");
  assert.equal(action.completedAt, saved?.completedAt);
  await setMetricQuotaActionAcknowledged(app, date, "quota-check", false);
  const [reopened] = await loadTodayProjectActions(app, [item], date);
  assert.equal(reopened.completedAt, undefined);
  assert.equal(reopened.todayDelta, 0.9);
  assert.equal(reopened.status, "pending");
});

test("quota progress uses only today's delta while Project current keeps all-history accumulation", async () => {
  const cumulative = metric("book", "daily", "sum");
  cumulative.name = "《漫步华尔街》";
  cumulative.target = 592;
  cumulative.baseline = 0;
  const records: NumericMetricRecord[] = [
    { metricId: "book", date: "2026-09-10", value: 156, note: "", line: 0 },
    { metricId: "book", date: "2026-09-11", value: 20, note: "", line: 1 }
  ];
  const item = project([cumulative], records);
  const sidecar = createDailySidecar("2026-09-11", "日记/2026-09-11.md");
  sidecar.projectActions.push({ id: "Q", projectId: "P1", kind: "metric-quota", title: "今日配额", status: "pending", createdAt: "now", metricId: "book", quota: 49, unit: "页" });

  const [action] = await loadTodayProjectActions(mockApp(sidecar), [item], "2026-09-11");
  assert.equal(item.metricEvaluations[0]?.value, 176);
  assert.equal(action.kind, "metric-quota");
  assert.equal(action.todayDelta, 20);
  assert.equal(action.status, "pending");
  assert.ok(!(await loadTodayProjectActions(mockApp(sidecar), [item], "2026-09-11")).some((candidate) => candidate.kind === "metric-record" && candidate.metricId === "book"));

  item.metricRecords[1].value = 49;
  item.metricEvaluations = evaluateProjectMetrics(item.metrics, item.metricRecords, "2026-09-11");
  const [completed] = await loadTodayProjectActions(mockApp(sidecar), [item], "2026-09-11");
  assert.equal(completed.todayDelta, 49);
  assert.equal(completed.status, "completed");
  assert.deepEqual(partitionTodayProjectActions([completed]).completed.map(action => action.id), ["Q"]);
  // Rebuilding from the canonical metric records after a vault reload does not
  // require a second sidecar completion write.
  const [reloaded] = await loadTodayProjectActions(mockApp(sidecar), [item], "2026-09-11");
  assert.equal(reloaded.status, "completed");
  assert.deepEqual(partitionTodayProjectActions([reloaded]).active, []);
  item.metricRecords[1].value = 20;
  const [corrected] = await loadTodayProjectActions(mockApp(sidecar), [item], "2026-09-11");
  assert.equal(corrected.status, "pending");
  assert.deepEqual(partitionTodayProjectActions([corrected]).active.map(action => action.id), ["Q"]);
});

test("Focus hourly quota uses committed hours, not an unrelated manual acknowledgment", async () => {
  const date = "2026-09-11";
  const time = { ...metric("study", "daily", "sum"), unit: "h", focusAutoTrack: true };
  const records: NumericMetricRecord[] = [{ metricId: "study", date, value: 2.9, note: "Focus", line: -1 }];
  const item = project([time], records);
  const sidecar = createDailySidecar(date, `日记/${date}.md`);
  sidecar.projectActions.push({ id: "time", projectId: "P1", kind: "metric-quota", title: "总学习时长", status: "pending", createdAt: "now", metricId: "study", quota: 3, unit: "h" });
  const app = mockApp(sidecar);
  const [before] = await loadTodayProjectActions(app, [item], date);
  assert.deepEqual(partitionTodayProjectActions([before]).active.map(action => action.id), ["time"]);
  records[0].value = 3.7; // A subsequently committed Focus session
  const [after] = await loadTodayProjectActions(app, [item], date);
  assert.equal(after.todayDelta, 3.7);
  assert.deepEqual(partitionTodayProjectActions([after]).completed.map(action => action.id), ["time"]);
  assert.equal((await readDailySidecar(app, date))?.projectActions[0].completedAt, undefined);
});

test("completed action truth is derived from each canonical owner", async () => {
  const sum = metric("sum", "daily", "sum");
  const item = project([sum], [{ metricId: "sum", date: "2026-09-11", value: 12, note: "", line: 0 }]);
  item.projectTodos = parseProjectTodoMarkdown("# 项目待办\n- [x] 已完成清单\n");
  const sidecar = createDailySidecar("2026-09-11", "日记/2026-09-11.md");
  sidecar.projectActions.push(
    { id: "C", projectId: "P1", kind: "checklist", title: "已完成清单", status: "pending", createdAt: "now", checklistSource: checklistSourceFor(item, item.projectTodos[0]) },
    { id: "A", projectId: "P1", kind: "ad-hoc", title: "临时行动", status: "completed", createdAt: "now" },
    { id: "Q", projectId: "P1", kind: "metric-quota", title: "今日配额", status: "pending", createdAt: "now", metricId: "sum", quota: 10, unit: "页" }
  );
  const actions = await loadTodayProjectActions(mockApp(sidecar), [item], "2026-09-11");
  assert.ok(actions.filter((action) => ["C", "A", "Q"].includes(action.id)).every((action) => action.status === "completed"));
});

test("ad-hoc completion preserves the Daily sidecar diary owner path", async () => {
  const sidecar = createDailySidecar("2026-09-11", "日记/2026-09-11.md");
  sidecar.projectActions.push({ id: "A", projectId: "P1", kind: "ad-hoc", title: "临时行动", status: "pending", createdAt: "now" });
  const app = mockApp(sidecar);

  await setPersistedProjectActionCompleted(app, "2026-09-11", "A", true);

  const persisted = await readDailySidecar(app, "2026-09-11");
  assert.equal(persisted?.diaryPath, "日记/2026-09-11.md");
  assert.equal(persisted?.projectActions[0]?.status, "completed");
});

test("Today Project Actions participate in the existing projectPlans score bucket", () => {
  const weights = { keyTasks: 40, projectPlans: 25, normalTodos: 20, habits: 15 };
  const action = (completed: boolean) => createTodayScoreItem({ stableId: "A", text: "推进", completed, quantity: null }, {
    id: "A", name: "推进", category: "projectPlans", sourceType: "project", sourceId: "P1"
  });
  const pending = calculateTodayProgress([action(false)], weights);
  const completed = calculateTodayProgress([action(true)], weights);
  assert.equal(pending.categories.projectPlans.available, true);
  assert.equal(pending.categories.projectPlans.progress, 0);
  assert.equal(completed.categories.projectPlans.progress, 1);
  assert.ok(completed.value > pending.value);
});

test("cumulative quota recommendation includes today and due date and rejects met/ambiguous semantics", () => {
  const sum = metric("sum", "daily", "sum");
  const item = project([sum], [{ metricId: "sum", date: "2026-09-10", value: 50, note: "", line: 0 }]);
  assert.equal(cumulativeQuotaRecommendation(item, sum, "2026-09-11"), 10);
  assert.equal(cumulativeQuotaRecommendation(item, metric("latest"), "2026-09-11"), null);
  item.metricEvaluations[0].value = 100;
  assert.equal(cumulativeQuotaRecommendation(item, sum, "2026-09-11"), null);
});

test("cumulative quota recommendation starts from baseline when no delta record exists", () => {
  const sum = metric("sum", "daily", "sum");
  sum.baseline = 0;
  sum.target = 100;
  const item = project([sum], []);
  assert.equal(item.metricEvaluations[0]?.value, 0);
  assert.equal(cumulativeQuotaRecommendation(item, sum, "2026-09-11"), 20);
});

test("checklist locator survives line movement and refuses duplicate ambiguity", () => {
  const original = "# 项目待办\n- [ ] 唯一任务\n- [ ] 其他任务\n";
  const item = project();
  item.projectTodos = parseProjectTodoMarkdown(original);
  const source = checklistSourceFor(item, item.projectTodos[0]);
  const moved = "# 项目待办\n\n说明\n\n- [ ] 其他任务\n- [ ] 唯一任务\n";
  assert.equal(locateChecklistSource(moved, source)?.text, "唯一任务");
  const duplicate = "# 项目待办\n- [ ] 唯一任务\n- [ ] 唯一任务\n";
  assert.equal(locateChecklistSource(duplicate, source), null);
});

test("same-day metric writes replace normal values, add sum deltas, and explicit edits replace totals", () => {
  assert.equal(sameDayMetricValue(5, 7, "latest", "normal"), 7);
  assert.equal(sameDayMetricValue(5, 7, "sum", "normal"), 12);
  assert.equal(sameDayMetricValue(12, 7, "sum", "edit"), 7);
});

test("canonical metric writer persists the same-day contract", async () => {
  const persisted = projectSidecar() as any;
  persisted.metrics = [metric("latest") as any, metric("sum", "daily", "sum") as any];
  persisted.records = [
    { metricId: "latest", date: "2026-09-11", value: 5, note: "old" },
    { metricId: "sum", date: "2026-09-11", value: 5, note: "old" }
  ];
  const files = new Map<string, string>([[projectSidecarPath("P1"), `${JSON.stringify(persisted, null, 2)}\n`]]);
  const app = { vault: { adapter: {
    exists: async (path: string) => files.has(path), read: async (path: string) => files.get(path) ?? "",
    write: async (path: string, value: string) => { files.set(path, value); }
  } } } as never;
  await writeProjectMetricSidecarRecord(app, "P1", metric("latest"), "2026-09-11", 7, "replace");
  await writeProjectMetricSidecarRecord(app, "P1", metric("sum", "daily", "sum"), "2026-09-11", 7, "add");
  await writeProjectMetricSidecarRecord(app, "P1", metric("sum", "daily", "sum"), "2026-09-11", 9, "correct", "edit");
  const records = (await readProjectSidecar(app, "P1"))?.records ?? [];
  assert.equal(records.find((record) => record.metricId === "latest")?.value, 7);
  assert.equal(records.find((record) => record.metricId === "sum")?.value, 9);
});
