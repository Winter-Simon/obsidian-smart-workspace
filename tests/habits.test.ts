import test from "node:test";
import assert from "node:assert/strict";
import { archiveHabitDefinition, archiveHabitInDefinitions, buildHabitDashboard, calculateBestHabitStreak, currentNaturalWeek, habitDayStatus, inactiveHabitTaskIds, isHabitScheduledOn, loadHabitDashboard, parseHabitDefinitions, reactivateHabitDefinition, reactivateHabitInDefinitions, registerHabitDefinitions, renameHabitInDefinitions, serializeHabitDefinitions } from "../src/data/habits.ts";
import type { HabitDefinition, HabitExecution } from "../src/data/habits.ts";
import { filterDailyTemplateTasks } from "../src/data/daily-tasks.ts";

const habit: HabitDefinition = { taskId: "TASK-READ", currentName: "阅读计划", createdAt: "2026-08-17", effectiveFrom: "2026-08-17", status: "active", archivedAt: "", historicalNames: [] };
const history: HabitExecution[] = [17, 18, 19, 20].map((day) => ({ date: `2026-08-${day}`, taskId: "TASK-READ", completed: true, text: "阅读计划" }));
const today = new Date("2026-08-21T10:00:00");

test("习惯库格式可恢复定义且重复建立不会生成两份", () => {
  const parsed = parseHabitDefinitions(serializeHabitDefinitions([habit]));
  assert.deepEqual(parsed, [habit]);
  const registered = registerHabitDefinitions(parsed, [{ id: "TASK-READ", text: "阅读计划" }], ["TASK-READ"], history, today);
  assert.equal(registered.length, 1);
});

test("习惯生命周期写入基于 vault.process 保留并发新增登记", async () => {
  const registryFile = { path: "模板/习惯库.md", extension: "md" };
  const templateFile = { path: "模板/每日.md", extension: "md" };
  const settings = { dailyTaskTemplatePath: templateFile.path } as any;
  const initial = serializeHabitDefinitions([habit]);
  const concurrent = serializeHabitDefinitions([habit, { ...habit, taskId: "TASK-OTHER", currentName: "并发习惯" }]);
  let saved = "";
  const app = { vault: {
    getAbstractFileByPath: (path: string) => path === registryFile.path ? registryFile : path === templateFile.path ? templateFile : null,
    cachedRead: async (file: any) => file.path === registryFile.path ? initial : "- [ ] 阅读计划 <!-- sws-daily-task:TASK-READ -->",
    process: async (_file: any, transform: (value: string) => string) => { saved = transform(concurrent); }
  } } as any;
  await archiveHabitDefinition(app, settings, habit.taskId, today);
  const archived = parseHabitDefinitions(saved);
  assert.equal(archived.find((item) => item.taskId === habit.taskId)?.status, "archived");
  assert.equal(archived.find((item) => item.taskId === "TASK-OTHER")?.currentName, "并发习惯");
  await reactivateHabitDefinition(app, settings, habit.taskId, new Date("2026-08-25T10:00:00"));
});

test("习惯面板读取时的名称/生效日期同步不会覆盖并发注册", async () => {
  const registryFile = { path: "模板/习惯库.md", extension: "md" };
  const templateFile = { path: "模板/每日.md", extension: "md" };
  const settings = { dailyTaskTemplatePath: templateFile.path, diaryFolder: "日记", todoHeading: "待办" } as any;
  const initial = serializeHabitDefinitions([{ ...habit, currentName: "旧名称" }]);
  const concurrent = serializeHabitDefinitions([
    { ...habit, currentName: "旧名称" },
    { ...habit, taskId: "TASK-CONCURRENT", currentName: "并发习惯" }
  ]);
  let current = initial;
  let saved = "";
  const templateContent = "- [ ] 新名称 <!-- sws-daily-task:TASK-READ -->";
  const app = { vault: {
    getAbstractFileByPath: (path: string) => path === registryFile.path ? registryFile : path === templateFile.path ? templateFile : null,
    cachedRead: async (file: any) => file.path === registryFile.path ? initial : templateContent,
    getMarkdownFiles: () => [],
    process: async (_file: any, transform: (value: string) => string) => { current = concurrent; saved = transform(current); current = saved; }
  } } as any;
  const dashboard = await loadHabitDashboard(app, settings, new Date("2026-08-21T10:00:00"));
  assert.equal(dashboard.find((item) => item.definition.taskId === "TASK-READ")?.definition.currentName, "新名称");
  const persisted = parseHabitDefinitions(saved);
  assert.equal(persisted.find((item) => item.taskId === "TASK-READ")?.currentName, "新名称");
  assert.equal(persisted.find((item) => item.taskId === "TASK-CONCURRENT")?.currentName, "并发习惯");
});

test("任务改名继承 ID 和历史名称，删除后归档但定义仍保留", () => {
  const renamed = renameHabitInDefinitions([habit], "TASK-READ", "晚间阅读");
  assert.equal(renamed[0].taskId, "TASK-READ");
  assert.deepEqual(renamed[0].historicalNames, ["阅读计划"]);
  const archived = archiveHabitInDefinitions(renamed, "TASK-READ", today);
  assert.equal(archived[0].status, "archived");
  assert.equal(archived[0].archivedAt, "2026-08-21");
});

test("当前自然周固定为周一至周日", () => {
  assert.deepEqual(currentNaturalWeek(today), ["2026-08-17", "2026-08-18", "2026-08-19", "2026-08-20", "2026-08-21", "2026-08-22", "2026-08-23"]);
});

test("今日未完成不提前清零 streak，今日完成后增加一天", () => {
  const pending = buildHabitDashboard([habit], history, today)[0];
  assert.equal(pending.streak, 4);
  assert.equal(pending.week[4].status, "pending");
  assert.equal(pending.week[5].status, "future");
  const completed = buildHabitDashboard([habit], [...history, { date: "2026-08-21", taskId: "TASK-READ", completed: true, text: "阅读计划" }], today)[0];
  assert.equal(completed.streak, 5);
  assert.equal(completed.week[4].status, "completed");
});

test("昨日未完成会断签，建立前日期为中性状态", () => {
  const broken = buildHabitDashboard([habit], history.filter((item) => item.date !== "2026-08-20"), today)[0];
  assert.equal(broken.streak, 0);
  const later = { ...habit, createdAt: "2026-08-19", effectiveFrom: "2026-08-19" };
  const dashboard = buildHabitDashboard([later], history, today)[0];
  assert.equal(dashboard.week[0].status, "inactive");
  assert.equal(dashboard.week[1].status, "inactive");
  assert.equal(dashboard.week[5].status, "future");
});

test("习惯停用和重新启用保留 stable ID 与多段生效区间", () => {
  const stopped = archiveHabitInDefinitions([habit], "TASK-READ", new Date("2026-08-21T10:00:00"))[0];
  assert.equal(stopped.taskId, "TASK-READ");
  assert.deepEqual(stopped.activePeriods, [{ from: "2026-08-17", to: "2026-08-20" }]);
  assert.equal(habitDayStatus(stopped, "2026-08-21", history, today), "inactive");
  const resumed = reactivateHabitInDefinitions([stopped], "TASK-READ", new Date("2026-08-25T10:00:00"))[0];
  assert.equal(resumed.taskId, "TASK-READ");
  assert.equal(resumed.status, "active");
  assert.deepEqual(resumed.activePeriods, [{ from: "2026-08-17", to: "2026-08-20" }, { from: "2026-08-25", to: "" }]);
  assert.equal(habitDayStatus(resumed, "2026-08-22", history, new Date("2026-08-26T10:00:00")), "inactive");
  assert.equal(habitDayStatus(resumed, "2026-08-25", history, new Date("2026-08-26T10:00:00")), "missed");
  assert.deepEqual(parseHabitDefinitions(serializeHabitDefinitions([resumed])), [resumed]);
});

test("新建习惯在首次执行前仍从建立日启用", () => {
  const created = registerHabitDefinitions([], [{ id: "TASK-NEW", text: "新习惯" }], ["TASK-NEW"], [], today)[0];
  assert.equal(created.effectiveFrom, "");
  assert.equal(habitDayStatus(created, "2026-08-21", [], today), "pending");
  const firstExecutionLater = { ...created, effectiveFrom: "2026-08-23" };
  assert.equal(habitDayStatus(firstExecutionLater, "2026-08-22", [], new Date("2026-08-24T10:00:00")), "missed");
});

test("习惯支持多次停用和恢复且所有停用区间保持 inactive", () => {
  const stoppedOnce = archiveHabitInDefinitions([habit], "TASK-READ", new Date("2026-08-21T10:00:00"));
  const resumedOnce = reactivateHabitInDefinitions(stoppedOnce, "TASK-READ", new Date("2026-08-25T10:00:00"));
  const stoppedTwice = archiveHabitInDefinitions(resumedOnce, "TASK-READ", new Date("2026-08-28T10:00:00"));
  const resumedTwice = reactivateHabitInDefinitions(stoppedTwice, "TASK-READ", new Date("2026-09-02T10:00:00"))[0];

  assert.equal(resumedTwice.taskId, "TASK-READ");
  assert.deepEqual(resumedTwice.activePeriods, [
    { from: "2026-08-17", to: "2026-08-20" },
    { from: "2026-08-25", to: "2026-08-27" },
    { from: "2026-09-02", to: "" }
  ]);
  assert.equal(habitDayStatus(resumedTwice, "2026-08-22", [], new Date("2026-09-03T10:00:00")), "inactive");
  assert.equal(habitDayStatus(resumedTwice, "2026-08-30", [], new Date("2026-09-03T10:00:00")), "inactive");
  assert.equal(habitDayStatus(resumedTwice, "2026-09-02", [], new Date("2026-09-03T10:00:00")), "missed");
});

test("重新启用后的当前连续从新周期计算，历史执行仍保留", () => {
  const definition = reactivateHabitInDefinitions(archiveHabitInDefinitions([habit], "TASK-READ", new Date("2026-08-21T10:00:00")), "TASK-READ", new Date("2026-08-25T10:00:00"))[0];
  const executions = [...history, { date: "2026-08-25", taskId: "TASK-READ", completed: true, text: "阅读计划" }];
  const dashboard = buildHabitDashboard([definition], executions, new Date("2026-08-26T10:00:00"))[0];
  assert.equal(dashboard.streak, 1);
  assert.equal(executions.filter((item) => item.completed).length, 5);
  assert.equal(calculateBestHabitStreak(definition, executions), 4);
});

test("新日记只过滤停用期间的习惯任务并在重新启用后恢复同一 ID", () => {
  const template = [
    "- [ ] 普通任务 <!-- sws-daily-task:TASK-NORMAL -->",
    "",
    "- [ ] 运动计划 <!-- sws-daily-task:TASK-HABIT -->",
    "    - [ ] 俯卧撑:0/100次"
  ].join("\n");
  const definition: HabitDefinition = {
    taskId: "TASK-HABIT", currentName: "运动计划", createdAt: "2026-08-01", effectiveFrom: "2026-08-01",
    status: "active", archivedAt: "", historicalNames: [],
    activePeriods: [{ from: "2026-08-01", to: "2026-08-10" }, { from: "2026-08-16", to: "" }]
  };

  assert.equal(isHabitScheduledOn(definition, "2026-08-12"), false);
  const inactive = filterDailyTemplateTasks(template, inactiveHabitTaskIds([definition], "2026-08-12"));
  assert.match(inactive, /TASK-NORMAL/);
  assert.doesNotMatch(inactive, /TASK-HABIT|运动计划|俯卧撑/);

  const activeAgain = filterDailyTemplateTasks(template, inactiveHabitTaskIds([definition], "2026-08-16"));
  assert.match(activeAgain, /运动计划[\s\S]*TASK-HABIT/);
});
