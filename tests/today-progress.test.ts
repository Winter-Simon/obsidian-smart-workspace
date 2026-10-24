import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calculateTodayProgress,
  createTodayScoreItem,
  defaultTodayProgressWeights,
  formatTodayProgress,
  quantityProgress,
  TODAY_PROGRESS_SCORING_VERSION,
  updateTodayScoreItemLeaf,
  type TodayProgressCategory,
  type TodayScoreItem
} from "../src/feedback/today-progress.ts";
import { buildTodayScoreItems, resolveTodayScoreCategory } from "../src/data/today-score.ts";
import { ensureTodayTodoStableIds, parseTodayTodosCore } from "../src/data/todo-parse.ts";
import { nextProjectMetricCurrent, parseQuantityPreview, quantityCommitRefreshPlan, shouldApplyQuantityPreview } from "../src/data/quantity-refresh.ts";
import type { HabitDefinition } from "../src/data/habits.ts";

const weights = defaultTodayProgressWeights();
const fakeFile = { path: "知行纪实本末/2026-08-28.md", basename: "2026-08-28" } as any;

function score(id: string, category: TodayProgressCategory, progress: number, sourceType: TodayScoreItem["sourceType"] = "todo"): TodayScoreItem {
  return {
    id, name: id, category, sourceType, sourceId: id, progress, weight: 0,
    childLeafIds: [id], units: [{ id, category, progress }]
  };
}

function habit(taskId: string, periods: Array<{ from: string; to: string }> = [{ from: "2026-08-01", to: "" }]): HabitDefinition {
  return { taskId, currentName: taskId, createdAt: "2026-08-01", effectiveFrom: "2026-08-01", status: "active", archivedAt: "", historicalNames: [], activePeriods: periods };
}

test("顶层事项按稳定 ID 去重并使用最高评分身份", () => {
  const result = calculateTodayProgress([
    score("A", "normalTodos", 0),
    score("A", "projectPlans", 0.5, "project"),
    score("A", "keyTasks", 1),
    score("B", "projectPlans", 0.5, "project")
  ], weights);
  assert.equal(result.items.length, 2);
  assert.deepEqual(result.items.map((item) => [item.id, item.category]), [["A", "keyTasks"], ["B", "projectPlans"]]);
  assert.equal(result.value, 80.77);
});

test("完成普通库存不会抬高今日完成度，库存事实仍保留", () => {
  const result = calculateTodayProgress([
    score("H1", "habits", 0, "habit"), score("H2", "habits", 0, "habit"),
    score("H3", "habits", 0, "habit"), score("H4", "habits", 0, "habit"),
    score("N", "normalTodos", 1)
  ], weights);
  assert.equal(result.items.reduce((sum, item) => sum + item.weight, 0), 60);
  assert.equal(result.value, 0);
  assert.equal(result.items.find((item) => item.id === "N")?.weight, 0);
  assert.equal(result.categories.normalTodos.progress, 1);
  assert.equal(result.categories.normalTodos.available, true);
});

test("实际验收场景只由习惯推进计分，已完成普通库存不抬高分数", () => {
  const definitions = ["H-SPORT", "H-READ", "H-POMO", "H-MIND"].map((id) => habit(id));
  const content = [
    "# 待办",
    "- [ ] 运动计划 <!-- sws-daily-task:H-SPORT --> <!-- sws-todo:SPORT -->",
    "    - [ ] 俯卧撑:0/100 <!-- sws-todo:PUSH -->",
    "    - [ ] 仰卧起坐:0/100 <!-- sws-todo:SIT -->",
    "    - [ ] 平板支撑:0/3 <!-- sws-todo:PLANK -->",
    "- [ ] 阅读计划 <!-- sws-daily-task:H-READ --> <!-- sws-todo:READ -->",
    "    - [ ] 阅读时长:0/90 <!-- sws-todo:READ-TIME -->",
    "    - [ ] 专题研究 <!-- sws-todo:RESEARCH -->",
    "    - [ ] 阅读报告 <!-- sws-todo:REPORT -->",
    "- [ ] 番茄钟 <!-- sws-daily-task:H-POMO --> <!-- sws-todo:POMO -->",
    "    - [ ] 专注:0/3次 <!-- sws-todo:FOCUS -->",
    "- [ ] 示例习惯 <!-- sws-daily-task:H-MIND --> <!-- sws-todo:MIND -->",
    "- [x] 自行车打气 <!-- sws-todo:BIKE -->"
  ].join("\n");
  const items = buildTodayScoreItems(parseTodayTodosCore(content, "# 待办", fakeFile), definitions, "2026-08-28");
  const initial = calculateTodayProgress(items, weights);
  const oneExercise = calculateTodayProgress(updateTodayScoreItemLeaf(initial.items, "PUSH", 1), weights);
  const allExercise = calculateTodayProgress(
    updateTodayScoreItemLeaf(updateTodayScoreItemLeaf(oneExercise.items, "SIT", 1), "PLANK", 1),
    weights
  );
  assert.deepEqual(initial.items.map((item) => [item.id, item.category]), [
    ["SPORT", "habits"], ["READ", "habits"], ["POMO", "habits"], ["MIND", "habits"], ["BIKE", "normalTodos"]
  ]);
  assert.deepEqual([initial.value, oneExercise.value, allExercise.value], [0, 8.33, 25]);
  assert.equal(initial.items.find((item) => item.id === "BIKE")?.weight, 0);
});

test("普通 Todo 是库存：不进入分母但仍保留处理进度", () => {
  const completed = calculateTodayProgress([score("A", "normalTodos", 1)], { ...weights, normalTodos: 100 });
  const mixed = calculateTodayProgress([score("A", "normalTodos", 1), score("B", "normalTodos", 0)], { ...weights, normalTodos: 100 });
  assert.equal(completed.value, 0);
  assert.equal(completed.weights.normalTodos, 0);
  assert.equal(completed.items[0]?.weight, 0);
  assert.equal(completed.categories.normalTodos.progress, 1);
  assert.equal(mixed.value, 0);
  assert.equal(mixed.categories.normalTodos.progress, 0.5);
});

test("今日要事是承诺：库存完成与否都不改变承诺得分", () => {
  assert.equal(calculateTodayProgress([score("N", "normalTodos", 1), score("K", "keyTasks", 0)], weights).value, 0);
  assert.equal(calculateTodayProgress([score("N", "normalTodos", 0), score("K", "keyTasks", 1)], weights).value, 100);
  assert.equal(calculateTodayProgress([score("N", "normalTodos", 1), score("K", "keyTasks", 1)], { ...weights, normalTodos: 100 }).value, 100);
});

test("顶层事项递归聚合最终叶节点且父 checkbox 不覆盖 children", () => {
  const item = createTodayScoreItem({
    stableId: "A", text: "运动计划", completed: true, quantity: null, children: [
      { stableId: "B", completed: true, quantity: null, children: [
        { stableId: "C", completed: true, quantity: null },
        { stableId: "D", completed: false, quantity: null }
      ] },
      { stableId: "E", completed: false, quantity: null }
    ]
  }, { id: "A", name: "运动计划", category: "habits", sourceType: "habit" });
  const result = calculateTodayProgress([item], weights);
  assert.deepEqual(result.units.map((unit) => unit.id), ["C", "D", "E"]);
  assert.equal(result.items[0].progress, 1 / 3);
  assert.equal(result.items[0].weight, 15);
  assert.equal(result.categories.habits.workUnitCount, 1);
});

test("拆分方式不改变顶层事项的全局基础权重", () => {
  const oneLeaf = createTodayScoreItem({ stableId: "q", text: "运动", completed: false, quantity: { current: 1, total: 2, unit: "" } }, { id: "H", name: "运动", category: "habits", sourceType: "habit" });
  const twoLeaves = createTodayScoreItem({ stableId: "H", text: "运动", completed: false, quantity: null, children: [
    { stableId: "a", completed: true, quantity: null }, { stableId: "b", completed: false, quantity: null }
  ] }, { id: "H", name: "运动", category: "habits", sourceType: "habit" });
  const first = calculateTodayProgress([oneLeaf, score("OTHER", "normalTodos", 0)], weights);
  const second = calculateTodayProgress([twoLeaves, score("OTHER", "normalTodos", 0)], weights);
  assert.equal(first.items[0].progress, 0.5);
  assert.equal(second.items[0].progress, 0.5);
  assert.equal(first.items[0].weight, second.items[0].weight);
  assert.equal(first.value, second.value);
});

test("习惯和项目设为今日要事后只改变评分身份，业务来源保留", () => {
  const definitions = [habit("TASK-HABIT")];
  const content = [
    "# 待办",
    "- [ ] 运动计划 <!-- sws-daily-task:TASK-HABIT --> <!-- sws-important --> <!-- sws-todo:H -->",
    "    - [ ] 俯卧撑:0/100 <!-- sws-todo:H1 -->",
    "- [ ] 项目计划 <!-- sws-important --> <!-- sws-todo:P -->",
    "    - 任务来源：[[项目/计划.md]]",
    "    - 调度日期：2026-08-28",
    "    - [ ] 输出:0/1 <!-- sws-todo:P1 -->"
  ].join("\n");
  const items = buildTodayScoreItems(parseTodayTodosCore(content, "# 待办", fakeFile), definitions, "2026-08-28");
  assert.deepEqual(items.map((item) => [item.category, item.sourceType, item.weight]), [["keyTasks", "habit", 0], ["keyTasks", "project", 0]]);
  const result = calculateTodayProgress(items, weights);
  assert.deepEqual(result.items.map((item) => [item.category, item.sourceType, item.weight]), [["keyTasks", "habit", 40], ["keyTasks", "project", 40]]);
});

test("inactive habit按日期排除且不会降级为普通奏办", () => {
  const definition = habit("TASK-H", [{ from: "2026-08-01", to: "2026-08-20" }, { from: "2026-08-26", to: "" }]);
  const base = { dailyTaskId: "TASK-H", important: false, sourcePath: "" };
  assert.equal(resolveTodayScoreCategory(base, "2026-08-10", [definition]), "habits");
  assert.equal(resolveTodayScoreCategory(base, "2026-08-23", [definition]), null);
  assert.equal(resolveTodayScoreCategory(base, "2026-08-27", [definition]), "habits");
  assert.equal(buildTodayScoreItems(parseTodayTodosCore("# 待办\n- [ ] 习惯 <!-- sws-daily-task:TASK-H --> <!-- sws-todo:H -->", "# 待办", fakeFile), [definition], "2026-08-23").length, 0);
});

test("quantity叶节点实时更新只重算所属顶层事项并允许反向", () => {
  const item = createTodayScoreItem({ stableId: "H", completed: false, quantity: null, children: [
    { stableId: "a", completed: false, quantity: { current: 0, total: 100, unit: "" } },
    { stableId: "b", completed: false, quantity: { current: 0, total: 100, unit: "" } },
    { stableId: "c", completed: false, quantity: { current: 0, total: 3, unit: "" } }
  ] }, { id: "H", name: "运动", category: "habits", sourceType: "habit" });
  const other = score("N", "normalTodos", 1);
  const states = [0.5, 1, 0.5].map((progress) => calculateTodayProgress(updateTodayScoreItemLeaf([item, other], "a", progress), weights));
  assert.deepEqual(states.map((state) => Number(state.items.find((entry) => entry.id === "H")!.progress.toFixed(4))), [0.1667, 0.3333, 0.1667]);
  assert.deepEqual(states.map((state) => state.value), [16.67, 33.33, 16.67]);
  assert.equal(states.every((state) => state.items.length === 2), true);
});

test("三个quantity叶节点逐级聚合为0、16.67、33.33、66.67和100%", () => {
  const item = createTodayScoreItem({ stableId: "H", completed: false, quantity: null, children: [
    { stableId: "a", completed: false, quantity: { current: 0, total: 100, unit: "" } },
    { stableId: "b", completed: false, quantity: { current: 0, total: 100, unit: "" } },
    { stableId: "c", completed: false, quantity: { current: 0, total: 3, unit: "" } }
  ] }, { id: "H", name: "运动", category: "habits", sourceType: "habit" });
  const snapshots = [[item]];
  snapshots.push(updateTodayScoreItemLeaf(snapshots.at(-1)!, "a", 0.5));
  snapshots.push(updateTodayScoreItemLeaf(snapshots.at(-1)!, "a", 1));
  snapshots.push(updateTodayScoreItemLeaf(snapshots.at(-1)!, "b", 1));
  snapshots.push(updateTodayScoreItemLeaf(snapshots.at(-1)!, "c", 1));
  assert.deepEqual(snapshots.map((state) => Number((state[0].progress * 100).toFixed(2))), [0, 16.67, 33.33, 66.67, 100]);
});

test("数量型库存仍记录比例并允许反向，但不影响完成度", () => {
  assert.equal(quantityProgress(72, 100), 0.72);
  assert.equal(quantityProgress(120, 100), 1);
  assert.equal(quantityProgress(2, 0), null);
  const item = score("Q", "normalTodos", 0.8);
  const first = calculateTodayProgress([item], weights);
  const second = calculateTodayProgress(updateTodayScoreItemLeaf([item], "Q", 0.6), weights);
  assert.equal(first.value, 0);
  assert.equal(second.value, 0);
  assert.equal(first.categories.normalTodos.progress, 0.8);
  assert.equal(second.categories.normalTodos.progress, 0.6);
});

test("零权重事项保留在明细但不进入分子和分母", () => {
  const result = calculateTodayProgress([score("K", "keyTasks", 1), score("N", "normalTodos", 0)], { keyTasks: 0, projectPlans: 25, normalTodos: 20, habits: 15 });
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].weight, 0);
  assert.equal(result.value, 0);
});

test("旧日记无稳定 ID时补确定ID且重复加载幂等", () => {
  const content = "# 待办\n- [ ] 运动计划\n    - [ ] 俯卧撑:0/100\n    - [ ] 仰卧起坐:0/100\n    - [ ] 平板支撑:0/3\n";
  const first = ensureTodayTodoStableIds(content, "# 待办", fakeFile);
  assert.equal(first.changed, true);
  const todos = parseTodayTodosCore(first.content, "# 待办", fakeFile);
  assert.equal(new Set(todos[0].children.map((child) => child.stableId)).size, 3);
  assert.equal(ensureTodayTodoStableIds(first.content, "# 待办", fakeFile).changed, false);
});

test("设置与 Today UI 明确区分承诺和库存，Today 不再提供库存折叠入口", () => {
  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const renderer = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  assert.match(source, /今日总进度 · 承诺权重/);
  assert.match(source, /普通待办只是库存，不因未清空而降低完成度/);
  assert.match(source, /普通待办 · 库存 · 不计入完成度/);
  assert.match(source, /todayProgressWeights\.normalTodos = 0/);
  assert.match(source, /fields\.every\(\(\[field\]\) =>/);
  assert.match(source, /至少保留一种大于 0 的承诺权重/);
  assert.doesNotMatch(renderer, /要事 = 承诺 · 其余 = 库存/);
  assert.doesNotMatch(renderer, /展开库存|收起库存|sws-ordinary-overflow-toggle/);
  assert.doesNotMatch(renderer, /querySelectorAll\([^)]*todo/);
});

test("收卷写入 commitment-weighted-v3 且旧锁定结果仍兼容读取", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const diary = readFileSync(new URL("../src/data/diary.ts", import.meta.url), "utf8");
  assert.equal(TODAY_PROGRESS_SCORING_VERSION, "commitment-weighted-v3");
  assert.match(main, /sidecar\.closeSnapshot\s*=\s*\{[\s\S]*scoringVersion:\s*TODAY_PROGRESS_SCORING_VERSION/);
  assert.match(diary, /lockedSnapshot\?\.todayProgress\.value \?\? resolveHistoricalProgress/);
  assert.match(diary, /parseLockedOutcome\(frontmatter, dateText\)/);
});

test("数量输入非法中间态保留最后合法进度", () => {
  assert.equal(parseQuantityPreview("72"), 72);
  assert.equal(parseQuantityPreview(""), null);
  assert.equal(parseQuantityPreview("-"), null);
  assert.equal(parseQuantityPreview("."), null);
  assert.equal(parseQuantityPreview("abc"), null);
  assert.equal(parseQuantityPreview("73"), 73);
  const renderer = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  assert.doesNotMatch(renderer, /commit\(Number\(input\.value\)\)/);
});

test("收卷后拒绝预览，格式和局部刷新契约保持", () => {
  assert.equal(shouldApplyQuantityPreview(true, 0.72, "TASK-1"), false);
  assert.equal(shouldApplyQuantityPreview(false, null, "TASK-1"), false);
  assert.equal(shouldApplyQuantityPreview(false, 0.72, undefined), false);
  assert.equal(shouldApplyQuantityPreview(false, 0.72, "TASK-1"), true);
  assert.equal(formatTodayProgress(84.28), "84.28%");
});

test("项目数量提交只刷新变化模块且连续增量使用内存值", () => {
  assert.deepEqual(quantityCommitRefreshPlan(71, 72, 100, 50, 51), { todo: false, project: true });
  assert.deepEqual(quantityCommitRefreshPlan(99, 100, 100, 51, 52), { todo: true, project: true });
  assert.deepEqual(quantityCommitRefreshPlan(71, 72, 100, 50, 50), { todo: false, project: false });
  assert.equal(nextProjectMetricCurrent(nextProjectMetricCurrent(72, 1), 1), 74);
  assert.equal(nextProjectMetricCurrent(null, -1), 0);
});
