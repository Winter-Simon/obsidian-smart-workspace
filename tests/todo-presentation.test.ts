import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  activeTodoExpansionTargets,
  deriveActiveQueueEntries,
  deriveActiveQueuePresentation,
  isProjectQuantityLeaf,
  nextBulkTodoExpansionState,
  projectExecutionMetricLeaves,
  projectQuantityPresentation,
  quantityEditorOwnedBy,
  todoExpansionKey
} from "../src/data/todo-presentation.ts";
import type { TodaySubTodo, TodayTodo } from "../src/data/todo-types.ts";

function todo(id: string, completed: boolean, source: TodayTodo["source"] = "ordinary", important = false): TodayTodo {
  return {
    stableId: id, completed, source, text: id, children: [], quantity: null,
    file: { path: "日记/2026-09-02.md", basename: "2026-09-02" } as any,
    line: 0, important, description: "", reminderAt: "", reminderLine: null,
    endLine: 1, sourcePath: source === "project" ? "项目/A.md" : "", scheduleDate: "2026-09-02",
    draftPath: "", draftInvestigationId: "", dailyTaskId: ""
  };
}

function quantityLeaf(id: string, text: string, current: number, total: number, unit: string): TodaySubTodo {
  return {
    stableId: id, text, completed: current >= total, quantity: { current, total, unit },
    line: 1, parentLine: 0, depth: 1, children: []
  };
}

test("活动 ordinal 按 important-first 的真实展示顺序连续派生，身份不变", () => {
  const a = todo("A", false);
  const b = todo("B", true, "project");
  const c = todo("C", false, "project", true);
  const d = todo("D", false);
  assert.deepEqual(deriveActiveQueueEntries([a, b, c, d]).map(({ item, ordinal }) => [item.stableId, ordinal]), [
    ["C", 1], ["A", 2], ["D", 3]
  ]);

  b.completed = false;
  const restored = deriveActiveQueueEntries([a, b, c, d]);
  const projectFilter = restored.filter(({ item }) => item.source === "project");
  assert.deepEqual(projectFilter.map(({ item, ordinal }) => [item.stableId, ordinal]), [["C", 1], ["B", 3]]);
  assert.deepEqual(deriveActiveQueueEntries([d, a, b, c]).map(({ item, ordinal }) => [item.stableId, ordinal]), [
    ["C", 1], ["D", 2], ["A", 3], ["B", 4]
  ]);
  assert.deepEqual([a.stableId, b.stableId, c.stableId, d.stableId], ["A", "B", "C", "D"]);
});

test("截图场景 important 2 + ordinary 8 严格渲染为 01..10，完成项不占号", () => {
  const ordinary = Array.from({ length: 8 }, (_, index) => todo(`O${index + 1}`, false));
  const important = [todo("I1", false, "ordinary", true), todo("I2", false, "ordinary", true)];
  const done = todo("DONE", true, "ordinary", true);
  const presentation = deriveActiveQueuePresentation([...ordinary.slice(0, 6), ...important, ordinary[6], done, ordinary[7]]);
  assert.deepEqual(presentation.visibleOpenOrder.map((item) => item.stableId), ["I1", "I2", "O1", "O2", "O3", "O4", "O5", "O6", "O7", "O8"]);
  assert.deepEqual(presentation.entries.map(({ ordinal }) => ordinal), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(presentation.visibleOpenOrder.map((item) => item.stableId), presentation.visibleOpenOrder.map((item) => item.stableId), "presentation 不改 stable identity");
});

test("Calendar filter 后只按当前可见 active items 连续编号", () => {
  const visible = [todo("O2", false), todo("I2", false, "ordinary", true), todo("DONE", true)];
  const presentation = deriveActiveQueuePresentation(visible);
  assert.deepEqual(presentation.entries.map(({ item, ordinal }) => [item.stableId, ordinal]), [["I2", 1], ["O2", 2]]);
});

test("bulk expansion 只选 active child-bearing todo，并在展开/收起间自动切换", () => {
  const child = quantityLeaf("C", "子项", 0, 1, "项");
  const collapsed = todo("A", false); collapsed.children = [child];
  const expanded = todo("B", false); expanded.children = [child];
  const descriptionOnly = todo("D", false); descriptionOnly.description = "只有描述";
  const completed = todo("E", true); completed.children = [child];
  assert.deepEqual(activeTodoExpansionTargets([collapsed, expanded, descriptionOnly, completed]).map((item) => item.stableId), ["A", "B"]);
  assert.equal(nextBulkTodoExpansionState([false, true]), true);
  assert.equal(nextBulkTodoExpansionState([true, true]), false);
  assert.equal(nextBulkTodoExpansionState([]), null);
});

test("expansion key stableId-first，改标题后保持不变，旧任务才回退 line/text", () => {
  const item = todo("STABLE", false);
  const before = todoExpansionKey(item);
  item.text = "修改后的标题";
  assert.equal(todoExpansionKey(item), before);
  item.stableId = "";
  assert.match(todoExpansionKey(item), /legacy:0:修改后的标题$/);
});

test("项目存在数量叶时父项只读汇总，叶子是唯一数量和完成输入源", () => {
  const project = todo("P", false, "project");
  project.quantity = { current: 4, total: 10, unit: "章" }; // legacy duplicated parent quantity
  const input = quantityLeaf("P-IN", "输入 · 书籍", 4, 10, "章");
  const output = quantityLeaf("P-OUT", "输出 · 读书笔记", 1, 2, "篇");
  project.children = [input, output];

  const presentation = projectQuantityPresentation(project);
  assert.equal(presentation.parentQuantityEditable, false);
  assert.equal(presentation.parentCompletionEditable, false);
  assert.equal(quantityEditorOwnedBy(project), false);
  assert.equal(quantityEditorOwnedBy(project, input), true);
  assert.equal(isProjectQuantityLeaf(project, input), true);
  assert.deepEqual(projectExecutionMetricLeaves(project).map((child) => child.stableId), ["P-IN", "P-OUT"]);
  assert.equal(presentation.percent, 45);
  assert.deepEqual(presentation.amounts, ["书籍 4 / 10章", "读书笔记 1 / 2篇"]);

  input.quantity!.current += 1;
  const afterOneIncrement = projectQuantityPresentation(project);
  assert.equal(afterOneIncrement.percent, 50, "一次 +1 只改变 canonical 叶子一次，并由父汇总重新派生");
  assert.equal(project.quantity.current, 4, "遗留父数量不是叶子写入的第二数据源");

  const realEditors = [
    ...(quantityEditorOwnedBy(project) ? [project.stableId] : []),
    ...project.children.filter((child) => quantityEditorOwnedBy(project, child)).map((child) => child.stableId)
  ];
  assert.deepEqual(realEditors, ["P-IN", "P-OUT"]);

  const nonLeaf = quantityLeaf("P-GROUP", "输入 · 分组", 1, 2, "组");
  nonLeaf.children = [quantityLeaf("P-NESTED", "输入 · 明细", 1, 2, "项")];
  project.children.push(nonLeaf);
  assert.equal(quantityEditorOwnedBy(project, nonLeaf), false, "带子树的数量节点不是项目数量叶输入源");
});

test("项目没有数量叶但自身有数量时仍由父项编辑", () => {
  const project = todo("P", false, "project");
  project.quantity = { current: 2, total: 5, unit: "次" };
  const presentation = projectQuantityPresentation(project);
  assert.equal(presentation.leaves.length, 0);
  assert.equal(presentation.parentQuantityEditable, true);
  assert.equal(presentation.parentCompletionEditable, true);
  assert.equal(quantityEditorOwnedBy(project), true);
});

test("Dispatch 与 Calendar 消费同一 presentation helper 且不再从筛选数组计算 ordinal", () => {
  const dispatch = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  for (const renderer of [dispatch, calendar]) {
    assert.match(renderer, /deriveActiveQueuePresentation/);
    assert.match(renderer, /projectQuantityPresentation/);
    assert.match(renderer, /quantityEditorOwnedBy/);
    assert.doesNotMatch(renderer, /visible\.indexOf\(todo\)\s*\+\s*1|todos\.indexOf\(todo\)\s*\+\s*1/);
  }
  assert.match(calendar, /deriveActiveQueuePresentation\(visible\)/);
  assert.match(dispatch, /nextBulkTodoExpansionState/);
  assert.match(dispatch, /const setExpanded = \(expanded: boolean\) => \{[\s\S]*details\.dataset\.swsDetailTarget = String\(expanded\)[\s\S]*plugin\.setTodoExpanded\(expansionKey, expanded\)/);
  assert.match(dispatch, /expansionEntries\.forEach\(\(\{ setExpanded \}\) => setExpanded\(expanded\)\)/);
  assert.doesNotMatch(dispatch, /bulkExpansion[\s\S]{0,500}refreshHomepage|bulkExpansion[\s\S]{0,500}vault/);
  assert.doesNotMatch(dispatch, /projectExecutionMetricLeaves|ownedMetrics|detailChildren/);
  assert.match(dispatch, /const children = todo\.children;/);
  assert.match(main, /!projectQuantityPresentation\(todo\)\.parentCompletionEditable/);
  assert.match(main, /!quantityEditorOwnedBy\(owner, child\)/);
});
